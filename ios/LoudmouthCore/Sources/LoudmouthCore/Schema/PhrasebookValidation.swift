import Foundation

// Port of the /phrasebook (v4), /context, /phrasebook-image and /phrasebook-title response checks.

/// `^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`, case-insensitive.
func isUUID(_ text: String) -> Bool {
    let units = Array(text.utf16)
    guard units.count == 36 else { return false }
    func hex(_ unit: UInt16) -> Bool {
        (0x30...0x39).contains(unit) || (0x61...0x66).contains(unit) || (0x41...0x46).contains(unit)
    }
    for (index, unit) in units.enumerated() {
        switch index {
        case 8, 13, 18, 23:
            if unit != 0x2D { return false }
        case 14:
            if !(0x31...0x38).contains(unit) { return false }
        case 19:
            if ![0x38, 0x39, 0x61, 0x62, 0x41, 0x42].contains(unit) { return false }
        default:
            if !hex(unit) { return false }
        }
    }
    return true
}

private struct ValidatedGroups {
    var groups: [PhrasebookGroup]
    /// `"groupIndex:wordIndex"` for every word candidate without sources.
    var missingSourceCandidates: Set<String>
}

private func validatePhrasebookGroups(_ groups: [JSONValue], _ prefix: String) throws -> ValidatedGroups {
    var ids = Set<String>()
    func uniqueId(_ value: JSONValue?, _ prefix: String) throws -> String {
        let id = try nonblankString(value, prefix)
        if !isUUID(id) { throw SchemaError(path: prefix, message: "must be a UUID") }
        let key = id.lowercased()
        if ids.contains(key) { throw SchemaError(path: prefix, message: "must be globally unique") }
        ids.insert(key)
        return id
    }
    var responseLang: Lang?
    func checkLanguage(_ card: Card, _ prefix: String) throws {
        if let responseLang, responseLang != card.lang {
            throw SchemaError(path: "\(prefix).lang", message: "must match the other response cards")
        }
        responseLang = card.lang
        if card.lang == .ja, let romanization = card.romanization, !isLatinRomanization(romanization) {
            throw SchemaError(path: "\(prefix).romanization", message: "must be Latin romanization")
        }
    }
    func array(_ value: JSONValue?, _ minimum: Int, _ field: String) throws -> [JSONValue] {
        guard let array = arrayValue(value), array.count >= minimum else {
            throw SchemaError(path: field, message: "must contain at least \(minimum) items")
        }
        return array
    }

    var validated: [PhrasebookGroup] = []
    validated.reserveCapacity(groups.count)
    var missingSourceCandidates = Set<String>()
    for (groupIndex, groupValue) in groups.enumerated() {
        let groupPrefix = "\(prefix)[\(groupIndex)]"
        let group = try objectValue(groupValue, groupPrefix)
        try assertExactFields(group, ["id", "title", "thingsToSay", "likelyExchanges", "words", "exampleConversation"], groupPrefix)
        let groupId = try uniqueId(group["id"], "\(groupPrefix).id")
        let groupTitle = try requiredString(group["title"], "\(groupPrefix).title", maxGroupTitle)
        var phrases: [String: Card] = [:]

        func phrase(_ value: JSONValue, _ field: String, speaker: Bool = false) throws -> PhrasebookPhrase {
            let entry = try objectValue(value, field)
            try assertExactFields(entry, speaker ? ["id", "card", "speaker"] : ["id", "card"], field)
            let id = try uniqueId(entry["id"], "\(field).id")
            let card = try cardValue(entry["card"], "\(field).card")
            if card.type != .phrase { throw SchemaError(path: "\(field).card.type", message: "must be \"phrase\"") }
            try checkLanguage(card, "\(field).card")
            phrases[id] = card
            return PhrasebookPhrase(id: id, card: card)
        }

        let thingsToSay = try array(group["thingsToSay"], 0, "\(groupPrefix).thingsToSay").enumerated().map { index, entry in
            try phrase(entry, "\(groupPrefix).thingsToSay[\(index)]")
        }

        var likelyExchanges: [PhrasebookExchange] = []
        for (index, value) in try array(group["likelyExchanges"], 0, "\(groupPrefix).likelyExchanges").enumerated() {
            let field = "\(groupPrefix).likelyExchanges[\(index)]"
            let exchange = try objectValue(value, field)
            try assertExactFields(exchange, ["id", "title", "lines"], field)
            let id = try uniqueId(exchange["id"], "\(field).id")
            let title = try requiredString(exchange["title"], "\(field).title", maxGroupTitle)
            // Consecutive turns may share a speaker: a speaker can say two things in a row (flagged `speaker-repeated`).
            var lines: [PhrasebookExchangeTurn] = []
            for (lineIndex, lineValue) in try array(exchange["lines"], 2, "\(field).lines").enumerated() {
                let linePrefix = "\(field).lines[\(lineIndex)]"
                let line = try objectValue(lineValue, linePrefix)
                let speaker = Speaker(rawValue: try enumValue(line["speaker"], speakerValues, "\(linePrefix).speaker"))!
                try assertExactFields(line, ["speaker", "responses"], linePrefix)
                let responses = try array(line["responses"], 1, "\(linePrefix).responses").enumerated().map { option, entry in
                    try phrase(entry, "\(linePrefix).responses[\(option)]")
                }
                lines.append(PhrasebookExchangeTurn(speaker: speaker, responses: responses))
            }
            likelyExchanges.append(PhrasebookExchange(id: id, title: title, lines: lines))
        }

        var exampleConversation: [PhrasebookConversationLine] = []
        let conversationField = "\(groupPrefix).exampleConversation"
        for (index, value) in try array(group["exampleConversation"], 0, conversationField).enumerated() {
            let linePrefix = "\(conversationField)[\(index)]"
            let line = try objectValue(value, linePrefix)
            let speaker = Speaker(rawValue: try enumValue(line["speaker"], speakerValues, "\(linePrefix).speaker"))!
            let entry = try phrase(value, linePrefix, speaker: true)
            exampleConversation.append(PhrasebookConversationLine(id: entry.id, card: entry.card, speaker: speaker))
        }
        if exampleConversation.count == 1 {
            throw SchemaError(path: conversationField, message: "must be empty or contain at least 2 lines")
        }

        var candidates: [(value: JSONValue, prefix: String)] = []
        var families: [(id: String, title: String, count: Int)] = []
        for (index, value) in try array(group["words"], 0, "\(groupPrefix).words").enumerated() {
            let field = "\(groupPrefix).words[\(index)]"
            let family = try objectValue(value, field)
            try assertExactFields(family, ["id", "title", "items"], field)
            let id = try uniqueId(family["id"], "\(field).id")
            let title = try requiredString(family["title"], "\(field).title", maxGroupTitle)
            let items = try array(family["items"], 2, "\(field).items")
            for (itemIndex, item) in items.enumerated() {
                candidates.append((item, "\(field).items[\(itemIndex)]"))
            }
            families.append((id, title, items.count))
        }
        var words: [Candidate] = []
        words.reserveCapacity(candidates.count)
        for (wordIndex, entry) in candidates.enumerated() {
            let prefix = entry.prefix
            let candidate = try candidateValue(entry.value, prefix)
            if candidate.card.type != .word { throw SchemaError(path: "\(prefix).card.type", message: "must be \"word\"") }
            try checkLanguage(candidate.card, "\(prefix).card")
            try assertGeneratedWordReading(candidate.card, "\(prefix).card")
            if candidate.card.lang == .ja || candidate.card.lang == .zh,
               candidate.card.reading?.contains(where: { $0.annotation == nil && containsHan($0.base) }) == true {
                throw SchemaError(path: "\(prefix).card.reading", message: "must annotate every dictionary-form Han character")
            }
            if candidate.sources == nil { missingSourceCandidates.insert("\(groupIndex):\(wordIndex)") }
            for (sourceIndex, source) in (candidate.sources ?? []).enumerated() {
                let sourcePrefix = "\(prefix).sources[\(sourceIndex)]"
                guard let occurrenceId = source.ref?.occurrenceId else {
                    throw SchemaError(path: "\(sourcePrefix).ref.occurrenceId", message: "is required")
                }
                if source.ref?.cardId != nil {
                    throw SchemaError(path: "\(sourcePrefix).ref.cardId", message: "is not valid for an unsaved phrase draft")
                }
                // Phrase ids are validated ASCII UUIDs, so the dictionary lookup is an exact code-unit match.
                guard let phrase = phrases[occurrenceId] else {
                    throw SchemaError(path: "\(sourcePrefix).ref.occurrenceId", message: "must reference a phrase in its owning group")
                }
                let expected = Snapshot(
                    text: phrase.text, reading: phrase.reading, romanization: phrase.romanization,
                    lang: phrase.lang, translation: phrase.translation
                )
                if !sameSnapshot(source.snapshot, expected) {
                    throw SchemaError(path: "\(sourcePrefix).snapshot", message: "must exactly match its referenced phrase")
                }
            }
            words.append(candidate)
        }
        var offset = 0
        let wordFamilies = families.map { family in
            defer { offset += family.count }
            return PhrasebookWordFamily(id: family.id, title: family.title, items: Array(words[offset..<offset + family.count]))
        }
        validated.append(PhrasebookGroup(
            id: groupId, title: groupTitle, thingsToSay: thingsToSay, likelyExchanges: likelyExchanges,
            words: wordFamilies, exampleConversation: exampleConversation
        ))
    }
    return ValidatedGroups(groups: validated, missingSourceCandidates: missingSourceCandidates)
}

