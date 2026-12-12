import Foundation
import Testing
@testable import LoudmouthCore

// Runs every case in Fixtures/schema-conformance.json (written by `node scripts/ios-conformance-fixtures.mjs`
// from the TypeScript validators) through the Swift port: the same inputs must be accepted or rejected with
// the same error message (path included), accepted values must yield identical identity keys, and the typed
// result must re-encode to exactly the input.

struct SchemaConformanceCase: Sendable, CustomTestStringConvertible {
    let name: String
    let validator: String
    let input: JSONValue
    let path: String?
    let text: String?
    let request: JSONValue?
    let error: String?
    let cards: [String]
    let evidence: [String]
    let value: String?

    var testDescription: String { name }

    static let all: [SchemaConformanceCase] = {
        let url = Bundle.module.url(forResource: "schema-conformance", withExtension: "json", subdirectory: "Fixtures")!
        guard case let .array(entries) = try! JSONValue.parse(Data(contentsOf: url)) else { fatalError("fixture must be an array") }
        return entries.map { entry in
            guard case let .object(object) = entry else { fatalError("fixture case must be an object") }
            func string(_ key: String) -> String? {
                guard case let .string(value)? = object[key] else { return nil }
                return value
            }
            func strings(_ key: String) -> [String] {
                guard case let .array(values)? = object[key] else { return [] }
                return values.map { value in
                    guard case let .string(string) = value else { fatalError("\(key) must contain strings") }
                    return string
                }
            }
            return SchemaConformanceCase(
                name: string("name")!, validator: string("validator")!, input: object["input"]!, path: string("path"),
                text: string("text"), request: object["request"], error: string("error"),
                cards: strings("cards"), evidence: strings("evidence"), value: string("value")
            )
        }
    }()
}

/// Exact JSON equality: strings by UTF-16 code units, objects by exact key sets.
func strictlyEqual(_ left: JSONValue, _ right: JSONValue) -> Bool {
    switch (left, right) {
    case (.null, .null): true
    case let (.bool(a), .bool(b)): a == b
    case let (.number(a), .number(b)): a == b
    case let (.string(a), .string(b)): a.utf16.elementsEqual(b.utf16)
    case let (.array(a), .array(b)): a.count == b.count && zip(a, b).allSatisfy(strictlyEqual)
    case let (.object(a), .object(b)):
        a.count == b.count && a.allSatisfy { key, value in
            b.contains { otherKey, other in key.utf16.elementsEqual(otherKey.utf16) && strictlyEqual(value, other) }
        }
    default: false
    }
}

private func member(_ value: JSONValue, _ keys: Any...) -> JSONValue {
    keys.reduce(value) { current, key in
        switch (current, key) {
        case let (.object(object), key as String): object[key] ?? .null
        case let (.array(array), index as Int): array[index]
        default: .null
        }
    }
}

private func flagJSON(_ flag: PhrasebookFlag) -> JSONValue {
    var object: [String: JSONValue] = ["code": .string(flag.code.rawValue), "groupIndex": .number(Double(flag.groupIndex))]
    if let section = flag.section { object["section"] = .string(section) }
    if let reason = flag.reason { object["reason"] = .string(reason) }
    for (key, value) in [
        ("index", flag.index), ("wordIndex", flag.wordIndex), ("familyIndex", flag.familyIndex),
        ("exchangeIndex", flag.exchangeIndex), ("lineIndex", flag.lineIndex),
        ("responseIndex", flag.responseIndex), ("received", flag.received), ("limit", flag.limit),
    ] {
        if let value { object[key] = .number(Double(value)) }
    }
    return .object(object)
}

private func usageMatches(_ usage: Usage, _ json: JSONValue) -> Bool {
    strictlyEqual(json, .object([
        "model": .string(usage.model), "inputTokens": .number(Double(usage.inputTokens)),
        "outputTokens": .number(Double(usage.outputTokens)), "totalTokens": .number(Double(usage.totalTokens)),
        "costUsd": usage.costUsd.map(JSONValue.number) ?? .null, "durationMs": .number(usage.durationMs),
    ]))
}

private struct Accepted {
    var cards: [String] = []
    var evidence: [String] = []
    var value: String?
}

private func collect(_ candidate: Candidate, _ accepted: inout Accepted) {
    accepted.cards.append(cardIdentity(candidate.card))
    accepted.evidence += (candidate.sources ?? []).map(evidenceIdentity)
}

