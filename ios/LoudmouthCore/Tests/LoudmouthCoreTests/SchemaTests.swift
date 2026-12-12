import Foundation
import Testing
@testable import LoudmouthCore

private func parse(_ text: String) throws -> JSONValue {
    try JSONValue.parse(Data(text.utf8))
}

private func rejection(_ body: () throws -> Void) -> String? {
    do {
        try body()
        return nil
    } catch let error as SchemaError {
        return error.description
    } catch {
        return "unexpected \(error)"
    }
}

@Suite("JSONValue")
struct SchemaJSONValueTests {
    @Test func distinguishesBooleansFromNumbers() throws {
        #expect(try parse("[true, false, 1, 0, 1.0, -0, 2.5, null]") == .array([
            .bool(true), .bool(false), .number(1), .number(0), .number(1), .number(0), .number(2.5), .null,
        ]))
        #expect(try parse("true") == .bool(true))
        #expect(try parse("\"text\"") == .string("text"))
        let span = try parse(#"{"start": true, "end": 1}"#)
        #expect(rejection { _ = try nonnegativeInteger(member(span, "start"), "span.start") } == "span.start must be a nonnegative integer")
        #expect(try nonnegativeInteger(member(span, "end"), "span.end") == 1)
        // JSON `1.0` is the JavaScript integer 1.
        #expect(try nonnegativeInteger(try parse("1.0"), "n") == 1)
        #expect(try nonnegativeInteger(try parse("9007199254740991"), "n") == 9_007_199_254_740_991)
        #expect(rejection { _ = try nonnegativeInteger(try parse("9007199254740992"), "n") } == "n must be a nonnegative integer")
    }

    @Test func rejectsMalformedJSON() {
        for text in [
            "", " ", "{", "[1,]", "{\"a\":1,}", "{'a': 1}", "NaN", "Infinity", "{\"a\" 1}", "[1] [2]", "01", "1.", ".5", "+1",
            "-", "1e", "tru", "nul", "/* c */ 1", "\"\t\"", "\"\\x\"", "\"\\u12\"", "\"open", "[1 2]", "{1: 2}", "\u{a0}1",
        ] {
            #expect(rejection { _ = try parse(text) } == "json must be valid JSON", "\(text)")
        }
    }

    @Test func acceptsWhatJSONParseAccepts() throws {
        #expect(try parse("\u{feff} \t\r\n{\"a\":1,\"a\":2} \n") == .object(["a": .number(2)]))
        #expect(try parse("-0.5e+2") == .number(-50))
        #expect(try parse("1E-2") == .number(0.01))
        #expect(try parse("1e400") == .number(.infinity))
        #expect(try parse(#""\u00e9\/\b\f\n\r\t\"\\""#) == .string("\u{e9}/\u{8}\u{c}\n\r\t\"\\"))
        #expect(try parse("[]") == .array([]) && parse("{}") == .object([:]))
    }

    @Test func rejectsUnrepresentableInput() {
        #expect(rejection { _ = try parse(#"{"caf\u00e9": 1, "cafe\u0301": 2}"#) }
            == "json must not contain object keys that differ only by Unicode normalization")
        for text in [#""\ud800""#, #""\udc00""#, #""\ud800\u0041""#, #""\ud800x""#] {
            #expect(rejection { _ = try parse(text) } == "json must not contain unpaired UTF-16 surrogates", "\(text)")
        }
        #expect(rejection { _ = try parse(String(repeating: "[", count: 513) + String(repeating: "]", count: 513)) }
            == "json must not nest deeper than 512 levels")
        #expect(rejection { _ = try parse(String(repeating: "[", count: 512) + String(repeating: "]", count: 512)) } == nil)
    }

    @Test func replacesInvalidUTF8LikeTextDecoder() throws {
        #expect(try JSONValue.parse(Data([0x22, 0x61, 0xFF, 0x62, 0x22])) == .string("a\u{fffd}b"))
    }

    @Test func preservesStringsExactly() throws {
        let value = try parse(#"["cafe\u0301", "caf\u00e9", " padded\u3000", "\ud83d\ude00"]"#)
        guard case let .array(strings) = value else { Issue.record("not an array"); return }
        let units = strings.map { value -> [UInt16] in
            guard case let .string(string) = value else { return [] }
            return Array(string.utf16)
        }
        #expect(units == [
            Array("cafe\u{301}".utf16), Array("caf\u{e9}".utf16), Array(" padded\u{3000}".utf16), [0xD83D, 0xDE00],
        ])
    }

    @Test func encodesWireShape() throws {
        let card = Card(lang: .ja, text: "肉", reading: [ReadingToken("肉", "にく")], translation: "meat", kind: .word(partOfSpeech: .noun, senseKey: "meat"))
        #expect(try JSONValue(encoding: card) == .object([
            "type": .string("word"), "lang": .string("ja"), "text": .string("肉"),
            "reading": .array([.array([.string("肉"), .string("にく")])]), "translation": .string("meat"),
            "partOfSpeech": .string("noun"), "senseKey": .string("meat"),
        ]))
        #expect(try JSONValue(encoding: ReadingToken("も", nil)) == .array([.string("も"), .null]))
    }

    @Test func serializesStringsLikeJavaScript() {
        #expect(jsJSONString("a\"b\\c/\u{8}\u{c}\n\r\t\u{1}\u{1f}\u{7f}\u{2028}😀") == #""a\"b\\c/\b\f\n\r\t\u0001\u001f"# + "\u{7f}\u{2028}😀\"")
        #expect(jsJSONTuple([.string("chunk"), .null, .integer(0), .integer(12)]) == #"["chunk",null,0,12]"#)
    }
}

