import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct PhrasebookTabsTests {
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
        let deck = try library.commit(CommitPhrasebookInput(name: "Tabs", lang: .es, groups: [first, later], selectedIndexes: [0, 1]))
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Gracias", "Thanks"))))
        try library.star(deck.id, .candidate(Candidate(card: Card(
            lang: .es, text: "Hola", translation: "hello",
            kind: .chunk(source: evidence("Hola amigo", "Hello friend", 0, 4), role: "greeting", explanation: "A greeting")
        ))))
        try library.star(deck.id, .candidate(word("amigo", "friend", "friend")))
        return (library, deck)
    }

    @Test func returnsFourCategoryTabsWithPhrasesFirstAndStarredCollection() throws {
        let (library, deck) = try populated()
        let entries = library.graph.entries(deckId: deck.id)
        let groups = library.graph.groups(deckId: deck.id)
        let tabs = getDeckTabs(entries: entries, groups: groups)
        #expect(tabs.map(\.key) == [.phrases, .words, .exchanges, .conversation])
        #expect(tabs.map(\.title) == ["Phrases", "Words", "Exchanges", "Conversation"])

        // Phrases tab: topic Things to say then Translations.
        #expect(tabs[0].sections.map(\.title) == ["Same title", "Same title", "Translations"])
        // Words tab: topic families then Saved words and Saved chunks.
        #expect(tabs[1].sections.map(\.title) == ["Food", "Drinks", "Saved words", "Saved chunks"])
        // Exchanges tab: exchanges from both topics.
        #expect(tabs[2].sections.count == 2)
        // Conversation tab: only non-empty topic conversation.
        #expect(tabs[3].sections.count == 1)

        // Starred collection gathers starred cards for the Stars action pane and FAB.
        let starred = getStarredCollection(entries: entries, groups: groups)
        #expect(starred.sections.map(\.title) == ["Words", "Phrases"])
        #expect(starred.count == 3)
        #expect(starred.reviewableCards.count == 3)
        #expect(starsLabel(1) == "1 Star")
        #expect(starsLabel(3) == "3 Stars")

        // Empty deck returns the four category tabs with Phrases first.
        #expect(getDeckTabs().map(\.key) == [.phrases, .words, .exchanges, .conversation])
        #expect(getStarredCollection().count == 0)
    }

    @Test func includesStarredExchangesAndConversations() throws {
        var library = TestLibrary()
        let deck = try library.book("Group stars")
        let group = try #require(library.graph.groups(deckId: deck.id).first)
        let exchangeId = try #require(group.exchanges.first?.id)

        let exStar = try library.graph.toggleExchangeStar(deckId: deck.id, groupId: group.id, exchangeId: exchangeId, now: testDate(5))
        #expect(exStar.starredAt == testDate(5))
        library.graph.apply(exStar.changes)

        let convStar = try library.graph.toggleConversationStar(deckId: deck.id, groupId: group.id, now: testDate(6))
        #expect(convStar.starredAt == testDate(6))
        library.graph.apply(convStar.changes)

        let starred = getStarredCollection(
            entries: library.graph.entries(deckId: deck.id),
            groups: library.graph.groups(deckId: deck.id)
        )
        #expect(starred.count == 2)
        #expect(starred.reviewableCards.isEmpty)
        #expect(starred.sections.count == 2)

        // Language-wide starred view collects them too, with Phrases first.
        let langData = library.graph.starredByLang(.es)
        #expect(langData.starredCount == 2)
        let langTabs = getLanguageStarredTabs(entries: langData.entries, groups: langData.groups)
        #expect(langTabs.map(\.title) == ["Phrases", "Words", "Exchanges", "Conversations"])
        #expect(langTabs[2].sections.count == 1)
        #expect(langTabs[3].sections.count == 1)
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
        #expect(topics[1].likelyExchanges.count == 1)
    }

    @Test func resolvesTabsAndContextLabels() throws {
        let (library, deck) = try populated()
        let entries = library.graph.entries(deckId: deck.id)
        let groups = library.graph.groups(deckId: deck.id)
        let topics = getTopics(entries: entries, groups: groups)
        let tabs = getDeckTabs(entries: entries, groups: groups)
        #expect(resolveTab(tabs, requestedRaw: "starred") == .phrases)
        #expect(resolveTab(getDeckTabs(), requestedRaw: "unknown") == .phrases)
        #expect(resolveTab(getDeckTabs(), requested: .exchanges) == .exchanges)
        #expect(resolveTab(getDeckTabs(), requested: .words) == .words)

        let tabFor = { (predicate: (LibraryEntry) -> Bool) in entryTab(entries.first(where: predicate)!) }
        #expect(tabFor { $0.wordPlacement != nil } == .words)
        #expect(tabFor { $0.occurrence?.section == .thingsToSay } == .phrases)
        #expect(tabFor { $0.occurrence?.section == .likelyExchanges } == .exchanges)
        #expect(tabFor { $0.occurrence?.section == .exampleConversation } == .conversation)
        #expect(tabFor { $0.occurrence != nil && $0.occurrence?.groupId == nil } == .phrases)
        #expect(tabFor { $0.card.type == .word && $0.wordPlacement == nil } == .words)
        #expect(tabFor { $0.card.type == .chunk } == .words)

        let labelFor = { (predicate: (LibraryEntry) -> Bool) in entryContextLabel(entries.first(where: predicate)!, topics: topics) }
        #expect(labelFor { $0.wordPlacement != nil } == "Same title · Food")
        #expect(labelFor { $0.occurrence?.section == .thingsToSay } == "Same title")
        #expect(labelFor { $0.occurrence != nil && $0.occurrence?.groupId == nil } == "Translations")
        #expect(labelFor { $0.card.type == .word && $0.wordPlacement == nil } == "Saved words")
        #expect(labelFor { $0.card.type == .chunk } == "Saved chunks")
    }
}
