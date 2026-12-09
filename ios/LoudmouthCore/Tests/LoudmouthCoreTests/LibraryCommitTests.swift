import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct LibraryCommitTests {
    @Test func deduplicatesOnlyFinalRetainedTopicsInOriginalOrder() throws {
        var library = TestLibrary()
        var discarded = topic("discarded", "Unchecked", "Buenos días", "Hello")
        var first = topic("first", "Same title", "Hola", "Hello")
        var last = topic("last", "Same title", "Buenas", "Hello")
        let pair = { (label: String) in [family("\(label)-family", "Words", [word("agua", "water", "water"), word("pan", "bread", "bread")])] }
        discarded.words = pair("discarded")
        first.words = pair("first")
        last.words = pair("last")
        let deck = try library.commit(CommitPhrasebookInput(
            name: "Selected", lang: .es, groups: [discarded, first, last], selectedIndexes: [2, 1]
        ))
        let groups = library.graph.groups(deckId: deck.id)
        let entries = library.graph.entries(deckId: deck.id)
        #expect(groups.map(\.title) == ["Same title", "Same title"])
        #expect(groups.map(\.position) == [0, 1])
        #expect(entries.filter { $0.occurrence?.section == .thingsToSay }.map { [$0.card.text, $0.occurrence!.groupId!] }
            == [["Hola", groups[0].id]])
        #expect(entries.filter { $0.wordPlacement != nil }.map { [$0.card.text, $0.wordPlacement!.groupId] }
            == [["agua", groups[0].id], ["pan", groups[0].id], ["agua", groups[1].id], ["pan", groups[1].id]])
        #expect(entries.filter { $0.occurrence?.groupId == groups[1].id }.map(\.occurrence!.section)
            == [.likelyExchanges, .likelyExchanges, .exampleConversation, .exampleConversation])
        #expect(!library.graph.cardRecords.contains { ["Buenos días", "Buenas"].contains($0.content.text) })
        #expect(library.graph.membershipRecords.allSatisfy { $0.starredAt == nil })
    }

    @Test func usesExactEnglishThingsToSayOnly() throws {
        var library = TestLibrary()
        var first = topic("first")
        first.thingsToSay.append(phrase("first-repeat", "Hola", "Hello"))
        first.likelyExchanges[0].lines[0].responses.append(phrase("another-response", "Hola", "Hello"))
        var last = topic("last", "Later", "Buenas", "Hello")
        last.thingsToSay += [
            phrase("case", "Buenas tardes", "hello"),
            phrase("punctuation", "Saludos", "Hello!"),
            phrase("dialogue-match", "¿Cómo estás?", "How are you?"),
            // Canonically equivalent but not code-unit equal: web keeps it, so must we.
            phrase("decomposed", "Qué café", "Cafe\u{301}"),
        ]
        first.thingsToSay.append(phrase("precomposed", "Un café", "Caf\u{E9}"))
        last.exampleConversation.append(line("last-repeat", "Hola", "Hello", .you))
        let deck = try library.commit(CommitPhrasebookInput(name: "Essentials", lang: .es, groups: [first, last], selectedIndexes: [0, 1]))
        let entries = library.graph.entries(deckId: deck.id)
        #expect(entries.filter { $0.occurrence?.section == .thingsToSay }.map(\.card.translation)
            == ["Hello", "Hello", "Caf\u{E9}", "hello", "Hello!", "How are you?", "Cafe\u{301}"])
        let expectedLines = [first, last].flatMap { $0.exampleConversation.map { [$0.card.text, $0.card.translation, $0.speaker.rawValue] } }
        #expect(entries.filter { $0.occurrence?.section == .exampleConversation }
            .map { [$0.card.text, $0.card.translation, $0.occurrence!.speaker!.rawValue] } == expectedLines)
        // Within-topic repeats keep separate occurrences that share one Phrase card and membership.
        let hola = entries.filter { $0.card.text == "Hola" }
        #expect(hola.count == 4)
        #expect(Set(hola.map(\.cardId)).count == 1)
        #expect(Set(hola.map(\.key)).count == 4)
    }

    @Test func keepsRelatedFormsDistinctSensesAndVariants() throws {
        var library = TestLibrary()
        var first = topic("first")
        first.words = [family("first-family", "Words", [
            word("alergia", "allergy", "allergy"), word("alergia", "allergy", "allergy"), word("banco", "bank", "financial"),
        ])]
        var last = topic("last")
        last.words = [family("last-family", "Words", [
            word("alergia", "allergy", "allergy"),
            word("alérgico", "allergic", "allergic", .adjective),
            word("banco", "bench", "seat"),
            word("banco", "bank", "financial", .verb),
            word("alergia", "an allergy", "allergy"),
            word("Alergia", "allergy", "allergy"),
        ])]
        let deck = try library.commit(CommitPhrasebookInput(name: "Vocabulary", lang: .es, groups: [first, last], selectedIndexes: [0, 1]))
        let groups = library.graph.groups(deckId: deck.id)
        let words = library.graph.entries(deckId: deck.id).filter { $0.wordPlacement != nil }
        #expect(words.filter { $0.wordPlacement!.groupId == groups[0].id }.map(\.card.text) == ["alergia", "alergia", "banco"])
        let described: [[String]] = words.filter { $0.wordPlacement!.groupId == groups[1].id }.map { entry in
            guard case let .word(partOfSpeech, senseKey) = entry.card.kind else { return [] }
            return [entry.card.text, partOfSpeech.rawValue, senseKey]
        }
        #expect(described == [
            ["alergia", "noun", "allergy"], ["alérgico", "adjective", "allergic"], ["banco", "noun", "seat"],
            ["banco", "verb", "financial"], ["alergia", "noun", "allergy"], ["Alergia", "noun", "allergy"],
        ])
        // Canonical identity is shared even when placement content differs; the first content wins.
        let alergia = words.filter { $0.card.text == "alergia" }
        #expect(Set(alergia.map(\.cardId)).count == 1)
        #expect(alergia.allSatisfy { $0.card.translation == "allergy" })
        // One membership per Word card, numbered in first-placement order.
        let wordCardIds = Set(library.graph.cardRecords.filter { $0.type == .word }.map(\.id))
        let wordMemberships = library.graph.membershipRecords.filter { $0.deckId == deck.id && wordCardIds.contains($0.cardId) }
        #expect(wordMemberships.count == 6)
        #expect(wordMemberships.map(\.position).sorted() == Array(0..<wordMemberships.count))
    }

    @Test func retainsRepeatedVocabularyProvenanceWithoutMisleadingReferences() throws {
        var library = TestLibrary()
        var first = topic("first", "First", "Hola", "Hello")
        var last = topic("last", "Last", "Buenas", "Hello")
        first.words = [family("first-family", "Words", [
            word("hola", "hello", "greeting", sources: [evidence("Hola", "Hello", 0, 4, "first-essential")]),
            word("saludo", "greeting", "greeting"),
        ])]
        last.words = [family("last-family", "Words", [
            word("hola", "hello", "greeting", sources: [
                evidence("Buenas", "Hello", 0, 6, "last-essential"),
                evidence("¿Cómo estás?", "How are you?", 1, 5, "last-you"),
                evidence("Buenas noches", "Good evening", 0, 6, "last-option"),
            ]),
            word("saludo", "greeting", "greeting"),
        ])]
        let deck = try library.commit(CommitPhrasebookInput(name: "Evidence", lang: .es, groups: [first, last], selectedIndexes: [0, 1]))
        let entries = library.graph.entries(deckId: deck.id)
        let words = entries.filter { $0.wordPlacement != nil }
        #expect(words.map(\.card.text) == ["hola", "saludo", "hola", "saludo"])
        #expect(words[0].sources.count == 4)
        #expect(words[0].sources == words[2].sources)
        // The suppressed essential keeps its snapshot but loses the dangling draft reference.
        #expect(words[0].sources.first { $0.snapshot.text == "Buenas" } == evidence("Buenas", "Hello", 0, 6))
        let referenced = words[0].sources.filter { $0.ref != nil }
        #expect(referenced.count == 3)
        for source in referenced {
            let entry = try #require(entries.first { $0.key == source.ref?.occurrenceId })
            #expect(entry.cardId == source.ref?.cardId)
            #expect(source.snapshot == Snapshot(text: entry.card.text, lang: entry.card.lang, translation: entry.card.translation))
        }
        #expect(Set(library.graph.membershipRecords.filter { $0.deckId == deck.id }.map(\.cardId)) == Set(entries.map(\.cardId)))
        #expect(!library.graph.cardRecords.contains { $0.content.text == "Buenas" })
        try library.star(deck.id, .cardId(words[0].cardId))
        #expect(library.graph.reviewEntries(deckId: deck.id).map(\.cardId) == [words[0].cardId])
    }

    @Test func validatesASuppressedEssentialsEvidenceBeforeRemovingIt() throws {
        let library = TestLibrary()
        let first = topic("first")
        var last = topic("last")
        last.words = [family("last-family", "Words", [
            word("hola", "hello", "greeting", sources: [evidence("Hola", "Wrong", 0, 4, "last-essential")]),
            word("saludo", "greeting", "greeting"),
        ])]
        #expect(throws: LibraryError.self) {
            try library.graph.commitPhrasebook(
                CommitPhrasebookInput(name: "Invalid duplicate", lang: .es, groups: [first, last], selectedIndexes: [0, 1]),
                now: testDate(1), makeID: library.ids.make
            )
        }
    }

    @Test func persistsAuthoredTopicMetadataWithoutFabricatedSettings() throws {
        var library = TestLibrary()
        let deck = try library.book("Authored")
        #expect(deck.generation == nil && deck.illustration == nil)
        #expect(deck.mode == .study && deck.order == .standard && deck.readingDisplay == .reading)
        #expect(deck.lastAccessedAt == nil)
        let groups = library.graph.groups(deckId: deck.id)
        #expect(groups.count == 1)
        #expect(groups[0].exchanges.map(\.title) == ["Greeting"] && groups[0].exchanges[0].position == 0)
        let essential = try #require(library.graph.entries(deckId: deck.id).first { $0.occurrence?.section == .thingsToSay })
        #expect(essential.occurrence?.speaker == nil && essential.occurrence?.exchangeId == nil && essential.occurrence?.turnIndex == nil)
    }

    @Test func savesGenerationAndPreservesAnswerKeys() throws {
        var library = TestLibrary()
        var input = draftBook("Hostile context")
        input.generation = Generation(seed: "dinner", ability: .basics, answers: ["__proto__": "family", "constructor": "friends"])
        let deck = try library.commit(input)
        #expect(library.graph.deck(id: deck.id)?.generation == input.generation)
    }

    enum Corruption: String, CaseIterable, Sendable {
        case nonUUIDGroupId, nonUUIDPhraseId, oneLineDialogue, emptyResponseTurn, duplicateExchangeId
        case singletonFamily, duplicateSectionId, crossTopicEvidence, wrongSnapshotMeaning, wrongLanguage

        func apply(_ group: inout PhrasebookGroup) {
            switch self {
            case .nonUUIDGroupId: group.id = "invalid-group"
            case .nonUUIDPhraseId: group.thingsToSay[0].id = "invalid-phrase"
            case .oneLineDialogue: group.exampleConversation = Array(group.exampleConversation.prefix(1))
            case .emptyResponseTurn: group.likelyExchanges[0].lines[0].responses = []
            case .duplicateExchangeId: group.likelyExchanges[0].id = group.id
            case .singletonFamily: group.words = [family("single", "Single", [word("pan", "bread", "bread")])]
            case .duplicateSectionId: group.exampleConversation[0].id = group.thingsToSay[0].id
            case .crossTopicEvidence:
                group.words = [family("\(group.id)-family", "Words", [
                    word("hola", "hello", "greeting", sources: [evidence("Hola", "Hello", 0, 4, "kept-essential")]),
                    word("saludo", "greeting", "greeting"),
                ])]
            case .wrongSnapshotMeaning:
                group.words = [family("\(group.id)-family", "Words", [
                    word("hola", "hello", "greeting", sources: [Evidence(
                        snapshot: Snapshot(text: "Hola", lang: .es, translation: "Wrong"),
                        ref: SourceRef(occurrenceId: group.thingsToSay[0].id), span: Span(start: 0, end: 4)
                    )]),
                    word("saludo", "greeting", "greeting"),
                ])]
            case .wrongLanguage: group.thingsToSay[0].card.lang = .cs
            }
        }
    }

    @Test(arguments: Corruption.allCases)
    func rejectsCorruptionEvenInAnUnselectedTopic(_ corruption: Corruption) throws {
        let library = TestLibrary()
        var input = CommitPhrasebookInput(name: "Strict topics", lang: .es, groups: [topic("kept"), topic("discarded")], selectedIndexes: [0])
        // The uncorrupted draft commits.
        _ = try library.graph.commitPhrasebook(input, now: testDate(1), makeID: library.ids.make)
        corruption.apply(&input.groups[1])
        #expect(throws: LibraryError.self) {
            try library.graph.commitPhrasebook(input, now: testDate(1), makeID: library.ids.make)
        }
    }

    @Test func rejectsInvalidCommitInput() throws {
        let library = TestLibrary()
        func rejects(_ change: (inout CommitPhrasebookInput) -> Void) -> Bool {
            var input = CommitPhrasebookInput(name: "Book", lang: .es, groups: [topic("a"), topic("b")], selectedIndexes: [0, 1])
            change(&input)
            do {
                _ = try library.graph.commitPhrasebook(input, now: testDate(1), makeID: library.ids.make)
                return false
            } catch {
                return error is LibraryError
            }
        }
        #expect(!rejects { _ in })
        #expect(!rejects { $0.name = String(repeating: "n", count: 500) })
        #expect(rejects { $0.name = " \n\u{3000}" })
        #expect(rejects { $0.name = String(repeating: "n", count: 501) })
        #expect(rejects { $0.lang = .ja })
        #expect(rejects { $0.groups = [] })
        #expect(rejects { $0.groups = (0..<9).map { topic("many-\($0)") }; $0.selectedIndexes = [0] })
        #expect(rejects { $0.selectedIndexes = [] })
        #expect(rejects { $0.selectedIndexes = [2] })
        #expect(rejects { $0.selectedIndexes = [-1] })
        #expect(rejects { $0.selectedIndexes = [1, 1] })
        // Draft IDs must be unique across topics, not just within one.
        #expect(rejects { $0.groups[1].thingsToSay[0].id = $0.groups[0].thingsToSay[0].id })
        #expect(rejects { $0.generation = Generation(seed: " ", ability: .none, answers: [:]) })
        #expect(rejects { $0.generation = Generation(seed: String(repeating: "s", count: 201), ability: .none, answers: [:]) })
        #expect(rejects {
            $0.generation = Generation(seed: "trip", ability: .none, answers: Dictionary(uniqueKeysWithValues: (0..<6).map { ("q\($0)", "a") }))
        })
        #expect(rejects { $0.generation = Generation(seed: "trip", ability: .none, answers: ["Who?": " "]) })
        #expect(rejects { $0.illustration = .watercolor(WatercolorIllustration(requestId: "r", prompt: " padded ", state: .pending)) })
        #expect(rejects { $0.illustration = .stamps(StampIllustration(requestId: "r", color: .red, stamps: Array(testStamps.prefix(7)), state: .pending)) })
    }

    @Test func commitsEighteenWordsInThreeFamiliesThroughReopen() throws {
        var library = TestLibrary()
        var group = topic("wordy")
        group.words = ["Food", "Drinks", "Table"].enumerated().map { familyIndex, title in
            family("wordy-\(title)", title, (0..<6).map { index in
                word("palabra \(familyIndex)-\(index)", "word \(familyIndex)-\(index)", "word-\(familyIndex)-\(index)")
            })
        }
        let expected = group.words.flatMap { family in family.items.enumerated().map { [family.title, $1.card.text, String($0)] } }
        #expect(expected.count == 18)
        let deck = try library.commit(CommitPhrasebookInput(name: "Wordy", lang: .es, groups: [group], selectedIndexes: [0]))
        func placements(_ graph: LibraryGraph) -> [[String]] {
            let titles = Dictionary(uniqueKeysWithValues: graph.groups(deckId: deck.id)[0].wordFamilies.map { ($0.id, $0.title) })
            return graph.entries(deckId: deck.id).compactMap(\.wordPlacement).map { placement in
                [titles[placement.familyId] ?? "", graph.cardRecords.first { $0.id == placement.cardId }!.content.text, String(placement.position)]
            }
        }
        #expect(placements(library.graph) == expected)
        #expect(library.graph.topicWordRecords.count == 18)
        #expect(library.reopened == library.graph)
        #expect(placements(library.reopened) == expected)
    }

    @Test func retainsIndependentEssentialsAndEqualTextMeaningsThroughReorderAndReopen() throws {
        var library = TestLibrary()
        var input = draftBook("Independent")
        input.groups[0].thingsToSay.append(phrase("essential-two", "Solo aquí", "Only here"))
        input.groups[0].exampleConversation[0] = line("reply", "Hola", "Hi", .you)
        let deck = try library.commit(input)
        let entries = library.graph.entries(deckId: deck.id)
        let essential = try #require(entries.first { $0.card.text == "Hola" && $0.occurrence?.section == .thingsToSay })
        let dialogue = try #require(entries.first { $0.card.text == "Hola" && $0.occurrence?.section == .exampleConversation })
        #expect(essential.cardId == dialogue.cardId)
        #expect(essential.card.translation == "Hello" && dialogue.card.translation == "Hi")
        // Shared card content is untouched by the per-occurrence meaning.
        #expect(library.graph.cardRecords.first { $0.id == essential.cardId }?.content.translation == "Hello")
        try library.reorder(deck.id, [entries[1].key, entries[0].key] + entries.dropFirst(2).map(\.key))
        let reopened = library.reopened
        #expect(reopened == library.graph)
        let after = reopened.entries(deckId: deck.id)
        #expect(after.filter { $0.occurrence?.section == .thingsToSay }.map(\.card.translation) == ["Only here", "Hello"])
        #expect(after.first { $0.key == dialogue.key }?.card.translation == "Hi")
    }

    @Test func keepsConsecutiveSameSpeakerTurnsSeparate() throws {
        var library = TestLibrary()
        var group = topic("consecutive")
        group.likelyExchanges[0].lines = [
            PhrasebookExchangeTurn(speaker: .you, responses: [phrase("consecutive-ask", "¿Hay mesa?", "Is there a table?")]),
            PhrasebookExchangeTurn(speaker: .partner, responses: [phrase("consecutive-wait", "Un momento.", "One moment.")]),
            PhrasebookExchangeTurn(speaker: .partner, responses: [
                phrase("consecutive-ready", "Por aquí.", "This way."),
                phrase("consecutive-follow", "Síganme.", "Follow me."),
            ]),
        ]
        group.exampleConversation.append(line("consecutive-more", "¿Y tú?", "And you?", .partner))
        let deck = try library.commit(CommitPhrasebookInput(name: "Consecutive", lang: .es, groups: [group], selectedIndexes: [0]))
        let entries = library.graph.entries(deckId: deck.id)
        let turns = entries.filter { $0.occurrence?.section == .likelyExchanges }.map { entry -> [String] in
            let row = entry.occurrence!
            return [entry.card.translation, row.speaker!.rawValue, String(row.turnIndex!), String(row.position)]
        }
        #expect(turns == [
            ["Is there a table?", "you", "0", "0"], ["One moment.", "partner", "1", "0"],
            ["This way.", "partner", "2", "0"], ["Follow me.", "partner", "2", "1"],
        ])
        let lines = entries.filter { $0.occurrence?.section == .exampleConversation }.map { entry -> [String] in
            [entry.card.translation, entry.occurrence!.speaker!.rawValue, String(entry.occurrence!.position)]
        }
        #expect(lines == [["How are you?", "you", "0"], ["Well.", "partner", "1"], ["And you?", "partner", "2"]])
    }

    @Test func committedUkrainianBookLeavesExistingLibraryUntouched() throws {
        var library = TestLibrary()
        let existing = try library.book("Existing Spanish")
        let existingEntries = library.graph.entries(deckId: existing.id)
        let uk = { (label: String, text: String, translation: String) in phrase(label, text, translation, lang: .uk) }
        let deck = try library.commit(CommitPhrasebookInput(
            name: "At the café", lang: .uk, generation: Generation(seed: "café", ability: .basics, answers: [:]),
            groups: [PhrasebookGroup(
                id: fixtureID("cafe"), title: "Ordering",
                thingsToSay: [uk("essential", "Без цукру.", "Without sugar.")],
                likelyExchanges: [PhrasebookExchange(id: fixtureID("uk-exchange"), title: "Ordering", lines: [
                    PhrasebookExchangeTurn(speaker: .you, responses: [uk("uk-option", "Дякую.", "Thanks.")]),
                    PhrasebookExchangeTurn(speaker: .partner, responses: [uk("uk-response", "Будь ласка.", "You're welcome.")]),
                ])],
                words: [PhrasebookWordFamily(id: fixtureID("uk-family"), title: "Coffee", items: [
                    Candidate(card: wordCard("кава", "coffee", "coffee", lang: .uk)),
                    Candidate(card: wordCard("цукор", "sugar", "sugar", lang: .uk)),
                ])],
                exampleConversation: [
                    line("order", "Каву, будь ласка.", "Coffee, please.", .you, lang: .uk),
                    line("reply", "Звичайно.", "Of course.", .partner, lang: .uk),
                ]
            )],
            selectedIndexes: [0]
        ))
        let order = try #require(library.graph.entries(deckId: deck.id).first {
            $0.occurrence?.section == .exampleConversation && $0.occurrence?.speaker == .you
        })
        try library.star(deck.id, .cardId(order.cardId))
        #expect(library.graph.entries(deckId: existing.id) == existingEntries)
        #expect(library.graph.langs() == [.es, .uk])
        #expect(library.graph.reviewEntries(deckId: deck.id).map(\.cardId) == [order.cardId])
        #expect(library.graph.reviewEntries(deckId: existing.id).isEmpty)
    }

    @Test func reusesExistingCardsWithoutOverwritingContent() throws {
        var library = TestLibrary()
        var firstInput = draftBook("First")
        firstInput.groups[0].words = [family("first-family", "Words", [word("comer", "eat", "consume-food"), word("pan", "bread", "bread")])]
        let first = try library.commit(firstInput)
        var secondInput = draftBook("Second", "Hola", "Hi")
        secondInput.groups[0].words = [family("second-family", "Words", [word("comer", "to eat", "consume-food"), word("sal", "salt", "salt")])]
        let second = try library.commit(secondInput)
        let cardsBefore = library.graph.cardRecords.count
        let firstEntries = library.graph.entries(deckId: first.id)
        let secondEntries = library.graph.entries(deckId: second.id)
        #expect(secondEntries.first { $0.occurrence?.section == .thingsToSay }?.card.translation == "Hi")
        #expect(firstEntries.first { $0.occurrence?.section == .thingsToSay }?.card.translation == "Hello")
        #expect(secondEntries.first { $0.card.text == "comer" }?.card.translation == "eat")
        #expect(secondEntries.first { $0.card.text == "comer" }?.cardId == firstEntries.first { $0.card.text == "comer" }?.cardId)
        // Second book adds only the new "sal" Word; every phrase and "comer" are reused.
        #expect(cardsBefore == 5 + 2 + 1)
        #expect(library.graph.cardRecords.allSatisfy { $0.createdAt == testDate(1) || $0.content.text == "sal" })
    }

    @Test func changeSetIsExactlyTheNewRows() throws {
        var library = TestLibrary()
        try library.book("Existing")
        let before = library.graph
        let (deck, changes) = try before.commitPhrasebook(draftBook("Next", "Adiós", "Bye"), now: testDate(9), makeID: library.ids.make)
        #expect(changes.decks == [deck])
        #expect(changes.deletedDeckIds.isEmpty && changes.deletedCardIds.isEmpty && changes.deletedMemberships.isEmpty)
        #expect(changes.groups.count == 1 && changes.occurrences.count == 5 && changes.memberships.count == 5)
        // Only "Adiós" is new content; the other four phrases are shared with "Existing".
        #expect(changes.cards.map(\.content.text) == ["Adiós"])
        var applied = before
        applied.apply(changes)
        #expect(applied.entries(deckId: deck.id).count == 5)
        #expect(before.deck(id: deck.id) == nil)
    }
}
