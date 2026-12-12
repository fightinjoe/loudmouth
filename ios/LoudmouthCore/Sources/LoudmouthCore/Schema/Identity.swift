import Foundation

/// `text.normalize('NFC').trim()`.
public func normalizeIdentityText(_ text: String) -> String {
    jsTrim(text.precomposedStringWithCanonicalMapping)
}

/// The card's library identity, byte-identical to the TypeScript `cardIdentity` (`JSON.stringify` of a tuple).
@inline(never)
public func cardIdentity(_ card: Card) -> String {
    switch card.kind {
    case let .word(partOfSpeech, senseKey):
        jsJSONTuple([
            .string("word"), .string(card.lang.rawValue), .string(normalizeIdentityText(card.text)),
            .string(partOfSpeech.rawValue), .string(senseKey),
        ])
    case .phrase:
        jsJSONTuple([.string("phrase"), .string(card.lang.rawValue), .string(normalizeIdentityText(card.text))])
    case let .chunk(source, _, _):
        jsJSONTuple([
            .string("chunk"), .string(card.lang.rawValue),
            source.ref?.occurrenceId.map(JSTupleElement.string) ?? .null,
            .string(source.snapshot.text), .integer(source.span.start), .integer(source.span.end),
        ])
    }
}

/// The evidence identity, byte-identical to the TypeScript `evidenceIdentity`.
public func evidenceIdentity(_ evidence: Evidence) -> String {
    jsJSONTuple([
        .string(evidence.snapshot.lang.rawValue), .string(evidence.snapshot.text), .string(evidence.snapshot.translation),
        evidence.ref?.occurrenceId.map(JSTupleElement.string) ?? .null,
        .integer(evidence.span.start), .integer(evidence.span.end),
    ])
}
