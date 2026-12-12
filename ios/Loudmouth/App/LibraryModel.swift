import Foundation
import Observation
import LoudmouthCore

/// The library as SwiftUI sees it: the current `LibraryGraph`, refreshed after every persisted mutation.
@MainActor @Observable final class LibraryModel {
    private(set) var graph: LibraryGraph
    /// Set when the store failed to open; the UI shows it instead of the library.
    private(set) var unavailableMessage: String?
    @ObservationIgnored private let store: LibraryStore?

    init(store: LibraryStore?, unavailableMessage: String?) {
        self.store = store
        graph = store?.initialGraph ?? LibraryGraph()
        self.unavailableMessage = unavailableMessage
    }

    func commitPhrasebook(_ input: CommitPhrasebookInput) async throws -> Deck {
        let store = try requireStore()
        let deck = try await store.commitPhrasebook(input)
        graph = await store.snapshot()
        return deck
    }

    func toggleStar(deckId: String, target: StarTarget) async throws -> (cardId: String, starredAt: Date?) {
        let store = try requireStore()
        let result = try await store.toggleStar(deckId: deckId, target: target)
        graph = await store.snapshot()
        return result
    }

    func toggleExchangeStar(deckId: String, groupId: String, exchangeId: String) async throws -> Date? {
        let store = try requireStore()
        let starredAt = try await store.toggleExchangeStar(deckId: deckId, groupId: groupId, exchangeId: exchangeId)
        graph = await store.snapshot()
        return starredAt
    }

    func toggleConversationStar(deckId: String, groupId: String) async throws -> Date? {
        let store = try requireStore()
        let starredAt = try await store.toggleConversationStar(deckId: deckId, groupId: groupId)
        graph = await store.snapshot()
        return starredAt
    }

    func reorderEntries(deckId: String, entryKeys: [String]) async throws {
        let store = try requireStore()
        try await store.reorderEntries(deckId: deckId, entryKeys: entryKeys)
        graph = await store.snapshot()
    }

    func updateDeck(id: String, _ update: DeckUpdate) async throws {
        let store = try requireStore()
        try await store.updateDeck(id: id, update)
        graph = await store.snapshot()
    }

    func deleteDeck(id: String) async throws {
        let store = try requireStore()
        try await store.deleteDeck(id: id)
        graph = await store.snapshot()
        BreakdownCache.shared.deleteDeck(id)
    }

    /// False when the request is stale or the deck no longer accepts it.
    func setDeckIllustration(deckId: String, requestId: String, next: DeckIllustration) async throws -> Bool {
        let store = try requireStore()
        let updated = try await store.setDeckIllustration(deckId: deckId, requestId: requestId, next: next)
        if updated { graph = await store.snapshot() }
        return updated
    }

    private func requireStore() throws -> LibraryStore {
        guard let store else { throw LibraryUnavailableError(message: unavailableMessage ?? LibraryUnavailableError.defaultMessage) }
        return store
    }
}

struct LibraryUnavailableError: LocalizedError {
    static let defaultMessage = "The library could not be opened. Restart the app to try again."
    let message: String
    var errorDescription: String? { message }
}
