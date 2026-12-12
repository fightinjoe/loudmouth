import Foundation
import Testing
@testable import LoudmouthCore

// Mirrors `web/app/src/__tests__/phrase-breakdown.test.js` (request, cache key and candidates).

private let japanese = Snapshot(
    text: "食べません", reading: [ReadingToken("食", "た"), ReadingToken("べません", nil)],
    romanization: "tabemasen", lang: .ja, translation: "I do not eat."
)

private func phraseEntry(
    _ snapshot: Snapshot, cardTranslation: String? = nil, deckId: String = "deck-a", groupId: String? = "group-a",
    section: OccurrenceSection = .exampleConversation, speaker: Speaker? = .partner
) -> LibraryEntry {
    let card = Card(
        lang: snapshot.lang, text: snapshot.text, reading: snapshot.reading, romanization: snapshot.romanization,
        translation: cardTranslation ?? snapshot.translation, kind: .phrase
    )
    let occurrence = Occurrence(
        id: "phrase-occurrence", deckId: deckId, groupId: groupId, section: section, cardId: "phrase-card",
        position: 0, translation: snapshot.translation, speaker: speaker
    )
    return LibraryEntry(key: occurrence.id, cardId: "phrase-card", card: card, occurrence: occurrence)
}

private let dinnerGeneration = Generation(seed: "dinner", ability: .basics, answers: ["Audience": "family"])

private func dinnerDeck(_ id: String = "deck-a", generation: Generation? = dinnerGeneration) -> Deck {
    Deck(id: id, name: "Dinner", lang: .ja, createdAt: testDate(0), generation: generation)
}

private let atTheTable = GroupRecord(id: "group-a", deckId: "deck-a", title: "At the table", position: 0, exchanges: [], wordFamilies: [])

private let usage = Usage(model: "test", inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: nil, durationMs: 1)

private func wordCandidate(
    _ snapshot: Snapshot, text: String, translation: String, senseKey: String, partOfSpeech: PartOfSpeech,
    span: Span, reading: [ReadingToken]? = nil
) -> Candidate {
    Candidate(
        card: Card(
            lang: snapshot.lang, text: text, reading: reading, translation: translation,
            kind: .word(partOfSpeech: partOfSpeech, senseKey: senseKey)
        ),
        sources: [Evidence(snapshot: snapshot, span: span)]
    )
}

private func wordTargetBreakdown(_ snapshot: Snapshot) -> BreakdownResponse {
    let length = snapshot.text.utf16.count
    let word = wordCandidate(
        snapshot, text: snapshot.text, translation: snapshot.translation, senseKey: "high-temperature",
        partOfSpeech: .adjective, span: Span(start: 0, end: length)
    )
    return BreakdownResponse(chunks: [BreakdownChunk(
        start: 0, end: length, text: snapshot.text, gloss: snapshot.translation, role: "adjective",
        explanation: "Describes the subject.", words: [word], target: .word(index: 0)
    )], flags: [], usage: usage)
}

private func chunkTargetBreakdown(_ snapshot: Snapshot, explanation: String = "Adds the topic particle.") -> BreakdownResponse {
    let length = snapshot.text.utf16.count
    let word = wordCandidate(
        snapshot, text: "肉", translation: "meat", senseKey: "animal-flesh-food", partOfSpeech: .noun,
        span: Span(start: 0, end: 1), reading: [ReadingToken("肉", "にく")]
    )
    let chunkCard = Card(
        lang: snapshot.lang, text: snapshot.text, translation: "meat too",
        kind: .chunk(source: Evidence(snapshot: snapshot, span: Span(start: 0, end: length)), role: "topic phrase", explanation: explanation)
    )
    return BreakdownResponse(chunks: [BreakdownChunk(
        start: 0, end: length, text: snapshot.text, gloss: "meat too", role: "topic phrase",
        explanation: explanation, words: [word], target: .chunk(card: chunkCard)
    )], flags: [], usage: usage)
}

private let meatToo = Snapshot(text: "肉も", reading: [ReadingToken("肉", "にく"), ReadingToken("も", nil)], lang: .ja, translation: "meat too")
private let caluroso = Snapshot(text: "caluroso", lang: .es, translation: "hot")