private func collect(_ group: PhrasebookGroup, _ accepted: inout Accepted) {
    accepted.cards += group.thingsToSay.map { cardIdentity($0.card) }
    for exchange in group.likelyExchanges {
        for line in exchange.lines { accepted.cards += line.responses.map { cardIdentity($0.card) } }
    }
    accepted.cards += group.exampleConversation.map { cardIdentity($0.card) }
    for family in group.words { for item in family.items { collect(item, &accepted) } }
}

/// Runs the Swift validator for `c`, asserting that the typed result re-encodes to the input.
private func run(_ c: SchemaConformanceCase) throws -> Accepted {
    var accepted = Accepted()
    let input = c.input
    func expectRoundTrip<T: Encodable>(_ value: T, _ json: JSONValue, sourceLocation: SourceLocation = #_sourceLocation) throws {
        #expect(strictlyEqual(try JSONValue(encoding: value), json), "typed value does not re-encode to the input", sourceLocation: sourceLocation)
    }
    switch c.validator {
    case "validateReadingTokens":
        try expectRoundTrip(try validateReadingTokens(input, text: c.text!, path: c.path ?? "reading"), input)
    case "validateSnapshot":
        try expectRoundTrip(try validateSnapshot(input, path: c.path ?? "snapshot"), input)
    case "validateEvidence":
        let evidence = try validateEvidence(input, path: c.path ?? "source")
        try expectRoundTrip(evidence, input)
        accepted.evidence.append(evidenceIdentity(evidence))
    case "validateCard":
        let card = try validateCard(input, path: c.path ?? "card")
        try expectRoundTrip(card, input)
        accepted.cards.append(cardIdentity(card))
    case "validateCandidate":
        let candidate = try validateCandidate(input, path: c.path ?? "candidate")
        try expectRoundTrip(candidate, input)
        collect(candidate, &accepted)
    case "validatePhrasebookGroup":
        let group = try validatePhrasebookGroup(input, path: c.path ?? "group")
        try expectRoundTrip(group, input)
        collect(group, &accepted)
    case "validatePhrasebookResponse":
        let response = try validatePhrasebookResponse(input)
        #expect(strictlyEqual(.string(response.title), member(input, "title")))
        try expectRoundTrip(response.groups, member(input, "groups"))
        #expect(strictlyEqual(.array(response.flags.map(flagJSON)), member(input, "flags")))
        #expect(usageMatches(response.usage, member(input, "usage")))
        for group in response.groups { collect(group, &accepted) }
    case "validateContextResult":
        let response = try validateContextResult(input)
        #expect(strictlyEqual(.array(response.questions.map { question in
            .object(["label": .string(question.label), "options": .array(question.options.map(JSONValue.string))])
        }), member(input, "questions")))
        #expect(strictlyEqual(.array(response.checklist.map { item in
            .object(["label": .string(item.label), "checked": .bool(item.checked)])
        }), member(input, "checklist")))
        try expectRoundTrip(response.artwork, member(input, "artwork"))
        #expect(usageMatches(response.usage, member(input, "usage")))
    case "validateTopicsRequest":
        let request = try validateTopicsRequest(input)
        try expectRoundTrip(request, input)
        #expect(try validateTopicsRequest(request) == request)
    case "validateTopicsResponse":
        let response = try validateTopicsResponse(input)
        try expectRoundTrip(response.checklist, member(input, "checklist"))
        #expect(usageMatches(response.usage, member(input, "usage")))
    case "validateStampSubjects":
        try expectRoundTrip(try validateStampSubjects(input, path: c.path ?? "stamps"), input)
    case "validateContextArtwork":
        try expectRoundTrip(try validateContextArtwork(input, path: c.path ?? "artwork"), input)
    case "validatePhrasebookImageRequest":
        try expectRoundTrip(try validatePhrasebookImageRequest(input), input)
    case "validatePhrasebookImage":
        try expectRoundTrip(try validatePhrasebookImage(input, path: c.path ?? "image"), input)
    case "validateStampArtwork":
        try expectRoundTrip(try validateStampArtwork(input, path: c.path ?? "artwork"), input)
    case "validatePhrasebookImageResponse":
        try expectRoundTrip(try validatePhrasebookImageResponse(input), input)
    case "validateBreakdownRequest":
        let request = try breakdownRequestValue(input)
        try expectRoundTrip(request, input)
        #expect(try validateBreakdownRequest(request) == request)
    case "validateBreakdownResponse":
        let request = try breakdownRequestValue(c.request!)
        let response = try validateBreakdownResponse(input, request: request)
        guard case let .array(chunkValues) = member(input, "chunks") else { throw SchemaError(path: "fixture", message: "chunks must be an array") }
        #expect(response.chunks.count == chunkValues.count)
        for (index, chunk) in response.chunks.enumerated() {
            let json = member(input, "chunks", index)
            #expect(strictlyEqual(.number(Double(chunk.start)), member(json, "start")))
            #expect(strictlyEqual(.number(Double(chunk.end)), member(json, "end")))
            for (key, value) in [("text", chunk.text), ("gloss", chunk.gloss), ("role", chunk.role), ("explanation", chunk.explanation)] {
                #expect(strictlyEqual(.string(value), member(json, key)))
            }
            try expectRoundTrip(chunk.words, member(json, "words"))
            for word in chunk.words { collect(word, &accepted) }
            switch chunk.target {
            case let .word(index):
                #expect(strictlyEqual(.object(["kind": .string("word"), "index": .number(Double(index))]), member(json, "target")))
            case let .chunk(card):
                try expectRoundTrip(card, member(json, "target", "card"))
                accepted.cards.append(cardIdentity(card))
            }
            if let grammar = chunk.grammar {
                try expectRoundTrip(grammar, member(json, "grammar"))
            } else {
                #expect(member(json, "grammar") == .null)
            }
            if let examples = chunk.examples {
                try expectRoundTrip(examples, member(json, "examples"))
            } else {
                #expect(member(json, "examples") == .null)
            }
        }
        #expect(strictlyEqual(.array(response.flags.map { flag in
            switch flag {
            case let .wordSourceMissing(chunkIndex, wordIndex, reason):
                return .object([
                    "code": .string("word-source-missing"), "chunkIndex": .number(Double(chunkIndex)),
                    "wordIndex": .number(Double(wordIndex)), "reason": .string(reason.rawValue),
                ])
            case let .readingMismatchWord(chunkIndex, wordIndex):
                return .object([
                    "code": .string("reading-mismatch"), "chunkIndex": .number(Double(chunkIndex)),
                    "wordIndex": .number(Double(wordIndex)),
                ])
            case let .readingMismatchExample(chunkIndex, exampleIndex):
                return .object([
                    "code": .string("reading-mismatch"), "chunkIndex": .number(Double(chunkIndex)),
                    "exampleIndex": .number(Double(exampleIndex)),
                ])
            }
        }), member(input, "flags")))
        #expect(usageMatches(response.usage, member(input, "usage")))
    case "validateCardBatch":
        let batch = try validateCardBatch(input)
        try expectRoundTrip(batch, input)
        for candidate in batch.cards { collect(candidate, &accepted) }
    case "normalizeIdentityText":
        guard case let .string(text) = input else { throw SchemaError(path: "fixture", message: "input must be a string") }
        accepted.value = normalizeIdentityText(text)
    case "validatePhrasebookTitleResponse":
        accepted.value = try validatePhrasebookTitleResponse(input)
    default:
        Issue.record("unknown validator \(c.validator)")
    }
    return accepted
}

