import Foundation

// Port of the pure parts of `web/app/src/js/phrase-breakdown.ts` and the range rendering in
// `web/app/src/components/source-context.ts`. Offsets are UTF-16 code units.

public enum BreakdownRequestError: Error, Equatable, LocalizedError {
    case notPhrase

    public var errorDescription: String? {
        switch self {
        case .notPhrase: "Only Phrase entries can be broken down."
        }
    }
}

/// Builds the exact request for the active Phrase occurrence (web `cardRequest`). Presentation settings
/// never enter the request or cache key; generation context is included only when `deck` is the entry's
/// actual saved phrasebook, and the topic title and speaker only when the occurrence belongs to it.
public func cardRequest(_ entry: LibraryEntry, deck: Deck? = nil, group: GroupRecord? = nil) throws -> BreakdownRequest {
    guard entry.card.type == .phrase else { throw BreakdownRequestError.notPhrase }
    let card = entry.card
    let occurrence = entry.occurrence
    let snapshot = Snapshot(
        text: card.text, reading: card.reading, romanization: card.romanization,
        lang: card.lang, translation: occurrence?.translation ?? card.translation
    )
    let source = PhraseSource(snapshot: snapshot, ref: SourceRef(cardId: entry.cardId, occurrenceId: occurrence?.id))

    let activeDeck = deck.flatMap { deck in
        entry.membership?.deckId == deck.id || occurrence?.deckId == deck.id ? deck : nil
    }
    let activeOccurrence = activeDeck.flatMap { deck in occurrence?.deckId == deck.id ? occurrence : nil }
    let activeGroup = activeDeck.flatMap { deck in
        group.flatMap { group in
            group.deckId == deck.id && activeOccurrence?.groupId == group.id ? group : nil
        }
    }
    var context: BreakdownContext?
    if let activeDeck {
        let value = BreakdownContext(
            generation: activeDeck.generation, groupTitle: activeGroup?.title, speaker: activeOccurrence?.speaker
        )
        if value.generation != nil || value.groupTitle != nil || value.speaker != nil { context = value }
    }
    return try validateBreakdownRequest(BreakdownRequest(source: source, context: context))
}

public let breakdownCacheKeyVersion = "v1"

/// The cache key for a breakdown request: version prefix + canonical JSON (sorted keys) of the validated request.
/// Bytes, not `String`, so requests that differ only in Unicode normalization never share analysis.
public func breakdownCacheKey(_ request: BreakdownRequest) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    var data = Data("\(breakdownCacheKeyVersion):".utf8)
    data.append(try encoder.encode(validateBreakdownRequest(request)))
    return data
}

public enum BreakdownTargetKind: String, Hashable, Sendable {
    case word, chunk
}

/// One visible star control in a breakdown.
public struct BreakdownCandidateLocation: Hashable, Sendable {
    public var identity: String
    public var candidate: Candidate
    public var chunkIndex: Int
    public var kind: BreakdownTargetKind
    public var wordIndex: Int?
    public var primary: Bool

    public init(identity: String, candidate: Candidate, chunkIndex: Int, kind: BreakdownTargetKind, wordIndex: Int?, primary: Bool) {
        self.identity = identity
        self.candidate = candidate
        self.chunkIndex = chunkIndex
        self.kind = kind
        self.wordIndex = wordIndex
        self.primary = primary
    }
}

/// One location per visible star control, in display order. A Word selected as a chunk's target is
/// represented by its nested Word control, never duplicated; a Chunk target precedes the chunk's Words.
public func breakdownCandidates(_ breakdown: BreakdownResponse) -> [BreakdownCandidateLocation] {
    var locations: [BreakdownCandidateLocation] = []
    for (chunkIndex, chunk) in breakdown.chunks.enumerated() {
        locations.append(contentsOf: breakdownCandidates(chunk, chunkIndex: chunkIndex))
    }
    return locations
}

