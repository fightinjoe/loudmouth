import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct ChaptersTests {
    /// Two equal-title topics, a groupless translation, a chunk and an unplaced Word.
    func populated() throws -> (library: TestLibrary, deck: Deck) {
        var library = TestLibrary()
        var first = topic("first", "Same title", "Hola", "Hello")
        first.words = [
            family("first-food", "Food", [word("pan", "bread", "bread"), word("sal", "salt", "salt")]),
            family("first-drinks", "Drinks", [word("agua", "water", "water"), word("vino", "wine", "wine")]),
        ]
        var later = topic("later", "Same title", "Adiós", "Bye")
        later.exampleConversation = []
        let deck = try library.commit(CommitPhrasebookInput(name: "Chapters", lang: .es, groups: [first, later], selectedIndexes: [0, 1]))
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Gracias", "Thanks"))))
        try library.star(deck.id, .candidate(Candidate(card: Card(
            lang: .es, text: "Hola", translation: "hello",
            kind: .chunk(source: evidence("Hola amigo", "Hello friend", 0, 4), role: "greeting", explanation: "A greeting")
        ))))
        try library.star(deck.id, .candidate(word("amigo", "friend", "friend")))
        return (library, deck)
    }

    @Test func returnsCategoriesThenNonEmptyCollectionsThenStarred() throws {
        let (library, deck) = try populated()
        let entries = library.graph.entries(deckId: deck.id)
        let groups = library.graph.groups(deckId: deck.id)
        let chapters = getDeckChapters(entries: entries, groups: groups)
        #expect(chapters.map(\.key) == [
            "category:words", "category:phrases", "category:exchanges", "category:conversation",
            "translations", "words", "chunks", "starred",
        ])
        guard case let .category(conversation) = chapters[3] else { Issue.record("not a category"); return }
        #expect(conversation.topics.map(\.groupId) == groups.map(\.id))
        #expect(conversation.topics.map { $0.exampleConversation.map(\.card.text) } == [["¿Cómo estás?", "Bien."], []])
        #expect(chapters[4].entries.map(\.card.text) == ["Gracias"])
        #expect(chapters[5].entries.map(\.card.text) == ["amigo"])
        #expect(chapters[6].entries.map(\.card.type) == [.chunk])
        // Every collection item was starred once; Starred lists one entry per membership in display order.
        #expect(chapters[7].entries.map(\.card.text) == ["Gracias", "Hola", "amigo"])
        #expect(chapters.map(\.title) == ["Words", "Key phrases", "Exchanges", "Conversation", "Translations", "Words", "Chunks", "Starred"])
        #expect(getDeckChapters().map(\.key) == [
            "category:words", "category:phrases", "category:exchanges", "category:conversation", "starred",
        ])
    }

    @Test func topicsGroupSectionsExchangeTurnsAndFamilies() throws {
        let (library, deck) = try populated()
        let topics = getTopics(entries: library.graph.entries(deckId: deck.id), groups: library.graph.groups(deckId: deck.id))
        #expect(topics.map(\.title) == ["Same title", "Same title"])
        #expect(topics[0].thingsToSay.map(\.card.text) == ["Hola"])
        #expect(topics[1].thingsToSay.map(\.card.text) == ["Adiós"])
        #expect(topics[0].likelyExchanges.map { $0.turns.map { $0.map(\.card.text) } } == [[["Buenas noches"], ["Igualmente"]]])
        #expect(topics[0].words.map(\.title) == ["Food", "Drinks"])
        #expect(topics[0].words.map { $0.entries.map(\.card.text) } == [["pan", "sal"], ["agua", "vino"]])
        #expect(topics[1].words.isEmpty)
    }

    @Test func exchangeTurnsKeepOriginalIndexesWhenATurnHasNoEntries() throws {
        var (library, deck) = try populated()
        let firstTurn = library.graph.occurrenceRecords.filter { $0.deckId == deck.id && $0.turnIndex == 0 }
        var changes = LibraryChangeSet()
        changes.deletedOccurrenceIds = Set(firstTurn.map(\.id))
        library.graph.apply(changes)
        let topics = getTopics(entries: library.graph.entries(deckId: deck.id), groups: library.graph.groups(deckId: deck.id))
        #expect(topics[0].likelyExchanges[0].turns.map { $0.map(\.occurrence!.turnIndex!) } == [[1]])
        // Metadata survives with no surviving lines.
        #expect(topics[1].likelyExchanges.count == 1)
    }

    @Test func countsLandingCardsPerCategory() throws {
        let (library, deck) = try populated()
        let chapters = getDeckChapters(entries: library.graph.entries(deckId: deck.id), groups: library.graph.groups(deckId: deck.id))
        let counts = chapters.prefix(4).compactMap { chapter -> Int? in
            guard case let .category(category) = chapter else { return nil }
            return categoryCount(category)
        }
        #expect(counts == [2, 2, 2, 1])
        let empty = getDeckChapters(entries: [], groups: library.graph.groups(deckId: deck.id))
        guard case let .category(words) = empty[0] else { Issue.record("not a category"); return }
        #expect(categoryCount(words) == 0)
    }

    @Test func normalizesChapterKeysAndLocatesEntriesInContext() throws {
        let (library, deck) = try populated()
        let entries = library.graph.entries(deckId: deck.id)
        let groups = library.graph.groups(deckId: deck.id)
        #expect(normalizeChapterKey(entries: entries, groups: groups, requestedKey: "chunks") == "chunks")
        #expect(normalizeChapterKey(entries: [], groups: [], requestedKey: "chunks") == nil)
        #expect(normalizeChapterKey(entries: [], groups: [], requestedKey: starredChapterKey) == starredChapterKey)
        #expect(normalizeChapterKey(entries: [], groups: [], requestedKey: "category:exchanges") == "category:exchanges")
        #expect(normalizeChapterKey(entries: entries, groups: groups, requestedKey: nil) == nil)
        let keyFor = { (predicate: (LibraryEntry) -> Bool) in entryChapterKey(entries.first(where: predicate)!) }
        #expect(keyFor { $0.wordPlacement != nil } == "category:words")
        #expect(keyFor { $0.occurrence?.section == .thingsToSay } == "category:phrases")
        #expect(keyFor { $0.occurrence?.section == .likelyExchanges } == "category:exchanges")
        #expect(keyFor { $0.occurrence?.section == .exampleConversation } == "category:conversation")
        #expect(keyFor { $0.occurrence != nil && $0.occurrence?.groupId == nil } == "translations")
        #expect(keyFor { $0.card.type == .word && $0.wordPlacement == nil } == "words")
        #expect(keyFor { $0.card.type == .chunk } == "chunks")
        #expect(categories.map(\.glyph) == ["Aa", "“", "⇆", "…"])
        #expect(starredTabs.map(\.label) == ["Words", "Phrases"])
    }
}