@Suite struct BreakdownRequestTests {
    @Test func usesTheExactActiveOccurrenceAndOnlyItsSavedPhrasebookContext() throws {
        let entry = phraseEntry(japanese, cardTranslation: "Canonical translation")
        let request = try cardRequest(entry, deck: dinnerDeck(), group: atTheTable)
        #expect(request == BreakdownRequest(
            source: PhraseSource(snapshot: japanese, ref: SourceRef(cardId: "phrase-card", occurrenceId: "phrase-occurrence")),
            context: BreakdownContext(generation: dinnerGeneration, groupTitle: "At the table", speaker: .partner)
        ))
        let json = String(decoding: try breakdownCacheKey(request), as: UTF8.self)
        #expect(json == #"v1:{"context":{"generation":{"ability":"basics","answers":{"Audience":"family"},"seed":"dinner"},"#
            + #""groupTitle":"At the table","speaker":"partner"},"schemaVersion":2,"#
            + #""source":{"ref":{"cardId":"phrase-card","occurrenceId":"phrase-occurrence"},"#
            + #""snapshot":{"lang":"ja","reading":[["食","た"],["べません",null]],"romanization":"tabemasen","#
            + #""text":"食べません","translation":"I do not eat."}}}"#)

        #expect(try cardRequest(entry, deck: nil, group: atTheTable).context == nil)
        // A phrasebook the occurrence does not belong to contributes nothing.
        #expect(try cardRequest(entry, deck: dinnerDeck("deck-b"), group: atTheTable).context == nil)
    }

    @Test func dropsATopicThatIsNotTheOccurrencesOwn() throws {
        let entry = phraseEntry(japanese)
        var otherDeckGroup = atTheTable
        otherDeckGroup.deckId = "deck-b"
        var otherGroup = atTheTable
        otherGroup.id = "group-b"
        for group in [otherDeckGroup, otherGroup] {
            #expect(try cardRequest(entry, deck: dinnerDeck(), group: group).context
                == BreakdownContext(generation: dinnerGeneration, speaker: .partner))
        }
        let bare = phraseEntry(japanese, groupId: nil, speaker: nil)
        #expect(try cardRequest(bare, deck: dinnerDeck(generation: nil), group: atTheTable).context == nil)
    }

    @Test func analyzesAnEssentialsExactMeaningAndTopicWithoutInventingASpeaker() throws {
        var library = TestLibrary()
        var input = draftBook("Dinner", "Sin leche.", "No milk.")
        input.generation = Generation(seed: "dinner", ability: .basics, answers: [:])
        input.groups[0].title = "Dietary needs"
        let deck = try library.commit(input)
        let entry = try #require(library.graph.entries(deckId: deck.id).first { $0.occurrence?.section == .thingsToSay })
        let group = library.graph.groups(deckId: deck.id).first { $0.id == entry.occurrence?.groupId }
        let request = try cardRequest(entry, deck: deck, group: group)
        #expect(request.source == PhraseSource(
            snapshot: Snapshot(text: "Sin leche.", lang: .es, translation: "No milk."),
            ref: SourceRef(cardId: entry.cardId, occurrenceId: entry.key)
        ))
        #expect(request.context == BreakdownContext(generation: input.generation, groupTitle: "Dietary needs"))
    }

    @Test func rejectsEntriesThatAreNotPhrases() {
        let entry = LibraryEntry(key: "word", cardId: "word-card", card: wordCard("comer", "eat", "consume-food"))
        #expect(throws: BreakdownRequestError.notPhrase) { try cardRequest(entry) }
    }

    @Test func keysAnalysisByTheExactRequest() throws {
        let request = try cardRequest(phraseEntry(caluroso))
        #expect(try breakdownCacheKey(request) == breakdownCacheKey(cardRequest(phraseEntry(caluroso))))
        var warm = caluroso
        warm.translation = "warm"
        #expect(try breakdownCacheKey(request) != breakdownCacheKey(cardRequest(phraseEntry(warm))))
        #expect(try breakdownCacheKey(request) != breakdownCacheKey(cardRequest(phraseEntry(caluroso), deck: dinnerDeck())))
        // Canonically equivalent but different code units are different requests.
        var composed = caluroso
        composed.text = "caf\u{E9}"
        var decomposed = caluroso
        decomposed.text = "cafe\u{301}"
        #expect(try breakdownCacheKey(cardRequest(phraseEntry(composed))) != breakdownCacheKey(cardRequest(phraseEntry(decomposed))))
    }
}