public func validatePhrasebookGroup(_ v: JSONValue, path: String = "group") throws -> PhrasebookGroup {
    try validatePhrasebookGroups([v], path).groups[0]
}

/// One count above `phrasebookCountLimits`, located like the TypeScript `PhrasebookCountOverrun`.
struct PhrasebookCountOverrun: Hashable {
    var section: PhrasebookCountSection
    var received: Int
    var limit: Int
    var exchangeIndex: Int?
    var lineIndex: Int?
}

/// Every count in one group above `phrasebookCountLimits`, in display order.
func phrasebookCountOverruns(_ group: PhrasebookGroup) -> [PhrasebookCountOverrun] {
    var overruns: [PhrasebookCountOverrun] = []
    func check(_ section: PhrasebookCountSection, _ received: Int, exchangeIndex: Int? = nil, lineIndex: Int? = nil) {
        let limit = phrasebookCountLimits[section]!
        if received > limit {
            overruns.append(PhrasebookCountOverrun(section: section, received: received, limit: limit, exchangeIndex: exchangeIndex, lineIndex: lineIndex))
        }
    }
    check(.thingsToSay, group.thingsToSay.count)
    check(.likelyExchanges, group.likelyExchanges.count)
    for (exchangeIndex, exchange) in group.likelyExchanges.enumerated() {
        check(.exchangeTurns, exchange.lines.count, exchangeIndex: exchangeIndex)
        for (lineIndex, line) in exchange.lines.enumerated() {
            check(.responses, line.responses.count, exchangeIndex: exchangeIndex, lineIndex: lineIndex)
        }
    }
    check(.exampleConversation, group.exampleConversation.count)
    check(.words, group.words.reduce(0) { $0 + $1.items.count })
    return overruns
}