@Suite("Schema UTF-16 rules")
struct SchemaUTF16Tests {
    private let snapshot = Snapshot(text: "𠮷野家で食べる", lang: .ja, translation: "eat at Yoshinoya")

    private func evidenceJSON(_ text: String, _ start: Int, _ end: Int, lang: String = "ja") -> JSONValue {
        .object([
            "snapshot": .object(["lang": .string(lang), "text": .string(text), "translation": .string("t")]),
            "span": .object(["start": .number(Double(start)), "end": .number(Double(end))]),
        ])
    }

    @Test func spansCountSurrogatePairsAsTwoUnits() throws {
        let evidence = try validateEvidence(evidenceJSON(snapshot.text, 0, 3))
        #expect(evidence.span == Span(start: 0, end: 3))
        #expect(evidenceIdentity(evidence) == #"["ja","𠮷野家で食べる","t",null,0,3]"#)
        #expect(rejection { _ = try validateEvidence(evidenceJSON(snapshot.text, 1, 3)) } == "source.span must not split a UTF-16 surrogate pair")
        #expect(rejection { _ = try validateEvidence(evidenceJSON(snapshot.text, 0, 9)) } == "source.span must be a nonempty [start, end) range within snapshot.text")
        #expect(try validateEvidence(evidenceJSON(snapshot.text, 5, 8)).span.end == 8)
    }

