import Foundation

// Port of the /phrase-breakdown (v2) request and response checks.

/// Validates a request exactly as the TypeScript `validateBreakdownRequest` validates its wire JSON.
public func validateBreakdownRequest(_ request: BreakdownRequest) throws -> BreakdownRequest {
    try breakdownRequestValue(JSONValue(encoding: request))
}

func breakdownRequestValue(_ value: JSONValue) throws -> BreakdownRequest {
    let request = try objectValue(value, "request")
    try assertExactFields(request, ["schemaVersion", "source", "context"], "request")
    if request["schemaVersion"] != .number(Double(schemaVersion)) {
        throw SchemaError(path: "request.schemaVersion", message: "must be \(schemaVersion)")
    }
    let source = try phraseSourceValue(request["source"], "request.source")
    try assertMeaningful(source.snapshot.text, "request.source.snapshot.text")
    guard request["context"] != nil else { return BreakdownRequest(source: source) }
    let context = try objectValue(request["context"], "request.context")
    try assertExactFields(context, ["generation", "groupTitle", "speaker"], "request.context")
    var generation: Generation?
    if context["generation"] != nil {
        let value = try objectValue(context["generation"], "request.context.generation")
        try assertExactFields(value, ["seed", "ability", "answers"], "request.context.generation")
        let seed = try requiredString(value["seed"], "request.context.generation.seed", 200)
        let ability = Ability(rawValue: try enumValue(value["ability"], abilityValues, "request.context.generation.ability"))!
        let answers = try objectValue(value["answers"], "request.context.generation.answers")
        if answers.count > 5 {
            throw SchemaError(path: "request.context.generation.answers", message: "must contain at most 5 entries")
        }
        // A Swift dictionary has no insertion order; entries are checked in code-unit order of their labels.
        var validatedAnswers: [String: String] = [:]
        for label in answers.keys.sorted(by: { $0.utf16.lexicographicallyPrecedes($1.utf16) }) {
            _ = try requiredString(.string(label), "request.context.generation.answers key \(jsJSONString(label))", 200)
            validatedAnswers[label] = try requiredString(
                answers[label], "request.context.generation.answers[\(jsJSONString(label))]", 500
            )
        }
        generation = Generation(seed: seed, ability: ability, answers: validatedAnswers)
    }
    let groupTitle = try optionalString(context, "groupTitle", "request.context", 500)
    let speaker = context["speaker"] == nil
        ? nil : Speaker(rawValue: try enumValue(context["speaker"], speakerValues, "request.context.speaker"))!
    return BreakdownRequest(source: source, context: BreakdownContext(generation: generation, groupTitle: groupTitle, speaker: speaker))
}

private func assertSourceMatches(_ actual: PhraseSource, _ expected: PhraseSource, _ prefix: String) throws {
    if !sameSnapshot(actual.snapshot, expected.snapshot) {
        throw SchemaError(path: "\(prefix).snapshot", message: "must exactly match the request source snapshot")
    }
    if !sameRef(actual.ref, expected.ref) {
        throw SchemaError(path: "\(prefix).ref", message: "must exactly match the request source ref")
    }
}

private func assertIgnorableGap(_ units: [UInt16], _ start: Int, _ end: Int, _ prefix: String) throws {
    if !utf16Slice(units, start, end).unicodeScalars.allSatisfy(isPunctuationOrWhiteSpace) {
        throw SchemaError(path: prefix, message: "leaves meaningful source content uncovered")
    }
}

/// `[start, end)` without leading and trailing punctuation and whitespace, in UTF-16 code units.
private func meaningfulBounds(_ units: [UInt16], _ start: Int, _ end: Int) -> (start: Int, end: Int) {
    let scalars = utf16Slice(units, start, end).unicodeScalars
    let leading = scalars.prefix(while: isPunctuationOrWhiteSpace).reduce(0) { $0 + UTF16.width($1) }
    let trailing = scalars.reversed().prefix(while: isPunctuationOrWhiteSpace).reduce(0) { $0 + UTF16.width($1) }
    return (start + leading, end - trailing)
}