private struct OverrunKey: Hashable {
    var groupIndex: Int
    var section: PhrasebookCountSection
    var exchangeIndex: Int?
    var lineIndex: Int?
}

private enum FlagIdentity: Hashable {
    case vocabSourceMissing(groupIndex: Int, wordIndex: Int)
    case countOverrun(OverrunKey)
    case speakerRepeated(groupIndex: Int, section: String, exchangeIndex: Int?, lineIndex: Int)
    case sectionMissing(groupIndex: Int, section: PhrasebookSection)
}

private let countSectionValues = ["thingsToSay", "likelyExchanges", "exchangeTurns", "responses", "exampleConversation", "words"]
private let phrasebookSectionValues = ["thingsToSay", "likelyExchanges", "words", "exampleConversation"]

private func sectionCount(_ group: PhrasebookGroup, _ section: PhrasebookSection) -> Int {
    switch section {
    case .thingsToSay: group.thingsToSay.count
    case .likelyExchanges: group.likelyExchanges.count
    case .words: group.words.count
    case .exampleConversation: group.exampleConversation.count
    }
}

public func validatePhrasebookResponse(_ v: JSONValue) throws -> PhrasebookResponse {
    let response = try objectValue(v, "response")
    try assertExactFields(response, ["schemaVersion", "title", "groups", "flags", "usage"], "response")
    if response["schemaVersion"] != .number(Double(phrasebookSchemaVersion)) {
        throw SchemaError(path: "response.schemaVersion", message: "must be \(phrasebookSchemaVersion)")
    }
    let title = try requiredString(response["title"], "response.title", maxPhrasebookTitle)
    guard let groupValues = arrayValue(response["groups"]), (1...phrasebookMaxTopics).contains(groupValues.count) else {
        throw SchemaError(path: "response.groups", message: "must contain 1 to \(phrasebookMaxTopics) groups")
    }
    let validated = try validatePhrasebookGroups(groupValues, "response.groups")
    guard let flagValues = arrayValue(response["flags"]) else {
        throw SchemaError(path: "response.flags", message: "must be an array")
    }
    let groups = validated.groups
    var overruns: [OverrunKey: PhrasebookCountOverrun] = [:]
    for (groupIndex, group) in groups.enumerated() {
        for overrun in phrasebookCountOverruns(group) {
            let key = OverrunKey(groupIndex: groupIndex, section: overrun.section, exchangeIndex: overrun.exchangeIndex, lineIndex: overrun.lineIndex)
            overruns[key] = overrun
        }
    }
    var seenFlags = Set<FlagIdentity>()
    var flags: [PhrasebookFlag] = []
    flags.reserveCapacity(flagValues.count)
    for (index, value) in flagValues.enumerated() {
        let prefix = "response.flags[\(index)]"
        let flag = try objectValue(value, prefix)
        let code = PhrasebookFlag.Code(rawValue: try enumValue(flag["code"], [
            "vocab-source-missing", "count-overrun", "content-dropped", "word-family-merged", "speaker-repeated", "section-missing",
        ], "\(prefix).code"))!
        let groupIndex = try nonnegativeInteger(flag["groupIndex"], "\(prefix).groupIndex")
        guard groupIndex < groups.count else {
            throw SchemaError(path: "\(prefix).groupIndex", message: "must reference a group")
        }
        let group = groups[groupIndex]
        // Flags with an identity may appear once; drops and merges can repeat.
        var identity: FlagIdentity?
        let validatedFlag: PhrasebookFlag
        switch code {
        case .vocabSourceMissing:
            try assertExactFields(flag, ["code", "groupIndex", "wordIndex", "reason"], prefix)
            let wordIndex = try nonnegativeInteger(flag["wordIndex"], "\(prefix).wordIndex")
            let reason = try enumValue(flag["reason"], ["unresolved"], "\(prefix).reason")
            identity = .vocabSourceMissing(groupIndex: groupIndex, wordIndex: wordIndex)
            if !validated.missingSourceCandidates.contains("\(groupIndex):\(wordIndex)") {
                throw SchemaError(path: prefix, message: "must reference vocabulary without source evidence")
            }
            validatedFlag = PhrasebookFlag(code: code, groupIndex: groupIndex, reason: reason, wordIndex: wordIndex)
        case .countOverrun:
            let section = PhrasebookCountSection(rawValue: try enumValue(flag["section"], countSectionValues, "\(prefix).section"))!
            let location: [String] = switch section {
            case .responses: ["exchangeIndex", "lineIndex"]
            case .exchangeTurns: ["exchangeIndex"]
            default: []
            }
            try assertExactFields(flag, ["code", "groupIndex", "section", "received", "limit"] + location, prefix)
            var indices: [String: Int] = [:]
            for field in location { indices[field] = try nonnegativeInteger(flag[field], "\(prefix).\(field)") }
            let received = try nonnegativeInteger(flag["received"], "\(prefix).received")
            let limit = try nonnegativeInteger(flag["limit"], "\(prefix).limit")
            let key = OverrunKey(groupIndex: groupIndex, section: section, exchangeIndex: indices["exchangeIndex"], lineIndex: indices["lineIndex"])
            identity = .countOverrun(key)
            guard let expected = overruns[key], expected.received == received, expected.limit == limit else {
                throw SchemaError(path: prefix, message: "must report a count above its limit")
            }
            validatedFlag = PhrasebookFlag(
                code: code, groupIndex: groupIndex, section: section.rawValue, exchangeIndex: key.exchangeIndex,
                lineIndex: key.lineIndex, received: received, limit: limit
            )
        case .contentDropped:
            try assertExactFields(flag, ["code", "groupIndex", "section", "reason"], prefix)
            let section = try enumValue(flag["section"], phrasebookSectionValues, "\(prefix).section")
            let reason = try enumValue(flag["reason"], ["invalid-entry", "too-few-turns", "single-word-family"], "\(prefix).reason")
            validatedFlag = PhrasebookFlag(code: code, groupIndex: groupIndex, section: section, reason: reason)
        case .wordFamilyMerged:
            try assertExactFields(flag, ["code", "groupIndex", "section", "familyIndex"], prefix)
            let section = try enumValue(flag["section"], ["words"], "\(prefix).section")
            let familyIndex = try nonnegativeInteger(flag["familyIndex"], "\(prefix).familyIndex")
            if familyIndex >= group.words.count {
                throw SchemaError(path: "\(prefix).familyIndex", message: "must reference a word family")
            }
            validatedFlag = PhrasebookFlag(code: code, groupIndex: groupIndex, section: section, familyIndex: familyIndex)
        case .speakerRepeated:
            let section = try enumValue(flag["section"], ["likelyExchanges", "exampleConversation"], "\(prefix).section")
            let exchange = section == "likelyExchanges"
            try assertExactFields(flag, ["code", "groupIndex", "section"] + (exchange ? ["exchangeIndex"] : []) + ["lineIndex"], prefix)
            var exchangeIndex: Int?
            let speakers: [Speaker]?
            if exchange {
                let index = try nonnegativeInteger(flag["exchangeIndex"], "\(prefix).exchangeIndex")
                exchangeIndex = index
                speakers = index < group.likelyExchanges.count ? group.likelyExchanges[index].lines.map(\.speaker) : nil
            } else {
                speakers = group.exampleConversation.map(\.speaker)
            }
            let lineIndex = try nonnegativeInteger(flag["lineIndex"], "\(prefix).lineIndex")
            guard let speakers, lineIndex >= 1, lineIndex < speakers.count, speakers[lineIndex] == speakers[lineIndex - 1] else {
                throw SchemaError(path: prefix, message: "must reference a turn that repeats the previous speaker")
            }
            identity = .speakerRepeated(groupIndex: groupIndex, section: section, exchangeIndex: exchangeIndex, lineIndex: lineIndex)
            validatedFlag = PhrasebookFlag(code: code, groupIndex: groupIndex, section: section, exchangeIndex: exchangeIndex, lineIndex: lineIndex)
        case .sectionMissing:
            try assertExactFields(flag, ["code", "groupIndex", "section"], prefix)
            let section = PhrasebookSection(rawValue: try enumValue(flag["section"], phrasebookSectionValues, "\(prefix).section"))!
            if sectionCount(group, section) != 0 {
                throw SchemaError(path: prefix, message: "must reference an empty section")
            }
            identity = .sectionMissing(groupIndex: groupIndex, section: section)
            validatedFlag = PhrasebookFlag(code: code, groupIndex: groupIndex, section: section.rawValue)
        }
        if let identity {
            if seenFlags.contains(identity) { throw SchemaError(path: prefix, message: "duplicates an earlier flag") }
            seenFlags.insert(identity)
        }
        flags.append(validatedFlag)
    }
    for (groupIndex, group) in groups.enumerated() {
        for section in [PhrasebookSection.thingsToSay, .likelyExchanges, .exampleConversation] {
            if sectionCount(group, section) == 0 && !seenFlags.contains(.sectionMissing(groupIndex: groupIndex, section: section)) {
                throw SchemaError(path: "response.groups[\(groupIndex)].\(section.rawValue)", message: "is empty without a section-missing flag")
            }
        }
    }
    let usage = try usageValue(response["usage"], "response.usage")
    return PhrasebookResponse(title: title, groups: groups, flags: flags, usage: usage)
}