@Suite struct BreakdownCandidateTests {
    @Test func representsAnEquivalentWordTargetByItsWordControlOnly() {
        let breakdown = wordTargetBreakdown(caluroso)
        let locations = breakdownCandidates(breakdown)
        let word = breakdown.chunks[0].words[0]
        #expect(locations == [BreakdownCandidateLocation(
            identity: cardIdentity(word.card), candidate: word, chunkIndex: 0, kind: .word, wordIndex: 0, primary: true
        )])
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .word, wordIndex: 0) == word)
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .chunk) == nil)
    }

    @Test func listsADistinctChunkTargetBeforeItsWords() throws {
        let breakdown = chunkTargetBreakdown(meatToo)
        let locations = breakdownCandidates(breakdown)
        #expect(locations.map(\.kind) == [.chunk, .word])
        #expect(locations.map(\.primary) == [true, false])
        #expect(locations.map(\.wordIndex) == [nil, 0])
        guard case let .chunk(card) = breakdown.chunks[0].target else { Issue.record("chunk target"); return }
        #expect(locations[0].candidate == Candidate(card: card))
        #expect(locations[0].identity == cardIdentity(card))
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .chunk) == Candidate(card: card))
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .word, wordIndex: 0) == breakdown.chunks[0].words[0])
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .word) == nil)
        #expect(candidateAt(breakdown, chunkIndex: 0, kind: .word, wordIndex: 1) == nil)
        #expect(candidateAt(breakdown, chunkIndex: 1, kind: .chunk) == nil)
        #expect(candidateAt(breakdown, chunkIndex: -1, kind: .chunk) == nil)
    }

    @Test func keepsTheSameChunkIdentityWhenRegenerationChangesExplanationOnly() {
        let first = breakdownCandidates(chunkTargetBreakdown(meatToo, explanation: "First explanation."))
        let regenerated = breakdownCandidates(chunkTargetBreakdown(meatToo, explanation: "A clearer explanation."))
        #expect(first[0].identity == regenerated[0].identity)
    }

    @Test func resolvesStarsAgainstTheDecksMembershipByIdentity() throws {
        var library = TestLibrary()
        let deckA = try library.book("A")
        let deckB = try library.book("B")
        let candidate = word("caluroso", "hot", "high-temperature", .adjective)
        let identity = cardIdentity(candidate.card)
        #expect(library.graph.breakdownTarget(identity: identity, deckId: deckA.id) == BreakdownTargetRecord())

        let starred = try library.star(deckA.id, .candidate(candidate))
        #expect(library.graph.breakdownTarget(identity: identity, deckId: deckA.id)
            == BreakdownTargetRecord(cardId: starred.cardId, starredAt: starred.starredAt))
        #expect(library.graph.breakdownTarget(identity: identity, deckId: deckB.id)
            == BreakdownTargetRecord(cardId: starred.cardId, starredAt: nil))

        try library.star(deckA.id, .candidate(candidate))
        #expect(library.graph.breakdownTarget(identity: identity, deckId: deckA.id)
            == BreakdownTargetRecord(cardId: starred.cardId, starredAt: nil))
    }
}

@Suite struct BreakdownReadingSegmentTests {
    @Test func annotatesOnlyWholeTokensWithReadings() {
        #expect(readingSegments(meatToo, start: 0, end: 2, showReadings: true)
            == [ReadingSegment(text: "肉", annotation: "にく"), ReadingSegment(text: "も")])
        #expect(readingSegments(japanese, start: 1, end: 3, showReadings: true) == [ReadingSegment(text: "べま")])
        #expect(readingSegments(japanese, start: 0, end: 2, showReadings: true)
            == [ReadingSegment(text: "食", annotation: "た"), ReadingSegment(text: "べ")])
        #expect(readingSegments(meatToo, start: 0, end: 2, showReadings: false) == [ReadingSegment(text: "肉も")])
        #expect(readingSegments(caluroso, start: 2, end: 5, showReadings: true) == [ReadingSegment(text: "lur")])
        #expect(readingSegments(caluroso, start: 3, end: 3, showReadings: true).isEmpty)
        let empty = Snapshot(text: "肉", reading: [ReadingToken("肉", "")], lang: .ja, translation: "meat")
        #expect(readingSegments(empty, start: 0, end: 1, showReadings: true) == [ReadingSegment(text: "肉")])
    }

    @Test func slicesByUTF16CodeUnits() {
        let emoji = Snapshot(text: "😀 hola", lang: .es, translation: "smile hello")
        #expect(readingSegments(emoji, start: 0, end: 2, showReadings: true) == [ReadingSegment(text: "😀")])
        #expect(readingSegments(emoji, start: 3, end: 7, showReadings: true) == [ReadingSegment(text: "hola")])
    }

    @Test func marksMismatchedChineseTokens() {
        let zh = Snapshot(
            text: "我很高兴",
            reading: [ReadingToken("我", "wǒ"), ReadingToken("很高兴", "hěn gāo")],
            lang: .zh,
            translation: "I am very happy"
        )
        #expect(readingSegments(zh, start: 0, end: 4, showReadings: true) == [
            ReadingSegment(text: "我", annotation: "wǒ", isMismatched: false),
            ReadingSegment(text: "很高兴", annotation: "hěn gāo", isMismatched: true),
        ])
    }
}