private func breakdownGrammarValue(_ value: JSONValue?, _ prefix: String) throws -> BreakdownGrammar {
    let grammar = try objectValue(value, prefix)
    try assertExactFields(grammar, ["name", "note"], prefix)
    let name = try requiredString(grammar["name"], "\(prefix).name", maxGrammarName)
    let note = try requiredString(grammar["note"], "\(prefix).note", maxGrammarNote)
    return BreakdownGrammar(name: name, note: note)
}

private func breakdownExamplesValue(_ value: JSONValue?, _ lang: Lang, _ prefix: String) throws -> [BreakdownExample] {
    guard let entries = arrayValue(value), (1...maxExamplesPerChunk).contains(entries.count) else {
        throw SchemaError(path: prefix, message: "must contain 1 to \(maxExamplesPerChunk) items when present")
    }
    var seenTexts = Set<[UInt16]>()
    return try entries.enumerated().map { index, entry in
        let examplePrefix = "\(prefix)[\(index)]"
        let example = try objectValue(entry, examplePrefix)
        try assertExactFields(example, ["text", "translation", "reading", "romanization"], examplePrefix)
        let form = try formFields(example, examplePrefix, maxExampleText)
        let translation = try requiredString(example["translation"], "\(examplePrefix).translation", maxExampleTranslation)
        let requiresReading = lang == .ja || lang == .zh
        if (example["reading"] != nil) != requiresReading {
            throw SchemaError(path: "\(examplePrefix).reading", message: "is required for ja and zh and not allowed otherwise")
        }
        if requiresReading, let reading = form.reading {
            try assertHanAnnotated(reading, "\(examplePrefix).reading", label: "example")
        }
        if !seenTexts.insert(Array(form.text.utf16)).inserted {
            throw SchemaError(path: "\(examplePrefix).text", message: "duplicates an earlier example")
        }
        return BreakdownExample(text: form.text, translation: translation, reading: form.reading, romanization: form.romanization)
    }
}

public func validateBreakdownResponse(_ v: JSONValue, request: BreakdownRequest) throws -> BreakdownResponse {
    try breakdownResponseValue(v, validateBreakdownRequest(request))
}

