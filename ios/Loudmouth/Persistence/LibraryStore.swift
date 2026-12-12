import Foundation
import SwiftData
import LoudmouthCore

/// The durable library. All records are loaded once into a `LibraryGraph`; every mutation computes a
/// `LibraryChangeSet` with the pure Core operation, writes it in one save (rolled back on failure, graph
/// untouched), then applies it to the in-memory graph.
actor LibraryStore: ModelActor {
    nonisolated let modelExecutor: any ModelExecutor
    nonisolated let modelContainer: ModelContainer
    /// The graph as loaded at open, available synchronously for the first frame.
    nonisolated let initialGraph: LibraryGraph
    private var graph: LibraryGraph

    private static let storeName = "loudmouth-topic-v4.store"
    /// The pre-v4 `Card`/`Deck` store written by the default `ModelConfiguration`.
    private static let legacyStoreNames = ["default.store", "default.store-shm", "default.store-wal"]

    private init(container: ModelContainer, context: ModelContext, graph: LibraryGraph) {
        modelExecutor = DefaultSerialModelExecutor(modelContext: context)
        modelContainer = container
        initialGraph = graph
        self.graph = graph
    }

    static func open() throws -> LibraryStore {
        let directory = try FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        )
        let fileManager = FileManager.default
        for name in legacyStoreNames {
            let url = directory.appending(path: name)
            if fileManager.fileExists(atPath: url.path(percentEncoded: false)) {
                try fileManager.removeItem(at: url)
            }
        }

        let schema = Schema([
            StoredDeck.self, StoredCard.self, StoredGroup.self, StoredMembership.self,
            StoredOccurrence.self, StoredTopicWord.self, StoredProvenance.self,
        ])
        let configuration = ModelConfiguration(
            schema: schema, url: directory.appending(path: storeName), cloudKitDatabase: .none
        )
        let container = try ModelContainer(for: schema, configurations: [configuration])
        let context = ModelContext(container)
        context.autosaveEnabled = false

        var graph = LibraryGraph(
            decks: try context.fetch(FetchDescriptor<StoredDeck>()).map { try $0.record() },
            cards: try context.fetch(FetchDescriptor<StoredCard>()).map { try $0.record() },
            groups: try context.fetch(FetchDescriptor<StoredGroup>()).map { try $0.record() },
            memberships: try context.fetch(FetchDescriptor<StoredMembership>()).map { $0.record() },
            occurrences: try context.fetch(FetchDescriptor<StoredOccurrence>()).map { try $0.record() },
            topicWords: try context.fetch(FetchDescriptor<StoredTopicWord>()).map { $0.record() },
            provenance: try context.fetch(FetchDescriptor<StoredProvenance>()).map { try $0.record() }
        )
        // Pending illustrations from an interrupted session are failed, never restarted as paid work.
        let failed = graph.failPendingIllustrations()
        if !failed.isEmpty {
            try save(failed, in: context)
            graph.apply(failed)
        }
        return LibraryStore(container: container, context: context, graph: graph)
    }

    func snapshot() -> LibraryGraph {
        graph
    }

    func commitPhrasebook(_ input: CommitPhrasebookInput) throws -> Deck {
        let result = try graph.commitPhrasebook(input, now: Date(), makeID: Self.makeID)
        try persist(result.changes)
        return result.deck
    }

    func toggleStar(deckId: String, target: StarTarget) throws -> (cardId: String, starredAt: Date?) {
        let result = try graph.toggleStar(deckId: deckId, target: target, now: Date(), makeID: Self.makeID)
        try persist(result.changes)
        return (result.cardId, result.starredAt)
    }

    func toggleExchangeStar(deckId: String, groupId: String, exchangeId: String) throws -> Date? {
        let result = try graph.toggleExchangeStar(deckId: deckId, groupId: groupId, exchangeId: exchangeId, now: Date())
        try persist(result.changes)
        return result.starredAt
    }

    func toggleConversationStar(deckId: String, groupId: String) throws -> Date? {
        let result = try graph.toggleConversationStar(deckId: deckId, groupId: groupId, now: Date())
        try persist(result.changes)
        return result.starredAt
    }

    func reorderEntries(deckId: String, entryKeys: [String]) throws {
        try persist(try graph.reorderEntries(deckId: deckId, entryKeys: entryKeys))
    }

    func updateDeck(id: String, _ update: DeckUpdate) throws {
        try persist(try graph.updateDeck(id: id, update))
    }

    func deleteDeck(id: String) throws {
        try persist(graph.deleteDeck(id: id))
    }

    /// False when the request is stale or the deck no longer accepts it.
    func setDeckIllustration(deckId: String, requestId: String, next: DeckIllustration) throws -> Bool {
        guard let changes = try graph.setDeckIllustration(deckId: deckId, requestId: requestId, next: next) else {
            return false
        }
        try persist(changes)
        return true
    }

    private func persist(_ changes: LibraryChangeSet) throws {
        if !changes.isEmpty {
            try Self.save(changes, in: modelContext)
        }
        graph.apply(changes)
    }

    private static func makeID() -> String {
        UUID().uuidString.lowercased()
    }

    // MARK: - Writing change sets

    /// Writes every table's upserts and deletes in one save; nothing is kept on failure.
    private static func save(_ changes: LibraryChangeSet, in context: ModelContext) throws {
        do {
            try write(
                changes.decks, deleting: changes.deletedDeckIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredDeck>(predicate: #Predicate<StoredDeck> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredDeck(id: $0) }, assign: { try $0.assign($1) }
            )
            try write(
                changes.cards, deleting: changes.deletedCardIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredCard>(predicate: #Predicate<StoredCard> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredCard(id: $0) }, assign: { try $0.assign($1) }
            )
            try write(
                changes.groups, deleting: changes.deletedGroupIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredGroup>(predicate: #Predicate<StoredGroup> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredGroup(id: $0) }, assign: { try $0.assign($1) }
            )
            try write(
                changes.memberships,
                deleting: Set(changes.deletedMemberships.map { StoredMembership.storageKey($0) }),
                key: { StoredMembership.storageKey($0.key) }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredMembership>(predicate: #Predicate<StoredMembership> { keys.contains($0.key) })) },
                storedKey: { $0.key }, make: { StoredMembership(key: $0) }, assign: { $0.assign($1) }
            )
            try write(
                changes.occurrences, deleting: changes.deletedOccurrenceIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredOccurrence>(predicate: #Predicate<StoredOccurrence> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredOccurrence(id: $0) }, assign: { $0.assign($1) }
            )
            try write(
                changes.topicWords, deleting: changes.deletedTopicWordIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredTopicWord>(predicate: #Predicate<StoredTopicWord> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredTopicWord(id: $0) }, assign: { $0.assign($1) }
            )
            try write(
                changes.provenance, deleting: changes.deletedProvenanceIds, key: { $0.id }, in: context,
                fetch: { keys in try context.fetch(FetchDescriptor<StoredProvenance>(predicate: #Predicate<StoredProvenance> { keys.contains($0.id) })) },
                storedKey: { $0.id }, make: { StoredProvenance(id: $0) }, assign: { try $0.assign($1) }
            )
            try context.save()
        } catch {
            context.rollback()
            throw error
        }
    }

    /// Stages one table's deletes and upserts; the caller saves.
    private static func write<Record, Stored: PersistentModel>(
        _ records: [Record],
        deleting deletedKeys: Set<String>,
        key: (Record) -> String,
        in context: ModelContext,
        fetch: ([String]) throws -> [Stored],
        storedKey: (Stored) -> String,
        make: (String) -> Stored,
        assign: (Stored, Record) throws -> Void
    ) throws {
        guard !records.isEmpty || !deletedKeys.isEmpty else { return }
        var existing: [String: Stored] = [:]
        for stored in try fetch(records.map(key) + deletedKeys) {
            existing[storedKey(stored)] = stored
        }
        for deletedKey in deletedKeys {
            if let stored = existing.removeValue(forKey: deletedKey) {
                context.delete(stored)
            }
        }
        for record in records {
            let recordKey = key(record)
            let stored: Stored
            if let found = existing[recordKey] {
                stored = found
            } else {
                stored = make(recordKey)
                context.insert(stored)
                existing[recordKey] = stored
            }
            try assign(stored, record)
        }
    }
}