    @Test func spansMayEndInsideAGraphemeCluster() throws {
        // が written as か + U+3099: one Character, two UTF-16 code units.
        let text = "か\u{3099}っこいい"
        #expect(text.count == 5 && text.utf16.count == 6)
        let card = try validateCard(.object([
            "type": .string("chunk"), "lang": .string("ja"), "text": .string("か"), "translation": .string("ka"),
            "role": .string("r"), "explanation": .string("e"), "source": evidenceJSON(text, 0, 1),
        ]))
        #expect(cardIdentity(card) == #"["chunk","ja",null,"か\#u{3099}っこいい",0,1]"#)
        #expect(rejection {
            _ = try validateCard(.object([
                "type": .string("chunk"), "lang": .string("ja"), "text": .string("が"), "translation": .string("ga"),
                "role": .string("r"), "explanation": .string("e"), "source": evidenceJSON(text, 0, 2),
            ]))
        } == "card.text must equal the exact source span")
    }

    @Test func lengthBoundsCountCodeUnits() {
        let family = "👨‍👩‍👧"
        #expect(family.count == 1 && family.utf16.count == 8)
        #expect(rejection { _ = try requiredString(.string(String(repeating: family, count: 15)), "title", 120) } == nil)
        #expect(rejection { _ = try requiredString(.string(String(repeating: family, count: 16)), "title", 120) }
            == "title must be at most 120 UTF-16 code units")
        #expect(rejection { _ = try requiredString(.string("\u{3000}\u{feff}\n"), "title", 120) } == "title must be a nonblank string")
        #expect(rejection { _ = try requiredString(.string("\u{200b}"), "title", 120) } == nil)
    }

    @Test func breakdownChunksUseUTF16Offsets() throws {
        let source = PhraseSource(snapshot: Snapshot(text: "😀 sí", lang: .es, translation: "smile yes"))
        let request = try validateBreakdownRequest(BreakdownRequest(source: source))
        let sourceJSON = try JSONValue(encoding: source)
        guard case var .object(evidence) = sourceJSON else { Issue.record("not an object"); return }
        evidence["span"] = .object(["start": .number(3), "end": .number(5)])
        let word: JSONValue = .object([
            "card": .object([
                "type": .string("word"), "lang": .string("es"), "text": .string("sí"), "translation": .string("yes"),
                "partOfSpeech": .string("interjection"), "senseKey": .string("yes"),
            ]),
            "sources": .array([.object(evidence)]),
        ])
        let response: JSONValue = .object([
            "schemaVersion": .number(2),
            "chunks": .array([.object([
                "start": .number(3), "end": .number(5), "text": .string("sí"), "gloss": .string("yes"),
                "role": .string("interjection"), "explanation": .string("Agreement."), "words": .array([word]),
                "target": .object(["kind": .string("word"), "index": .number(0)]),
            ])]),
            "flags": .array([]),
            "usage": .object([
                "model": .string("m"), "inputTokens": .number(0), "outputTokens": .number(0), "totalTokens": .number(0),
                "costUsd": .null, "durationMs": .number(0),
            ]),
        ])
        // The leading emoji is meaningful content, so leaving it uncovered is rejected.
        #expect(rejection { _ = try validateBreakdownResponse(response, request: request) } == "response.chunks[0] leaves meaningful source content uncovered")
        let punctuated = try validateBreakdownRequest(BreakdownRequest(source: PhraseSource(snapshot: Snapshot(text: "¡! sí", lang: .es, translation: "smile yes"))))
        #expect(rejection { _ = try validateBreakdownResponse(response, request: punctuated) } == "response.chunks[0].words[0].sources[0].snapshot must exactly match the request source snapshot")
    }
}

@Suite("Schema bounds and errors")
struct SchemaBoundsTests {
    private func image(_ dataUrl: String) -> JSONValue {
        .object(["dataUrl": .string(dataUrl), "mediaType": .string("image/png"), "width": .number(16), "height": .number(9)])
    }

    @Test func pngDataURLLengthBounds() throws {
        let header = "data:image/png;base64,iVBORw0KGgo"
        let longest = header + String(repeating: "A", count: 8 * 1024 * 1024 - 11)
        #expect(try validatePhrasebookImage(image(longest)).width == 16)
        #expect(rejection { _ = try validatePhrasebookImage(image(longest + "AAAA")) } == "image.dataUrl must be at most 8388630 UTF-16 code units")
    }