@Suite("Schema conformance with the TypeScript validators")
struct SchemaConformanceTests {
    @Test("fixture covers every validator")
    func coverage() {
        let validators = Set(SchemaConformanceCase.all.map(\.validator))
        #expect(validators == [
            "validateReadingTokens", "validateSnapshot", "validateEvidence", "validateCard", "validateCandidate",
            "validatePhrasebookGroup", "validatePhrasebookResponse", "validateContextResult", "validateTopicsRequest",
            "validateTopicsResponse", "validateStampSubjects", "validateContextArtwork", "validatePhrasebookImageRequest",
            "validatePhrasebookImage", "validateStampArtwork", "validatePhrasebookImageResponse",
            "validateBreakdownRequest", "validateBreakdownResponse", "validateCardBatch", "normalizeIdentityText",
            "validatePhrasebookTitleResponse",
        ])
        #expect(SchemaConformanceCase.all.count > 400)
    }

    @Test(arguments: SchemaConformanceCase.all)
    func conforms(_ c: SchemaConformanceCase) throws {
        let accepted: Accepted
        do {
            accepted = try run(c)
        } catch let error as SchemaError {
            #expect(error.description == c.error, "Swift rejected with \(error.description)")
            #expect(c.error?.hasPrefix(error.path.isEmpty ? "" : error.path + " ") == true, "error path \(error.path)")
            return
        }
        #expect(c.error == nil, "Swift accepted an input TypeScript rejects")
        #expect(accepted.cards.map { Array($0.utf16) } == c.cards.map { Array($0.utf16) }, "cards \(accepted.cards)")
        #expect(accepted.evidence.map { Array($0.utf16) } == c.evidence.map { Array($0.utf16) }, "evidence \(accepted.evidence)")
        #expect(accepted.value.map { Array($0.utf16) } == c.value.map { Array($0.utf16) })
    }
}