func breakdownResponseValue(_ value: JSONValue, _ request: BreakdownRequest) throws -> BreakdownResponse {
    let response = try objectValue(value, "response")
    try assertExactFields(response, ["schemaVersion", "chunks", "flags", "usage"], "response")
    if response["schemaVersion"] != .number(Double(schemaVersion)) {
        throw SchemaError(path: "response.schemaVersion", message: "must be \(schemaVersion)")
    }
    guard let chunkValues = arrayValue(response["chunks"]), (1...maxChunks).contains(chunkValues.count) else {
        throw SchemaError(path: "response.chunks", message: "must contain 1 to \(maxChunks) items")
    }

    let sourceUnits = Array(request.source.snapshot.text.utf16)
    let lang = request.source.snapshot.lang
    var cursor = 0
    var missingSourceCandidates = Set<String>()
    var readingMismatches = Set<String>()
    var chunks: [BreakdownChunk] = []
    chunks.reserveCapacity(chunkValues.count)
    for (chunkIndex, chunkValue) in chunkValues.enumerated() {
        let prefix = "response.chunks[\(chunkIndex)]"
        let chunk = try objectValue(chunkValue, prefix)
        try assertExactFields(
            chunk,
            ["start", "end", "text", "gloss", "role", "explanation", "words", "target", "grammar", "examples"],
            prefix
        )
        let start = try nonnegativeInteger(chunk["start"], "\(prefix).start")
        let end = try nonnegativeInteger(chunk["end"], "\(prefix).end")
        if start < cursor || end <= start || end > sourceUnits.count {
            throw SchemaError(path: prefix, message: "must be an ordered, nonoverlapping, nonempty source span")
        }
        if splitsSurrogatePair(sourceUnits, start) || splitsSurrogatePair(sourceUnits, end) {
            throw SchemaError(path: prefix, message: "must not split a UTF-16 surrogate pair")
        }
        try assertIgnorableGap(sourceUnits, cursor, start, prefix)
        let text = try requiredString(chunk["text"], "\(prefix).text", maxContentString)
        if !text.utf16.elementsEqual(sourceUnits[start..<end]) {
            throw SchemaError(path: "\(prefix).text", message: "must equal request.source.snapshot.text.slice(start, end)")
        }
        try assertMeaningful(text, "\(prefix).text")
        cursor = end
        let gloss = try requiredString(chunk["gloss"], "\(prefix).gloss", maxGloss)
        let role = try requiredString(chunk["role"], "\(prefix).role", maxRole)
        let explanation = try requiredString(chunk["explanation"], "\(prefix).explanation", maxExplanation)

        guard let wordValues = arrayValue(chunk["words"]), wordValues.count <= maxWordsPerChunk else {
            throw SchemaError(path: "\(prefix).words", message: "must be an array with at most \(maxWordsPerChunk) items")
        }
        var words: [Candidate] = []
        words.reserveCapacity(wordValues.count)
        for (wordIndex, wordValue) in wordValues.enumerated() {
            let wordPrefix = "\(prefix).words[\(wordIndex)]"
            let candidate = try candidateValue(wordValue, wordPrefix)
            if candidate.card.type != .word {
                throw SchemaError(path: "\(wordPrefix).card.type", message: "must be \"word\"")
            }
            if candidate.card.lang != request.source.snapshot.lang {
                throw SchemaError(path: "\(wordPrefix).card.lang", message: "must equal request.source.snapshot.lang")
            }
            if candidate.card.translation.utf16.count > maxGloss {
                throw SchemaError(path: "\(wordPrefix).card.translation", message: "must be at most \(maxGloss) UTF-16 code units")
            }
            try assertGeneratedWordReading(candidate.card, "\(wordPrefix).card")
            if !readingSyllableMismatches(lang: lang, reading: candidate.card.reading).isEmpty {
                readingMismatches.insert("\(chunkIndex):word:\(wordIndex)")
            }
            if let sources = candidate.sources {
                for (sourceIndex, source) in sources.enumerated() {
                    let sourcePrefix = "\(wordPrefix).sources[\(sourceIndex)]"
                    try assertSourceMatches(source.phraseSource, request.source, sourcePrefix)
                    if source.span.start < start || source.span.end > end {
                        throw SchemaError(path: "\(sourcePrefix).span", message: "must be within its containing chunk")
                    }
                }
            } else {
                missingSourceCandidates.insert("\(chunkIndex):\(wordIndex)")
            }
            words.append(candidate)
        }

        let target = try objectValue(chunk["target"], "\(prefix).target")
        let kind = try enumValue(target["kind"], ["word", "chunk"], "\(prefix).target.kind")
        let breakdownTarget: BreakdownTarget
        if kind == "word" {
            try assertExactFields(target, ["kind", "index"], "\(prefix).target")
            let index = try nonnegativeInteger(target["index"], "\(prefix).target.index")
            if index >= words.count { throw SchemaError(path: "\(prefix).target.index", message: "must index words") }
            let candidate = words[index]
            guard candidate.card.type == .word, let sources = candidate.sources else {
                throw SchemaError(path: "\(prefix).target.index", message: "must index a word candidate with source evidence")
            }
            let bounds = meaningfulBounds(sourceUnits, start, end)
            if !sources.contains(where: { $0.span.start == bounds.start && $0.span.end == bounds.end }) {
                throw SchemaError(path: "\(prefix).target", message: "word source must cover the chunk except edge punctuation and whitespace")
            }
            let encountered = utf16Slice(sourceUnits, bounds.start, bounds.end)
            if !sameText(normalizeIdentityText(candidate.card.text), normalizeIdentityText(encountered)) {
                throw SchemaError(path: "\(prefix).target", message: "word text must equal the encountered target after edge trimming")
            }
            breakdownTarget = .word(index: index)
        } else {
            try assertExactFields(target, ["kind", "card"], "\(prefix).target")
            let card = try cardValue(target["card"], "\(prefix).target.card")
            guard case let .chunk(source, cardRole, cardExplanation) = card.kind else {
                throw SchemaError(path: "\(prefix).target.card.type", message: "must be \"chunk\"")
            }
            if card.lang != request.source.snapshot.lang {
                throw SchemaError(path: "\(prefix).target.card.lang", message: "must equal request.source.snapshot.lang")
            }
            try assertSourceMatches(source.phraseSource, request.source, "\(prefix).target.card.source")
            if source.span.start != start || source.span.end != end {
                throw SchemaError(path: "\(prefix).target.card.source.span", message: "must equal the chunk span")
            }
            if !sameText(card.translation, gloss) {
                throw SchemaError(path: "\(prefix).target.card.translation", message: "must equal \(prefix).gloss")
            }
            if !sameText(cardRole, role) {
                throw SchemaError(path: "\(prefix).target.card.role", message: "must equal \(prefix).role")
            }
            if !sameText(cardExplanation, explanation) {
                throw SchemaError(path: "\(prefix).target.card.explanation", message: "must equal \(prefix).explanation")
            }
            breakdownTarget = .chunk(card: card)
        }
        let grammar = chunk["grammar"] == nil ? nil : try breakdownGrammarValue(chunk["grammar"], "\(prefix).grammar")
        let examples: [BreakdownExample]?
        if chunk["examples"] != nil {
            let parsedExamples = try breakdownExamplesValue(chunk["examples"], lang, "\(prefix).examples")
            for (exampleIndex, example) in parsedExamples.enumerated() {
                if !readingSyllableMismatches(lang: lang, reading: example.reading).isEmpty {
                    readingMismatches.insert("\(chunkIndex):example:\(exampleIndex)")
                }
            }
            examples = parsedExamples
        } else {
            examples = nil
        }
        chunks.append(BreakdownChunk(
            start: start, end: end, text: text, gloss: gloss, role: role, explanation: explanation,
            words: words, target: breakdownTarget, grammar: grammar, examples: examples
        ))
    }
    try assertIgnorableGap(sourceUnits, cursor, sourceUnits.count, "response.chunks")
    guard let flagValues = arrayValue(response["flags"]) else {
        throw SchemaError(path: "response.flags", message: "must be an array")
    }
    var flags: [BreakdownFlag] = []
    flags.reserveCapacity(flagValues.count)
    for (flagIndex, flagValue) in flagValues.enumerated() {
        let prefix = "response.flags[\(flagIndex)]"
        let flag = try objectValue(flagValue, prefix)
        let code = try enumValue(flag["code"], ["word-source-missing", "reading-mismatch"], "\(prefix).code")
        if code == "reading-mismatch" {
            let field = flag["exampleIndex"] != nil ? "exampleIndex" : "wordIndex"
            try assertExactFields(flag, ["code", "chunkIndex", field], prefix)
            let chunkIndex = try nonnegativeInteger(flag["chunkIndex"], "\(prefix).chunkIndex")
            let itemIndex = try nonnegativeInteger(flag[field], "\(prefix).\(field)")
            let identity = "\(chunkIndex):\(field == "wordIndex" ? "word" : "example"):\(itemIndex)"
            if readingMismatches.remove(identity) == nil {
                throw SchemaError(path: prefix, message: "must reference a Word or example whose reading misses or adds syllables, once")
            }
            if field == "wordIndex" {
                flags.append(.readingMismatchWord(chunkIndex: chunkIndex, wordIndex: itemIndex))
            } else {
                flags.append(.readingMismatchExample(chunkIndex: chunkIndex, exampleIndex: itemIndex))
            }
            continue
        }
        try assertExactFields(flag, ["code", "chunkIndex", "wordIndex", "reason"], prefix)
        let chunkIndex = try nonnegativeInteger(flag["chunkIndex"], "\(prefix).chunkIndex")
        let wordIndex = try nonnegativeInteger(flag["wordIndex"], "\(prefix).wordIndex")
        let reason = BreakdownFlag.Reason(rawValue: try enumValue(flag["reason"], ["omitted", "unresolved"], "\(prefix).reason"))!
        if missingSourceCandidates.remove("\(chunkIndex):\(wordIndex)") == nil {
            throw SchemaError(path: prefix, message: "must reference a Word without source evidence exactly once")
        }
        flags.append(.wordSourceMissing(chunkIndex: chunkIndex, wordIndex: wordIndex, reason: reason))
    }
    if !missingSourceCandidates.isEmpty {
        throw SchemaError(path: "response.flags", message: "must identify every Word without source evidence")
    }
    let usage = try usageValue(response["usage"], "response.usage")
    return BreakdownResponse(chunks: chunks, flags: flags, usage: usage)
}
