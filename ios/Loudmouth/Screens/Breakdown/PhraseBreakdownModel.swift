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
    /// The saved phrasebook the phrase was opened from; nil in language browse.
    let deck: Deck?
    let group: GroupRecord?
    let readingDisplay: ReadingDisplay

    private(set) var status: Status = .loading
    /// A cache-bypassing request is running while the current analysis stays visible.
    private(set) var regenerating = false
    /// The last regeneration failure, shown under the retained analysis.
    private(set) var regenerateError: String?
    private(set) var selectedIndex = 0
    private(set) var showsAll = false
    /// Star controls with a save in flight, by exact identity code units.
    private(set) var pendingTargets: Set<[UInt16]> = []
    private(set) var targetErrors: [[UInt16]: String] = [:]

    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var requestSequence = 0
    /// Increments whenever a new analysis replaces the current one, so late star results are dropped.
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
        load(bypassingCache: false)
    }

    /// **Retry**: after a failed first load, requests again; after a failed regeneration, regenerates again.
    func retry() {
        switch status {
        case .failed:
            status = .loading
            load(bypassingCache: false)
        case .ready:
            guard regenerateError != nil, !regenerating else { return }
            regenerate()
        case .loading:
            break
        }
    }

    /// **Regenerate**: a new analysis that bypasses the cache; the current one stays if it fails.
    func regenerate() {
        guard case .ready = status, !regenerating else { return }
        regenerating = true
        regenerateError = nil
        load(bypassingCache: true)
    }

    /// Stops any request in flight; called when the breakdown closes.
    func cancel() {
        task?.cancel()
        task = nil
        requestSequence += 1
    }

    func select(_ index: Int) {
        guard let breakdown, breakdown.chunks.indices.contains(index), showsAll || index != selectedIndex else { return }
        selectedIndex = index
        showsAll = false
    }

    func toggleShowsAll() {
        guard let breakdown, breakdown.chunks.count > 1 else { return }
        showsAll.toggle()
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

    private func load(bypassingCache: Bool) {
        task?.cancel()
        task = nil
        requestSequence += 1
        let requestId = requestSequence
        let request: BreakdownRequest
        let key: Data
        do {
            request = try cardRequest(entry, deck: deck, group: group)
            key = try breakdownCacheKey(request)
        } catch {
            failed(requestId, Self.message(error, fallback: "Invalid phrase breakdown request."))
            return
        }
        if !bypassingCache, let cached = BreakdownCache.shared.response(for: key) {
            loaded(requestId, cached)
            return
        }
        task = Task { [weak self] in
            do {
                let response = try await PhrasebookAPI.breakdown(request)
                guard !Task.isCancelled, let self, requestId == self.requestSequence else { return }
                BreakdownCache.shared.store(response, for: key)
                self.loaded(requestId, response)
            } catch {
                guard !Task.isCancelled, let self else { return }
                self.failed(requestId, Self.message(error, fallback: "The phrase breakdown could not be generated."))
            }
        }
    }

    private func loaded(_ requestId: Int, _ response: BreakdownResponse) {
        guard requestId == requestSequence else { return }
        task = nil
        let count = response.chunks.count
        if case .ready = status {
            selectedIndex = max(0, min(selectedIndex, count - 1))
            showsAll = showsAll && count > 1
        } else {
            selectedIndex = 0
            showsAll = false
        }
        analysisGeneration += 1
        pendingTargets = []
        targetErrors = [:]
        regenerating = false
        regenerateError = nil
        status = .ready(response)
    }

    private func failed(_ requestId: Int, _ message: String) {
        guard requestId == requestSequence else { return }
        task = nil
        if case .ready = status {
            regenerating = false
            regenerateError = message
        } else {
            status = .failed(message)
        }
    }

    /// Mirrors web `messageFrom`: the error's own message when it has one, otherwise the fallback.
    private static func message(_ error: Error, fallback: String) -> String {
        if let error = error as? LibraryError { return error.description }
        if let description = (error as? LocalizedError)?.errorDescription, !description.isEmpty { return description }
        return fallback
    }
}