    @Test func pngDataDecodes() throws {
        let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] + Array(repeating: 0, count: 28))
        let decoded = try validatePhrasebookImage(image("data:image/png;base64," + png.base64EncodedString()))
        #expect(decoded.pngData == png)
    }

    @Test func errorsDescribePathAndMessage() {
        let error = SchemaError(path: "response.groups[0].thingsToSay[1].card.text", message: "must be a nonblank string")
        #expect(error.description == "response.groups[0].thingsToSay[1].card.text must be a nonblank string")
        #expect(error.localizedDescription == error.description)
        #expect(rejection { _ = try validatePhrasebookTitleResponse(.object(["title": .string(" ")])) } == "Invalid phrasebook title response")
    }

    @Test func breakdownRequestValidatesTypedValues() throws {
        let snapshot = Snapshot(text: "hola", lang: .es, translation: "hello")
        var request = BreakdownRequest(
            source: PhraseSource(snapshot: snapshot),
            context: BreakdownContext(generation: Generation(seed: "travel", ability: .basics, answers: ["Where?": "Madrid"]), groupTitle: "Greetings", speaker: .you)
        )
        #expect(try validateBreakdownRequest(request) == request)
        request.context?.generation?.answers["Why?"] = " "
        #expect(rejection { _ = try validateBreakdownRequest(request) } == #"request.context.generation.answers["Why?"] must be a nonblank string"#)
        request.context = nil
        request.schemaVersion = 3
        #expect(rejection { _ = try validateBreakdownRequest(request) } == "request.schemaVersion must be 2")
    }

    @Test func multipleUnknownFieldsReportTheSmallestKey() {
        #expect(rejection { _ = try validateSnapshot(.object(["lang": .string("es"), "zeta": .null, "alpha": .null])) } == "snapshot.alpha is not allowed")
    }

    @Test func stampArtworkValidatesOptionalDiagonalTile() throws {
        var artwork = testStampArtwork
        artwork.layout.tile = StampDiagonalTile(
            width: 24,
            height: 20,
            angle: 16,
            placements: (0..<8).map { i in
                StampTilePlacement(stamp: i, x: Double(i * 3), y: Double(i * 2), rotation: -12.5)
            }
        )
        let encoded = try JSONValue(encoding: artwork)
        let validated = try validateStampArtwork(encoded)
        #expect(validated.layout.tile == artwork.layout.tile)

        func mutateTile(_ mutator: (inout [String: JSONValue]) -> Void) -> JSONValue {
            guard case var .object(root) = encoded,
                  case var .object(layout) = root["layout"],
                  case var .object(tile) = layout["tile"] else { preconditionFailure() }
            mutator(&tile)
            layout["tile"] = .object(tile)
            root["layout"] = .object(layout)
            return .object(root)
        }

        #expect(rejection { _ = try validateStampArtwork(mutateTile { $0["kind"] = .string("hex") }) }
            == #"artwork.layout.tile.kind must be one of "diagonal""#)
        #expect(rejection { _ = try validateStampArtwork(mutateTile { $0["width"] = .number(0) }) }
            == "artwork.layout.tile.width must be a positive finite number up to 16000")
        #expect(rejection { _ = try validateStampArtwork(mutateTile { $0["angle"] = .number(181) }) }
            == "artwork.layout.tile.angle must be a finite number from -180 to 180")
        #expect(rejection {
            _ = try validateStampArtwork(mutateTile { tile in
                if case var .array(placements) = tile["placements"], case var .object(last) = placements[7] {
                    last["stamp"] = .number(0)
                    placements[7] = .object(last)
                    tile["placements"] = .array(placements)
                }
            })
        } == "artwork.layout.tile.placements[7].stamp must not repeat")
        #expect(rejection {
            _ = try validateStampArtwork(mutateTile { tile in
                if case var .array(placements) = tile["placements"], case var .object(first) = placements[0] {
                    first["x"] = .number(25)
                    placements[0] = .object(first)
                    tile["placements"] = .array(placements)
                }
            })
        } == "artwork.layout.tile.placements[0].x must lie inside the tile")
    }
}

private func member(_ value: JSONValue, _ key: String) -> JSONValue? {
    guard case let .object(object) = value else { return nil }
    return object[key]
}
