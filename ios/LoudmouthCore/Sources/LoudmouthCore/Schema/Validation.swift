import Foundation

// Strict port of the content validators in `api/src/schema/index.ts`. Every check, its order and its error
// path mirror the TypeScript source; all lengths and offsets are UTF-16 code units, and strings compare by
// exact code units (never Swift's canonical-equivalence `==`).

/// A validation failure. `path` is the field path the TypeScript validator reports (for example
/// `response.groups[0].thingsToSay[1].card.text`); `description` is the TypeScript error message.
public struct SchemaError: Error, CustomStringConvertible, Equatable, LocalizedError {
    public let path: String
    public let message: String

    public init(path: String, message: String) {
        self.path = path
        self.message = message
    }

    public var description: String { path.isEmpty ? message : "\(path) \(message)" }
    public var errorDescription: String? { description }
}

// MARK: - Bounds and vocabularies

let maxContentString = 2_000
let maxRole = 200
let maxExplanation = 1_000
let maxGloss = 500
let maxSenseKey = 120
let maxGroupTitle = 120
let maxPhrasebookTitle = 200
let maxChunks = 32
let maxWordsPerChunk = 32
let maxGrammarName = 80
let maxGrammarNote = 1_000
let maxExamplesPerChunk = 4
let maxExampleText = 500
let maxExampleTranslation = 500

let langValues = ["zh", "ja", "es", "es-ES", "es-419", "cs", "uk", "fr"]
let partOfSpeechValues = [
    "noun", "verb", "adjective", "adverb", "pronoun", "determiner", "preposition", "postposition",
    "conjunction", "particle", "interjection", "numeral", "expression", "other",
]
let formalityValues = ["casual", "polite", "formal", "slang", "vulgar"]
let speakerValues = ["you", "partner"]
let abilityValues = ["none", "basics", "conversational"]
let cardTypeValues = ["word", "phrase", "chunk"]

// MARK: - Text helpers

@inline(__always)
func sameText(_ left: String, _ right: String) -> Bool {
    left.utf16.elementsEqual(right.utf16)
}

func sameText(_ left: String?, _ right: String?) -> Bool {
    switch (left, right) {
    case (nil, nil): true
    case let (left?, right?): sameText(left, right)
    default: false
    }
}

/// JavaScript `WhiteSpace` and `LineTerminator` code points, the set `String.prototype.trim` removes.
func isJSWhitespace(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
    default: false
    }
}

/// `String.prototype.trim`.
func jsTrim(_ text: String) -> String {
    let scalars = text.unicodeScalars
    guard let first = scalars.firstIndex(where: { !isJSWhitespace($0) }) else { return "" }
    let last = scalars.lastIndex(where: { !isJSWhitespace($0) })!
    return String(scalars[first...last])
}

/// `text.trim() === ''`.
func isJSBlank(_ text: String) -> Bool {
    text.unicodeScalars.allSatisfy(isJSWhitespace)
}

/// `[\p{P}\p{White_Space}]`.
func isPunctuationOrWhiteSpace(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .connectorPunctuation, .dashPunctuation, .openPunctuation, .closePunctuation,
         .initialPunctuation, .finalPunctuation, .otherPunctuation:
        return true
    default:
        return scalar.properties.isWhitespace
    }
}

/// Decodes `units[start..<end]`; callers guarantee the bounds do not split a surrogate pair.
func utf16Slice(_ units: [UInt16], _ start: Int, _ end: Int) -> String {
    String(decoding: units[start..<end], as: UTF16.self)
}

func splitsSurrogatePair(_ units: [UInt16], _ offset: Int) -> Bool {
    if offset <= 0 || offset >= units.count { return false }
    return UTF16.isLeadSurrogate(units[offset - 1]) && UTF16.isTrailSurrogate(units[offset])
}

private final class ScriptPattern: @unchecked Sendable {
    // NSRegularExpression is immutable and documented as safe to share between threads.
    let expression: NSRegularExpression

    init(_ pattern: String) {
        expression = try! NSRegularExpression(pattern: pattern)
    }

    func matches(_ text: String) -> Bool {
        expression.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil
    }

    func count(_ text: String) -> Int {
        expression.numberOfMatches(in: text, range: NSRange(location: 0, length: text.utf16.count))
    }
}