// MARK: - /context

public func validateContextResult(_ v: JSONValue) throws -> ContextResponse {
    let response = try objectValue(v, "response")
    try assertExactFields(response, ["questions", "checklist", "imagePrompt", "usage"], "response")
    guard let questionValues = arrayValue(response["questions"]), (1...5).contains(questionValues.count) else {
        throw SchemaError(path: "response.questions", message: "must contain 1 to 5 questions")
    }
    let questions = try questionValues.enumerated().map { index, entry in
        let prefix = "response.questions[\(index)]"
        let question = try objectValue(entry, prefix)
        try assertExactFields(question, ["label", "options"], prefix)
        let label = try requiredString(question["label"], "\(prefix).label", maxContentString)
        guard let options = arrayValue(question["options"]), (2...5).contains(options.count) else {
            throw SchemaError(path: "\(prefix).options", message: "must contain 2 to 5 options")
        }
        return ContextQuestion(label: label, options: try options.enumerated().map { optionIndex, option in
            try requiredString(option, "\(prefix).options[\(optionIndex)]", maxContentString)
        })
    }
    guard let checklistValues = arrayValue(response["checklist"]), (1...phrasebookMaxTopics).contains(checklistValues.count) else {
        throw SchemaError(path: "response.checklist", message: "must contain 1 to \(phrasebookMaxTopics) topics")
    }
    let checklist = try checklistValues.enumerated().map { index, entry in
        let prefix = "response.checklist[\(index)]"
        let item = try objectValue(entry, prefix)
        try assertExactFields(item, ["label", "checked"], prefix)
        let label = try requiredString(item["label"], "\(prefix).label", maxGroupTitle)
        guard case let .bool(checked)? = item["checked"] else {
            throw SchemaError(path: "\(prefix).checked", message: "must be a boolean")
        }
        return ChecklistItem(label: label, checked: checked)
    }
    let prompt = try requiredString(response["imagePrompt"], "response.imagePrompt", 2000)
    if !sameText(prompt, jsTrim(prompt)) {
        throw SchemaError(path: "response.imagePrompt", message: "must be trimmed")
    }
    let usage = try usageValue(response["usage"], "response.usage")
    return ContextResponse(questions: questions, checklist: checklist, imagePrompt: prompt, usage: usage)
}

