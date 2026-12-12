import Foundation
import Observation
import LoudmouthCore

/// State of one opened phrase breakdown (port of the `details` slice in `web/app/src/panes/details-pane.ts`).
/// The deck, topic and reading display are captured when the breakdown opens. Nothing here writes to the
/// library except an explicit star toggle.
@MainActor @Observable final class PhraseBreakdownModel {
    enum Status {
        case loading
        case failed(String)
        case ready(BreakdownResponse)
    }

    let entry: LibraryEntry
    /// The saved phrasebook the phrase was opened from; nil in read-only language browse.
    let deck: Deck?
    let group: GroupRecord?
    let readingDisplay: ReadingDisplay

    private(set) var status: Status = .loading
    private(set) var selectedIndex = 0
    /// True while a server-requested `Retry-After` wait is active (disables "Retry").
    private(set) var isRetryHeld = false
    /// Star controls with a save in flight, by exact identity code units.
    private(set) var pendingTargets: Set<[UInt16]> = []
    private(set) var targetErrors: [[UInt16]: String] = [:]

    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var retryHoldTask: Task<Void, Never>?
    @ObservationIgnored private var requestSequence = 0
    @ObservationIgnored private var analysisGeneration = 0

    init(selection: BreakdownSelection, graph: LibraryGraph) {
        entry = selection.entry
        let deck = graph.deck(id: selection.deckId)
        self.deck = deck
        group = selection.entry.occurrence?.groupId.flatMap { groupId in
            graph.groups(deckId: selection.deckId).first { $0.id == groupId }
        }
        readingDisplay = deck?.readingDisplay ?? .reading
    }

    var breakdown: BreakdownResponse? {
        if case let .ready(breakdown) = status { return breakdown }
        return nil
    }

    /// The phrase as analysed (web `sourceSnapshot`): the occurrence's translation over the canonical text.
    var sourceSnapshot: Snapshot {
        let card = entry.card
        return Snapshot(
            text: card.text, reading: card.reading, romanization: card.romanization,
            lang: card.lang, translation: entry.occurrence?.translation ?? card.translation
        )
    }

    /// The analysis request for the opening breakdown; a cached analysis is used when present.
    func open() {
        guard case .loading = status, task == nil else { return }
        load()
    }

    /// **Retry**: requests again after failure (respects `Retry-After` hold).
    func retry() {
        guard !isRetryHeld, case .failed = status else { return }
        status = .loading
        load()
    }

    /// Stops any request in flight and retry timer; called when the breakdown closes.
    func cancel() {
        task?.cancel()
        task = nil
        retryHoldTask?.cancel()
        retryHoldTask = nil
        isRetryHeld = false
        requestSequence += 1
    }

    func select(_ index: Int) {
        guard let breakdown, breakdown.chunks.indices.contains(index), index != selectedIndex else { return }
        selectedIndex = index
    }

    func isPending(_ identity: String) -> Bool {
        pendingTargets.contains(Array(identity.utf16))
    }

    func targetError(_ identity: String) -> String? {
        targetErrors[Array(identity.utf16)]
    }

    /// Stars or unstars a breakdown candidate in the open phrasebook. The library resolves the candidate
    /// against existing cards by identity, so repeated controls for one identity share one star.
    func toggleStar(_ location: BreakdownCandidateLocation, library: LibraryModel) async {
        guard let deck, let breakdown,
              let candidate = candidateAt(breakdown, chunkIndex: location.chunkIndex, kind: location.kind, wordIndex: location.wordIndex),
              cardIdentity(candidate.card) == location.identity else { return }
        let key = Array(location.identity.utf16)
        guard !pendingTargets.contains(key) else { return }
        let generation = analysisGeneration
        pendingTargets.insert(key)
        targetErrors[key] = nil
        do {
            _ = try await library.toggleStar(deckId: deck.id, target: .candidate(candidate))
        } catch {
            if generation == analysisGeneration {
                targetErrors[key] = Self.message(error, fallback: "The learning item could not be saved.")
            }
        }
        if generation == analysisGeneration { pendingTargets.remove(key) }
    }

    private func load() {
        task?.cancel()
        task = nil
        retryHoldTask?.cancel()
        retryHoldTask = nil
        isRetryHeld = false
        requestSequence += 1
        let requestId = requestSequence
        let request: BreakdownRequest
        let key: Data
        do {
            request = try cardRequest(entry, deck: deck, group: group)
            key = try breakdownCacheKey(request)
        } catch {
            failed(requestId, error: error, fallback: "Invalid phrase breakdown request.")
            return
        }
        if let cached = BreakdownCache.shared.response(for: request, key: key) {
            loaded(requestId, cached)
            return
        }
        let deckId = deck?.id
        task = Task { [weak self] in
            do {
                let result = try await PhrasebookAPI.breakdown(request)
                guard !Task.isCancelled, let self, requestId == self.requestSequence else { return }
                BreakdownCache.shared.store(result.response, rawJSON: result.rawJSON, for: key, deckId: deckId)
                self.loaded(requestId, result.response)
            } catch {
                guard !Task.isCancelled, let self else { return }
                self.failed(requestId, error: error, fallback: "The phrase breakdown could not be generated.")
            }
        }
    }

    private func loaded(_ requestId: Int, _ response: BreakdownResponse) {
        guard requestId == requestSequence else { return }
        task = nil
        selectedIndex = 0
        analysisGeneration += 1
        pendingTargets = []
        targetErrors = [:]
        status = .ready(response)
    }

    private func failed(_ requestId: Int, error: Error, fallback: String) {
        guard requestId == requestSequence else { return }
        task = nil
        status = .failed(Self.message(error, fallback: fallback))
        if let apiError = error as? APIClientError, let seconds = apiError.retryAfterSeconds, seconds > 0 {
            isRetryHeld = true
            retryHoldTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(seconds))
                guard !Task.isCancelled, let self else { return }
                self.isRetryHeld = false
            }
        }
    }

    private static func message(_ error: Error, fallback: String) -> String {
        if let error = error as? LibraryError { return error.description }
        if let description = (error as? LocalizedError)?.errorDescription, !description.isEmpty { return description }
        return fallback
    }
}