private let latinScript = ScriptPattern(#"\p{Script=Latin}"#)
private let latinRomanization = ScriptPattern(#"\A[\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Sc}°+=×÷±−<>~^]+\z"#)
private let hanScript = ScriptPattern(#"\p{Script=Han}"#)

/// `/\p{Script=Latin}/u.test(text) && /^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Sc}°+=×÷±−<>~^]+$/u.test(text)`.
func isLatinRomanization(_ text: String) -> Bool {
    latinScript.matches(text) && latinRomanization.matches(text)
}

/// `/\p{Script=Han}/u.test(text)`.
func containsHan(_ text: String) -> Bool {
    hanScript.matches(text)
}

// Toneless pinyin syllables. Interjections written as a lone consonant (n, m, ng, hm, hng) are left out:
// they would let a dropped syllable pass as two ("hen" as "he" + "n").
private let pinyinSyllables: Set<String> = Set((
    "a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu "
    + "ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai "
    + "chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den deng di dia "
    + "dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fo fou fu "
    + "ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he "
    + "hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu "
    + "ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai "
    + "lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lue lun luo lv lve "
    + "ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei "
    + "nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nue nun nuo nv nve o ou pa pai pan pang "
    + "pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu "
    + "quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sen "
    + "seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo "
    + "si song sou su suan sui sun suo ta tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu tuan "
    + "tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan "
    + "xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng "
    + "zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo "
    + "zi zong zou zu zuan zui zun zuo"
).split(separator: " ").map(String.init))
private let maxPinyinSyllable = 6

private func pinyinSyllableCounts(_ annotation: String, erhua: Bool) -> Set<Int>? {
    let stripped = annotation.decomposedStringWithCanonicalMapping.unicodeScalars.filter {
        !(0x0300...0x036F).contains($0.value)
    }
    let lowered = String(stripped).lowercased()
    var parts: [[UInt8]] = []
    var current: [UInt8] = []
    for scalar in lowered.unicodeScalars {
        if (0x61...0x7A).contains(scalar.value) {
            current.append(UInt8(scalar.value))
        } else if !current.isEmpty {
            parts.append(current)
            current = []
        }
    }
    if !current.isEmpty { parts.append(current) }
    if parts.isEmpty { return nil }

    var totals: Set<Int> = [0]
    for part in parts {
        var counts: [Set<Int>] = [[0]]
        counts.reserveCapacity(part.count + 1)
        for end in 1...part.count {
            var here = Set<Int>()
            let minStart = max(0, end - maxPinyinSyllable - 1)
            for start in minStart..<end {
                let first = part[start]
                if start > 0 && (first == 0x61 || first == 0x6F || first == 0x65) { continue }
                let slice = String(decoding: part[start..<end], as: UTF8.self)
                let valid = pinyinSyllables.contains(slice)
                    || (erhua && slice.count > 1 && part[end - 1] == 0x72
                        && pinyinSyllables.contains(String(decoding: part[start..<(end - 1)], as: UTF8.self)))
                if valid {
                    for count in counts[start] { here.insert(count + 1) }
                }
            }
            counts.append(here)
        }
        let partCounts = counts[part.count]
        if partCounts.isEmpty { return nil }
        var next = Set<Int>()
        for total in totals {
            for count in partCounts { next.insert(total + count) }
        }
        totals = next
    }
    return totals
}

/// Indexes of Chinese reading tokens whose pinyin cannot have one syllable per Han character.
/// Mirrors `readingSyllableMismatches` in `api/src/schema/index.ts`.
public func readingSyllableMismatches(lang: Lang, reading: [ReadingToken]?) -> [Int] {
    guard lang == .zh, let reading else { return [] }
    var mismatches: [Int] = []
    for (index, token) in reading.enumerated() {
        guard let annotation = token.annotation else { continue }
        let han = hanScript.count(token.base)
        if han == 0 { continue }
        let erhua = token.base.unicodeScalars.reduce(0) { $0 + ($1.value == 0x513F ? 1 : 0) }
        guard let counts = pinyinSyllableCounts(annotation, erhua: erhua > 0) else { continue }
        if !((han - erhua)...han).contains(where: { counts.contains($0) }) {
            mismatches.append(index)
        }
    }
    return mismatches
}

// MARK: - Primitive validators

typealias JSONObject = [String: JSONValue]

func objectValue(_ value: JSONValue?, _ prefix: String) throws -> JSONObject {
    guard case let .object(object)? = value else { throw SchemaError(path: prefix, message: "must be an object") }
    return object
}

func arrayValue(_ value: JSONValue?) -> [JSONValue]? {
    guard case let .array(array)? = value else { return nil }
    return array
}

/// Rejects keys outside `allowed` by exact code units. A Swift dictionary has no insertion order, so when
/// several keys are unknown the smallest one is reported (TypeScript reports the first inserted).
func assertExactFields(_ value: JSONObject, _ allowed: [String], _ prefix: String) throws {
    var unknown: String?
    for key in value.keys where !allowed.contains(where: { sameText($0, key) }) {
        if let current = unknown, !key.utf16.lexicographicallyPrecedes(current.utf16) { continue }
        unknown = key
    }
    if let key = unknown {
        throw SchemaError(path: "\(prefix).\(key)", message: "is not allowed")
    }
}

func requiredString(_ value: JSONValue?, _ prefix: String, _ maximum: Int) throws -> String {
    guard case let .string(string)? = value, !isJSBlank(string) else {
        throw SchemaError(path: prefix, message: "must be a nonblank string")
    }
    if string.utf16.count > maximum {
        throw SchemaError(path: prefix, message: "must be at most \(maximum) UTF-16 code units")
    }
    return string
}

func nonblankString(_ value: JSONValue?, _ prefix: String) throws -> String {
    guard case let .string(string)? = value, !isJSBlank(string) else {
        throw SchemaError(path: prefix, message: "must be a nonblank string")
    }
    return string
}

func enumValue(_ value: JSONValue?, _ accepted: [String], _ prefix: String) throws -> String {
    guard case let .string(string)? = value, let match = accepted.first(where: { sameText($0, string) }) else {
        throw SchemaError(path: prefix, message: "must be one of \(accepted.map(jsJSONString).joined(separator: ", "))")
    }
    return match
}

func optionalString(_ value: JSONObject, _ field: String, _ prefix: String, _ maximum: Int) throws -> String? {
    guard value[field] != nil else { return nil }
    return try requiredString(value[field], "\(prefix).\(field)", maximum)
}

/// `Number.isSafeInteger(value) && value >= 0`.
func nonnegativeInteger(_ value: JSONValue?, _ prefix: String) throws -> Int {
    guard case let .number(number)? = value, number.isFinite, number.rounded(.towardZero) == number,
          abs(number) <= 9_007_199_254_740_991, number >= 0 else {
        throw SchemaError(path: prefix, message: "must be a nonnegative integer")
    }
    return Int(number)
}

func assertMeaningful(_ value: String, _ prefix: String) throws {
    if value.unicodeScalars.allSatisfy(isPunctuationOrWhiteSpace) {
        throw SchemaError(path: prefix, message: "must contain content other than punctuation or whitespace")
    }
}

// MARK: - Content

public func validateReadingTokens(_ v: JSONValue, text: String, path: String) throws -> [ReadingToken] {
    try readingTokens(v, text, path)
}

func readingTokens(_ value: JSONValue?, _ text: String, _ prefix: String) throws -> [ReadingToken] {
    guard let reading = arrayValue(value), !reading.isEmpty else {
        throw SchemaError(path: prefix, message: "must be a nonempty ReadingToken array")
    }
    var tokens: [ReadingToken] = []
    tokens.reserveCapacity(reading.count)
    var joined: [UInt16] = []
    for (index, token) in reading.enumerated() {
        guard let pair = arrayValue(token), pair.count == 2 else {
            throw SchemaError(path: "\(prefix)[\(index)]", message: "must contain exactly [base, annotation]")
        }
        guard case let .string(base) = pair[0], !base.isEmpty else {
            throw SchemaError(path: "\(prefix)[\(index)][0]", message: "must be a nonempty string")
        }
        let annotation: String?
        switch pair[1] {
        case .null:
            annotation = nil
        case let .string(string) where !isJSBlank(string):
            annotation = string
        default:
            throw SchemaError(path: "\(prefix)[\(index)][1]", message: "must be a nonblank string or null")
        }
        joined.append(contentsOf: base.utf16)
        tokens.append(ReadingToken(base, annotation))
    }
    if !joined.elementsEqual(text.utf16) {
        throw SchemaError(path: prefix, message: "bases must concatenate exactly to the associated text")
    }
    return tokens
}

struct FormFields {
    var text: String
    var reading: [ReadingToken]?
    var romanization: String?
}

func formFields(_ value: JSONObject, _ prefix: String, _ textMaximum: Int = maxContentString) throws -> FormFields {
    let text = try requiredString(value["text"], "\(prefix).text", textMaximum)
    let reading = value["reading"] == nil ? nil : try readingTokens(value["reading"], text, "\(prefix).reading")
    let romanization = try optionalString(value, "romanization", prefix, maxContentString)
    return FormFields(text: text, reading: reading, romanization: romanization)
}

func exampleValue(_ value: JSONValue?, _ prefix: String) throws -> CardExample {
    let example = try objectValue(value, prefix)
    try assertExactFields(example, ["text", "reading", "romanization", "translation"], prefix)
    let form = try formFields(example, prefix)
    let translation = try optionalString(example, "translation", prefix, maxContentString)
    return CardExample(text: form.text, reading: form.reading, romanization: form.romanization, translation: translation)
}

func refValue(_ value: JSONValue?, _ prefix: String) throws -> SourceRef {
    let ref = try objectValue(value, prefix)
    try assertExactFields(ref, ["cardId", "occurrenceId"], prefix)
    if ref["cardId"] == nil && ref["occurrenceId"] == nil {
        throw SchemaError(path: prefix, message: "must contain cardId or occurrenceId")
    }
    let cardId = ref["cardId"] == nil ? nil : try nonblankString(ref["cardId"], "\(prefix).cardId")
    let occurrenceId = ref["occurrenceId"] == nil ? nil : try nonblankString(ref["occurrenceId"], "\(prefix).occurrenceId")
    return SourceRef(cardId: cardId, occurrenceId: occurrenceId)
}

func phraseSourceValue(_ value: JSONValue?, _ prefix: String) throws -> PhraseSource {
    let source = try objectValue(value, prefix)
    try assertExactFields(source, ["snapshot", "ref"], prefix)
    let snapshot = try snapshotValue(source["snapshot"], "\(prefix).snapshot")
    let ref = source["ref"] == nil ? nil : try refValue(source["ref"], "\(prefix).ref")
    return PhraseSource(snapshot: snapshot, ref: ref)
}

public func validateSnapshot(_ v: JSONValue, path: String = "snapshot") throws -> Snapshot {
    try snapshotValue(v, path)
}

func snapshotValue(_ snapshot: JSONValue?, _ prefix: String) throws -> Snapshot {
    let value = try objectValue(snapshot, prefix)
    try assertExactFields(value, ["lang", "text", "reading", "romanization", "translation"], prefix)
    let lang = try enumValue(value["lang"], langValues, "\(prefix).lang")
    let form = try formFields(value, prefix)
    let translation = try requiredString(value["translation"], "\(prefix).translation", maxContentString)
    return Snapshot(
        text: form.text, reading: form.reading, romanization: form.romanization,
        lang: Lang(rawValue: lang)!, translation: translation
    )
}

public func validateEvidence(_ v: JSONValue, path: String = "source") throws -> Evidence {
    try evidenceValue(v, path)
}

func evidenceValue(_ source: JSONValue?, _ prefix: String) throws -> Evidence {
    let value = try objectValue(source, prefix)
    try assertExactFields(value, ["snapshot", "ref", "span"], prefix)
    let snapshot = try snapshotValue(value["snapshot"], "\(prefix).snapshot")
    let ref = value["ref"] == nil ? nil : try refValue(value["ref"], "\(prefix).ref")
    let span = try objectValue(value["span"], "\(prefix).span")
    try assertExactFields(span, ["start", "end"], "\(prefix).span")
    let start = try nonnegativeInteger(span["start"], "\(prefix).span.start")
    let end = try nonnegativeInteger(span["end"], "\(prefix).span.end")
    let units = Array(snapshot.text.utf16)
    if end <= start || end > units.count {
        throw SchemaError(path: "\(prefix).span", message: "must be a nonempty [start, end) range within snapshot.text")
    }
    if splitsSurrogatePair(units, start) || splitsSurrogatePair(units, end) {
        throw SchemaError(path: "\(prefix).span", message: "must not split a UTF-16 surrogate pair")
    }
    try assertMeaningful(utf16Slice(units, start, end), "\(prefix).span")
    return Evidence(snapshot: snapshot, ref: ref, span: Span(start: start, end: end))
}

private let commonCardFields = [
    "type", "lang", "text", "reading", "romanization", "translation", "definition", "formality", "notes", "example",
]

/// `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
func isSenseKey(_ text: String) -> Bool {
    var previousWasHyphen = true
    for unit in text.utf16 {
        switch unit {
        case 0x61...0x7A, 0x30...0x39:
            previousWasHyphen = false
        case 0x2D where !previousWasHyphen:
            previousWasHyphen = true
        default:
            return false
        }
    }
    return !previousWasHyphen
}

public func validateCard(_ v: JSONValue, path: String = "card") throws -> Card {
    try cardValue(v, path)
}

func cardValue(_ card: JSONValue?, _ prefix: String) throws -> Card {
    let value = try objectValue(card, prefix)
    let type = CardType(rawValue: try enumValue(value["type"], cardTypeValues, "\(prefix).type"))!
    let variantFields: [String] = switch type {
    case .word: ["partOfSpeech", "senseKey"]
    case .chunk: ["source", "role", "explanation"]
    case .phrase: []
    }
    try assertExactFields(value, commonCardFields + variantFields, prefix)

    let lang = Lang(rawValue: try enumValue(value["lang"], langValues, "\(prefix).lang"))!
    let form = try formFields(value, prefix)
    let translation = try requiredString(value["translation"], "\(prefix).translation", maxContentString)
    let definition = try optionalString(value, "definition", prefix, maxContentString)
    let notes = try optionalString(value, "notes", prefix, maxContentString)
    let formality = value["formality"] == nil
        ? nil : Formality(rawValue: try enumValue(value["formality"], formalityValues, "\(prefix).formality"))!
    let example = value["example"] == nil ? nil : try exampleValue(value["example"], "\(prefix).example")

    let kind: CardKind
    switch type {
    case .word:
        let partOfSpeech = PartOfSpeech(rawValue: try enumValue(value["partOfSpeech"], partOfSpeechValues, "\(prefix).partOfSpeech"))!
        let senseKey = try requiredString(value["senseKey"], "\(prefix).senseKey", maxSenseKey)
        if !isSenseKey(senseKey) {
            throw SchemaError(path: "\(prefix).senseKey", message: "must be a lowercase kebab-case concept identifier")
        }
        kind = .word(partOfSpeech: partOfSpeech, senseKey: senseKey)
    case .chunk:
        let source = try evidenceValue(value["source"], "\(prefix).source")
        if source.snapshot.lang != lang {
            throw SchemaError(path: "\(prefix).source.snapshot.lang", message: "must equal \(prefix).lang")
        }
        let units = Array(source.snapshot.text.utf16)
        if !form.text.utf16.elementsEqual(units[source.span.start..<source.span.end]) {
            throw SchemaError(path: "\(prefix).text", message: "must equal the exact source span")
        }
        let role = try requiredString(value["role"], "\(prefix).role", maxRole)
        let explanation = try requiredString(value["explanation"], "\(prefix).explanation", maxExplanation)
        kind = .chunk(source: source, role: role, explanation: explanation)
    case .phrase:
        kind = .phrase
    }
    return Card(
        lang: lang, text: form.text, reading: form.reading, romanization: form.romanization,
        translation: translation, definition: definition, formality: formality, notes: notes,
        example: example, kind: kind
    )
}

public func validateCandidate(_ v: JSONValue, path: String = "candidate") throws -> Candidate {
    try candidateValue(v, path)
}

func candidateValue(_ candidate: JSONValue?, _ prefix: String) throws -> Candidate {
    let value = try objectValue(candidate, prefix)
    try assertExactFields(value, ["card", "sources"], prefix)
    let card = try cardValue(value["card"], "\(prefix).card")
    guard value["sources"] != nil else { return Candidate(card: card) }
    if card.type != .word {
        throw SchemaError(path: "\(prefix).sources", message: "is allowed only for word cards")
    }
    guard let sources = arrayValue(value["sources"]), !sources.isEmpty else {
        throw SchemaError(path: "\(prefix).sources", message: "must be a nonempty Evidence array when present")
    }
    var evidence: [Evidence] = []
    evidence.reserveCapacity(sources.count)
    for (index, entry) in sources.enumerated() {
        let source = try evidenceValue(entry, "\(prefix).sources[\(index)]")
        if source.snapshot.lang != card.lang {
            throw SchemaError(path: "\(prefix).sources[\(index)].snapshot.lang", message: "must equal \(prefix).card.lang")
        }
        evidence.append(source)
    }
    return Candidate(card: card, sources: evidence)
}

// MARK: - Shared comparisons and usage

func sameReading(_ left: [ReadingToken]?, _ right: [ReadingToken]?) -> Bool {
    guard let left, let right else { return left == nil && right == nil }
    return left.count == right.count
        && zip(left, right).allSatisfy { sameText($0.base, $1.base) && sameText($0.annotation, $1.annotation) }
}

func sameRef(_ left: SourceRef?, _ right: SourceRef?) -> Bool {
    sameText(left?.cardId, right?.cardId)
        && sameText(left?.occurrenceId, right?.occurrenceId)
        && (left == nil) == (right == nil)
}

func sameSnapshot(_ left: Snapshot, _ right: Snapshot) -> Bool {
    left.lang == right.lang
        && sameText(left.text, right.text)
        && sameText(left.translation, right.translation)
        && sameText(left.romanization, right.romanization)
        && sameReading(left.reading, right.reading)
}

func assertHanAnnotated(_ reading: [ReadingToken], _ prefix: String, label: String) throws {
    if reading.contains(where: { $0.annotation == nil && containsHan($0.base) }) {
        throw SchemaError(path: prefix, message: "must annotate every \(label) Han character")
    }
}

func assertGeneratedWordReading(_ card: Card, _ prefix: String) throws {
    if card.lang == .ja || card.lang == .zh {
        guard let reading = card.reading else {
            throw SchemaError(path: "\(prefix).reading", message: "is required for generated \(card.lang.rawValue) words")
        }
        try assertHanAnnotated(reading, "\(prefix).reading", label: "dictionary-form")
    }
}

/// `costUsd`: a nonnegative finite number or null. Returns nil for null.
func costValue(_ value: JSONValue?, _ prefix: String) throws -> Double? {
    switch value {
    case .null?:
        return nil
    case let .number(number)? where number.isFinite && number >= 0:
        return number
    default:
        throw SchemaError(path: prefix, message: "must be a nonnegative finite number or null")
    }
}

func usageValue(_ value: JSONValue?, _ prefix: String) throws -> Usage {
    let usage = try objectValue(value, prefix)
    try assertExactFields(usage, ["model", "inputTokens", "outputTokens", "totalTokens", "costUsd", "durationMs"], prefix)
    let model = try nonblankString(usage["model"], "\(prefix).model")
    let inputTokens = try nonnegativeInteger(usage["inputTokens"], "\(prefix).inputTokens")
    let outputTokens = try nonnegativeInteger(usage["outputTokens"], "\(prefix).outputTokens")
    let totalTokens = try nonnegativeInteger(usage["totalTokens"], "\(prefix).totalTokens")
    // Safe integers: the sum cannot overflow `Int`, and JavaScript adds them exactly below 2^53.
    if Double(totalTokens) != Double(inputTokens) + Double(outputTokens) {
        throw SchemaError(path: "\(prefix).totalTokens", message: "must equal inputTokens + outputTokens")
    }
    let costUsd = try costValue(usage["costUsd"], "\(prefix).costUsd")
    let durationMs = try nonnegativeInteger(usage["durationMs"], "\(prefix).durationMs")
    return Usage(
        model: model, inputTokens: inputTokens, outputTokens: outputTokens, totalTokens: totalTokens,
        costUsd: costUsd, durationMs: Double(durationMs)
    )
}

// MARK: - Card batch

public func validateCardBatch(_ v: JSONValue) throws -> CardBatch {
    let batch = try objectValue(v, "batch")
    try assertExactFields(batch, ["schemaVersion", "cards"], "batch")
    if batch["schemaVersion"] != .number(Double(schemaVersion)) {
        throw SchemaError(path: "batch.schemaVersion", message: "must be \(schemaVersion)")
    }
    guard let cards = arrayValue(batch["cards"]) else {
        throw SchemaError(path: "batch.cards", message: "must be an array")
    }
    return CardBatch(cards: try cards.enumerated().map { index, card in try candidateValue(card, "batch.cards[\(index)]") })
}
