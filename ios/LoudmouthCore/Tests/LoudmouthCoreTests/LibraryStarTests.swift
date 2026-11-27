import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct LibraryStarTests {
    @Test func reusesAWordAcrossBooksWithDeckScopedStarsAndHistoricalEvidence() throws {
        var library = TestLibrary()
        let deckA = try library.book("A", "Hola", "Hello")
        let deckB = try library.book("B", "Hola", "Hi")
        let candidateA = word("comer", "eat", "consume-food", sources: [evidence("Hola", "Hello", 0, 4)])
        let candidateB = word("comer", "to eat", "consume-food", sources: [evidence("Hola", "Hi", 0, 4)])
        let starredA = try library.star(deckA.id, .candidate(candidateA))
        let starredB = try library.star(deckB.id, .candidate(candidateB))
        #expect(starredA.cardId == starredB.cardId)
        #expect(starredA.starredAt != nil && starredB.starredAt != nil)
        #expect(library.graph.cardRecords.filter { $0.type == .word }.count == 1)
        #expect(library.graph.entries(deckId: deckA.id).first { $0.card.type == .word }?.card.translation == "eat")
        #expect(library.graph.entries(deckId: deckB.id).first { $0.card.type == .word }?.card.translation == "eat")

        let unstarred = try library.star(deckA.id, .cardId(starredA.cardId))
        #expect(unstarred.starredAt == nil)
        let memberships = library.graph.membershipRecords.filter { $0.cardId == starredA.cardId }
        #expect(memberships.first { $0.deckId == deckA.id }?.starredAt == nil)
        #expect(memberships.first { $0.deckId == deckB.id }?.starredAt != nil)
        #expect(library.graph.provenanceRecords.filter { $0.cardId == starredA.cardId }.count == 2)
        // Each book lists its own evidence first.
        #expect(library.graph.entries(deckId: deckB.id).first { $0.card.type == .word }?.sources.map(\.snapshot.translation) == ["Hi", "Hello"])
        #expect(library.graph.entries(deckId: deckA.id).first { $0.card.type == .word }?.sources.map(\.snapshot.translation) == ["Hello", "Hi"])
    }

    @Test func starringANewWordCreatesCardMembershipAndStarAtomically() throws {
        var library = TestLibrary()
        let deck = try library.book("Atomic star")
        let before = library.graph
        let result = try before.toggleStar(
            deckId: deck.id, target: .candidate(word("nuevo", "new", "new", sources: [evidence("Nuevo", "New", 0, 5)])),
            now: testDate(50), makeID: library.ids.make
        )
        #expect(result.starredAt == testDate(50))
        #expect(result.changes.cards.map(\.id) == [result.cardId])
        #expect(result.changes.memberships == [Membership(deckId: deck.id, cardId: result.cardId, createdAt: testDate(50), position: 0, starredAt: testDate(50))])
        #expect(result.changes.provenance.map(\.deckId) == [deck.id])
        #expect(result.changes.occurrences.isEmpty)
        library.graph.apply(result.changes)
        let entry = try #require(library.graph.entries(deckId: deck.id).last)
        #expect(entry.key == "[\"\(deck.id)\",\"\(result.cardId)\"]")
        #expect(entry.isStarred && entry.sources.count == 1)
    }

    @Test func togglingTwiceLeavesOneUnstarredCardAndKeepsMembership() throws {
        var library = TestLibrary()
        let deck = try library.book("Concurrent")
        let candidate = word("agua", "water", "water")
        try library.star(deck.id, .candidate(candidate))
        try library.star(deck.id, .candidate(candidate))
        let words = library.graph.cardRecords.filter { $0.type == .word }
        #expect(words.count == 1)
        let membership = try #require(library.graph.membershipRecords.first { $0.cardId == words[0].id })
        #expect(membership.starredAt == nil)
        #expect(library.graph.entries(deckId: deck.id).contains { $0.cardId == words[0].id })
        #expect(library.graph.reviewEntries(deckId: deck.id).isEmpty)
    }

    @Test func failuresChangeNothing() throws {
        var library = TestLibrary()
        let deck = try library.book("Strict boundary")
        let graph = library.graph
        func rejects(_ deckId: String, _ target: StarTarget) -> Bool {
            do {
                _ = try graph.toggleStar(deckId: deckId, target: target, now: testDate(9), makeID: library.ids.make)
                return false
            } catch {
                return error is LibraryError
            }
        }
        let valid = word("pan", "bread", "bread")
        #expect(!rejects(deck.id, .candidate(valid)))
        #expect(rejects("missing-deck", .candidate(valid)))
        #expect(rejects(deck.id, .cardId("missing-card")))
        #expect(rejects(deck.id, .cardId(" ")))
        #expect(rejects(deck.id, .candidate(Candidate(card: wordCard("pan", "bread", "Bread")))))
        #expect(rejects(deck.id, .candidate(Candidate(card: wordCard("pan", "bread", "bread", lang: .cs)))))
        #expect(rejects(deck.id, .candidate(Candidate(card: phraseCard("Hola", "Hello"), sources: [evidence("Hola", "Hello", 0, 4)]))))
        #expect(rejects(deck.id, .candidate(Candidate(card: Card(
            lang: .es, text: "pan", translation: "bread",
            kind: .chunk(source: evidence("Sal", "Salt", 0, 3), role: "noun", explanation: "Food.")
        )))))
        // A saved card of another language cannot join this book.
        let czech = try library.commit(CommitPhrasebookInput(name: "Czech", lang: .cs, groups: [PhrasebookGroup(
            id: fixtureID("cs-group"), title: "Ahoj", thingsToSay: [phrase("cs-hello", "Ahoj", "Hi", lang: .cs)],
            likelyExchanges: [], words: [], exampleConversation: []
        )], selectedIndexes: [0]))
        let czechCard = try #require(library.graph.entries(deckId: czech.id).first).cardId
        #expect(throws: LibraryError.self) {
            try library.graph.toggleStar(deckId: deck.id, target: .cardId(czechCard), now: testDate(9), makeID: library.ids.make)
        }
    }

    @Test func starringAPhraseOutsideTheBookPrependsAGrouplessOccurrence() throws {
        var library = TestLibrary()
        let deck = try library.book("Translations")
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Dos", "Two"))))
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Tres", "Three"))))
        // An existing card keeps its content; the new occurrence takes the candidate's meaning.
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Dos", "Second two"))))
        let entries = library.graph.entries(deckId: deck.id)
        let groupless = entries.filter { $0.occurrence != nil && $0.occurrence?.groupId == nil }
        #expect(groupless.map(\.card.translation) == ["Three", "Two"])
        #expect(groupless.map(\.occurrence!.position) == [0, 1])
        #expect(Array(entries.prefix(2)) == groupless)
        let dos = try #require(groupless.last)
        #expect(!dos.isStarred)
        #expect(library.graph.cardRecords.first { $0.id == dos.cardId }?.content.translation == "Two")
        // Phrase memberships continue after the committed phrases.
        let phraseMemberships = library.graph.membershipRecords.filter { membership in
            membership.deckId == deck.id && library.graph.cardRecords.contains { $0.id == membership.cardId && $0.type == .phrase }
        }
        #expect(phraseMemberships.map(\.position).sorted() == Array(0..<7))
    }

    @Test func sharedPhraseStarsSynchronizeAcrossSectionsWithOneReviewEntry() throws {
        var library = TestLibrary()
        var input = draftBook("Shared")
        input.groups[0].exampleConversation[0] = line("shared-hola", "Hola", "Hi there", .you)
        let deck = try library.commit(input)
        let hola = library.graph.entries(deckId: deck.id).filter { $0.card.text == "Hola" }
        #expect(hola.count == 2)
        try library.star(deck.id, .cardId(hola[0].cardId))
        let after = library.graph.entries(deckId: deck.id).filter { $0.card.text == "Hola" }
        #expect(after.allSatisfy { $0.isStarred })
        let review = library.graph.reviewEntries(deckId: deck.id)
        #expect(review.count == 1)
        #expect(review[0].key == hola[0].key && review[0].card.translation == "Hello")
        // Starring a card that already has an occurrence adds none.
        #expect(library.graph.occurrenceRecords.filter { $0.deckId == deck.id }.count == 5)
        // Unstarring keeps the card, membership and every occurrence.
        try library.star(deck.id, .cardId(hola[0].cardId))
        #expect(library.graph.reviewEntries(deckId: deck.id).isEmpty)
        #expect(library.graph.entries(deckId: deck.id).filter { $0.card.text == "Hola" }.count == 2)
    }

    @Test func starredWordEvidenceIsRecordedOncePerSource() throws {
        var library = TestLibrary()
        let deck = try library.book("Evidence")
        let candidate = word("pan", "bread", "bread", sources: [evidence("Pan", "Bread", 0, 3)])
        let first = try library.star(deck.id, .candidate(candidate))
        try library.star(deck.id, .candidate(candidate))
        try library.star(deck.id, .candidate(word("pan", "bread", "bread", sources: [evidence("Pan caliente", "Hot bread", 0, 3)])))
        #expect(library.graph.provenanceRecords.filter { $0.cardId == first.cardId }.map(\.source.snapshot.text) .sorted() == ["Pan", "Pan caliente"])
        #expect(library.graph.reviewEntries(deckId: deck.id).map(\.cardId) == [first.cardId])
    }
}