// MARK: - /phrasebook-image

private let pngDataURLHeader = "data:image/png;base64,"

/// `^[A-Za-z0-9+/]+={0,2}$`.
private func isBase64(_ units: ArraySlice<UInt16>) -> Bool {
    var body = units[...]
    var padding = 0
    while padding < 2, body.last == 0x3D {
        body = body.dropLast()
        padding += 1
    }
    return !body.isEmpty && body.allSatisfy { unit in
        (0x41...0x5A).contains(unit) || (0x61...0x7A).contains(unit) || (0x30...0x39).contains(unit) || unit == 0x2B || unit == 0x2F
    }
}

public func validatePhrasebookImage(_ v: JSONValue, path: String = "image") throws -> PhrasebookImage {
    try phrasebookImageValue(v, path)
}

func phrasebookImageValue(_ value: JSONValue?, _ prefix: String) throws -> PhrasebookImage {
    let image = try objectValue(value, prefix)
    try assertExactFields(image, ["dataUrl", "mediaType", "width", "height"], prefix)
    guard case let .string(mediaType)? = image["mediaType"], sameText(mediaType, "image/png") else {
        throw SchemaError(path: "\(prefix).mediaType", message: "must be \"image/png\"")
    }
    let headerLength = pngDataURLHeader.utf16.count
    let dataUrl = try requiredString(image["dataUrl"], "\(prefix).dataUrl", headerLength + 8 * 1024 * 1024)
    let units = Array(dataUrl.utf16)
    if !units.starts(with: pngDataURLHeader.utf16) {
        throw SchemaError(path: "\(prefix).dataUrl", message: "must be a PNG data URI")
    }
    let encoded = units[headerLength...]
    if !encoded.starts(with: "iVBORw0KGgo".utf16) || encoded.count % 4 != 0 || !isBase64(encoded) {
        throw SchemaError(path: "\(prefix).dataUrl", message: "must contain PNG-signature base64 bytes")
    }
    let padding = encoded.reversed().prefix(2).prefix(while: { $0 == 0x3D }).count
    let bytes = encoded.count / 4 * 3 - padding
    if bytes < 33 || bytes > 6 * 1024 * 1024 {
        throw SchemaError(path: "\(prefix).dataUrl", message: "exceeds PNG byte bounds")
    }
    let width = try nonnegativeInteger(image["width"], "\(prefix).width")
    let height = try nonnegativeInteger(image["height"], "\(prefix).height")
    if width == 0 || height == 0 || Double(width) * Double(height) > 4_000_000
        || abs(Double(width) / Double(height) - 16.0 / 9.0) > 0.03 {
        throw SchemaError(path: prefix, message: "must have bounded 16:9 dimensions")
    }
    return PhrasebookImage(dataUrl: dataUrl, mediaType: "image/png", width: width, height: height)
}