/// The star controls of one chunk, in display order.
public func breakdownCandidates(_ chunk: BreakdownChunk, chunkIndex: Int) -> [BreakdownCandidateLocation] {
    var locations: [BreakdownCandidateLocation] = []
    var targetWord: Int?
    switch chunk.target {
    case let .chunk(card):
        locations.append(BreakdownCandidateLocation(
            identity: cardIdentity(card), candidate: Candidate(card: card),
            chunkIndex: chunkIndex, kind: .chunk, wordIndex: nil, primary: true
        ))
    case let .word(index):
        targetWord = index
    }
    for (wordIndex, candidate) in chunk.words.enumerated() {
        locations.append(BreakdownCandidateLocation(
            identity: cardIdentity(candidate.card), candidate: candidate,
            chunkIndex: chunkIndex, kind: .word, wordIndex: wordIndex, primary: targetWord == wordIndex
        ))
    }
    return locations
}

/// The candidate behind a star control, or nil when the location no longer exists in `breakdown`.
public func candidateAt(_ breakdown: BreakdownResponse, chunkIndex: Int, kind: BreakdownTargetKind, wordIndex: Int? = nil) -> Candidate? {
    guard breakdown.chunks.indices.contains(chunkIndex) else { return nil }
    let chunk = breakdown.chunks[chunkIndex]
    switch kind {
    case .chunk:
        if case let .chunk(card) = chunk.target { return Candidate(card: card) }
        return nil
    case .word:
        guard let wordIndex, chunk.words.indices.contains(wordIndex) else { return nil }
        return chunk.words[wordIndex]
    }
}

/// The saved state behind a breakdown star control.
public struct BreakdownTargetRecord: Hashable, Sendable {
    /// The library card with this identity, if one exists.
    public var cardId: String?
    /// The star on the deck's membership of that card.
    public var starredAt: Date?

    public init(cardId: String? = nil, starredAt: Date? = nil) {
        self.cardId = cardId
        self.starredAt = starredAt
    }
}

extension LibraryGraph {
    /// Resolves a candidate identity against the library: the card with that exact identity key and the
    /// star on its membership in `deckId` (web `readTargetStates`).
    public func breakdownTarget(identity: String, deckId: String) -> BreakdownTargetRecord {
        guard let record = card(identityKey: identity) else { return BreakdownTargetRecord() }
        return BreakdownTargetRecord(
            cardId: record.id,
            starredAt: membershipsByKey[MembershipKey(deckId: deckId, cardId: record.id)]?.starredAt
        )
    }
}

/// A run of source text, annotated when it is exactly one reading token with a non-empty annotation.
public struct ReadingSegment: Hashable, Sendable {
    public var text: String
    public var annotation: String?
    public var isMismatched: Bool

    public init(text: String, annotation: String? = nil, isMismatched: Bool = false) {
        self.text = text
        self.annotation = annotation
        self.isMismatched = isMismatched
    }
}

/// `[start, end)` of `snapshot.text` (web `renderRange` with `readingTokens`). With readings shown, a token
/// cut by the range renders its covered text without annotation; tokens without annotation render plain.
public func readingSegments(_ snapshot: Snapshot, start: Int, end: Int, showReadings: Bool) -> [ReadingSegment] {
    let units = Array(snapshot.text.utf16)
    let lower = max(0, min(start, units.count))
    let upper = max(lower, min(end, units.count))
    func slice(_ from: Int, _ to: Int) -> String { String(decoding: units[from..<to], as: UTF16.self) }
    guard showReadings, let reading = snapshot.reading else {
        return upper > lower ? [ReadingSegment(text: slice(lower, upper))] : []
    }
    let mismatches = Set(readingSyllableMismatches(lang: snapshot.lang, reading: reading))
    var segments: [ReadingSegment] = []
    var offset = 0
    for (tokenIndex, token) in reading.enumerated() {
        let tokenStart = offset
        offset += token.base.utf16.count
        let from = max(lower, tokenStart)
        let to = min(upper, offset, units.count)
        guard to > from else { continue }
        let whole = from == tokenStart && to == offset
        let annotation = whole ? token.annotation.flatMap { $0.isEmpty ? nil : $0 } : nil
        segments.append(ReadingSegment(
            text: slice(from, to),
            annotation: annotation,
            isMismatched: whole && annotation != nil && mismatches.contains(tokenIndex)
        ))
    }
    return segments
}