/// Validates the whole `/phrasebook-image` response and returns its image.
public func validatePhrasebookImageResponse(_ v: JSONValue) throws -> PhrasebookImage {
    let response = try objectValue(v, "response")
    try assertExactFields(response, ["image", "usage"], "response")
    let image = try phrasebookImageValue(response["image"], "response.image")
    let usage = try objectValue(response["usage"], "response.usage")
    try assertExactFields(usage, ["model", "costUsd", "durationMs", "stages"], "response.usage")
    _ = try requiredString(usage["model"], "response.usage.model", maxContentString)
    let costUsd = try costValue(usage["costUsd"], "response.usage.costUsd")
    _ = try nonnegativeInteger(usage["durationMs"], "response.usage.durationMs")
    guard let stages = arrayValue(usage["stages"]), stages.count == 1 else {
        throw SchemaError(path: "response.usage.stages", message: "must contain one image generation stage")
    }
    var total: Double? = 0
    for (index, entry) in stages.enumerated() {
        let prefix = "response.usage.stages[\(index)]"
        let stage = try objectValue(entry, prefix)
        try assertExactFields(stage, ["provider", "model", "costUsd", "durationMs"], prefix)
        _ = try requiredString(stage["provider"], "\(prefix).provider", maxContentString)
        _ = try requiredString(stage["model"], "\(prefix).model", maxContentString)
        _ = try nonnegativeInteger(stage["durationMs"], "\(prefix).durationMs")
        let stageCost = try costValue(stage["costUsd"], "\(prefix).costUsd")
        if let current = total, let stageCost { total = current + stageCost } else { total = nil }
    }
    if costUsd != total {
        throw SchemaError(path: "response.usage.costUsd", message: "must sum known stage costs, or be null if any is unknown")
    }
    return image
}

// MARK: - /phrasebook-title

/// Mirrors `getPhrasebookTitle` in `web/app/src/js/phrasebook-api.ts`: any object whose `title` is a
/// nonblank string. The title is returned exactly as received.
public func validatePhrasebookTitleResponse(_ v: JSONValue) throws -> String {
    guard case let .object(response) = v, case let .string(title)? = response["title"], !isJSBlank(title) else {
        throw SchemaError(path: "", message: "Invalid phrasebook title response")
    }
    return title
}
