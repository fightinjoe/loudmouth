import Foundation

// Swift mirror of the content types in `api/src/schema/index.ts` (`@catchphrase/card-schema`).
// Codable conformances encode the exact wire shape and are used for requests and local storage.
// External JSON is accepted only through the strict validators in `Validation.swift`.

public let schemaVersion = 2
public let phrasebookSchemaVersion = 4

public enum Lang: String, Codable, CaseIterable, Hashable, Sendable {
    case zh, ja, es, cs, uk
}

/// `[base, annotation | null]`.
public struct ReadingToken: Hashable, Sendable, Codable {
    public var base: String
    public var annotation: String?

    public init(_ base: String, _ annotation: String?) {
        self.base = base
        self.annotation = annotation
    }

    public init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        base = try container.decode(String.self)
        annotation = try container.decodeNil() ? nil : try container.decode(String.self)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.unkeyedContainer()
        try container.encode(base)
        if let annotation { try container.encode(annotation) } else { try container.encodeNil() }
    }
}

public enum PartOfSpeech: String, Codable, CaseIterable, Hashable, Sendable {
    case noun, verb, adjective, adverb, pronoun, determiner, preposition, postposition
    case conjunction, particle, interjection, numeral, expression, other
}

public enum Formality: String, Codable, CaseIterable, Hashable, Sendable {
    case casual, polite, formal, slang, vulgar
}

public enum Speaker: String, Codable, CaseIterable, Hashable, Sendable {
    case you, partner
}

public enum Ability: String, Codable, CaseIterable, Hashable, Sendable {
    case none, basics, conversational
}

public struct Snapshot: Hashable, Sendable, Codable {
    public var text: String
    public var reading: [ReadingToken]?
    public var romanization: String?
    public var lang: Lang
    public var translation: String

    public init(text: String, reading: [ReadingToken]? = nil, romanization: String? = nil, lang: Lang, translation: String) {
        self.text = text
        self.reading = reading
        self.romanization = romanization
        self.lang = lang
        self.translation = translation
    }
}

public struct SourceRef: Hashable, Sendable, Codable {
    public var cardId: String?
    public var occurrenceId: String?

    public init(cardId: String? = nil, occurrenceId: String? = nil) {
        self.cardId = cardId
        self.occurrenceId = occurrenceId
    }
}

public struct PhraseSource: Hashable, Sendable, Codable {
    public var snapshot: Snapshot
    public var ref: SourceRef?

    public init(snapshot: Snapshot, ref: SourceRef? = nil) {
        self.snapshot = snapshot
        self.ref = ref
    }
}

/// Integer UTF-16 `[start, end)` bounds within `snapshot.text`.
public struct Span: Hashable, Sendable, Codable {
    public var start: Int
    public var end: Int

    public init(start: Int, end: Int) {
        self.start = start
        self.end = end
    }
}

public struct Evidence: Hashable, Sendable, Codable {
    public var snapshot: Snapshot
    public var ref: SourceRef?
    public var span: Span

    public init(snapshot: Snapshot, ref: SourceRef? = nil, span: Span) {
        self.snapshot = snapshot
        self.ref = ref
        self.span = span
    }

    public var phraseSource: PhraseSource { PhraseSource(snapshot: snapshot, ref: ref) }
}

public struct CardExample: Hashable, Sendable, Codable {
    public var text: String
    public var reading: [ReadingToken]?
    public var romanization: String?
    public var translation: String?

    public init(text: String, reading: [ReadingToken]? = nil, romanization: String? = nil, translation: String? = nil) {
        self.text = text
        self.reading = reading
        self.romanization = romanization
        self.translation = translation
    }
}

public enum CardType: String, Codable, CaseIterable, Hashable, Sendable {
    case word, phrase, chunk
}

/// The type-specific fields of a `Card`.
public enum CardKind: Hashable, Sendable {
    case word(partOfSpeech: PartOfSpeech, senseKey: String)
    case phrase
    case chunk(source: Evidence, role: String, explanation: String)

    public var type: CardType {
        switch self {
        case .word: .word
        case .phrase: .phrase
        case .chunk: .chunk
        }
    }
}

/// `Word | Phrase | Chunk`, encoded as one flat object discriminated by `type`.
public struct Card: Hashable, Sendable, Codable {
    public var lang: Lang
    public var text: String
    public var reading: [ReadingToken]?
    public var romanization: String?
    public var translation: String
    public var definition: String?
    public var formality: Formality?
    public var notes: String?
    public var example: CardExample?
    public var kind: CardKind

    public init(
        lang: Lang, text: String, reading: [ReadingToken]? = nil, romanization: String? = nil,
        translation: String, definition: String? = nil, formality: Formality? = nil,
        notes: String? = nil, example: CardExample? = nil, kind: CardKind
    ) {
        self.lang = lang
        self.text = text
        self.reading = reading
        self.romanization = romanization
        self.translation = translation
        self.definition = definition
        self.formality = formality
        self.notes = notes
        self.example = example
        self.kind = kind
    }

    public var type: CardType { kind.type }

    private enum CodingKeys: String, CodingKey {
        case type, lang, text, reading, romanization, translation, definition, formality, notes, example
        case partOfSpeech, senseKey, source, role, explanation
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lang = try c.decode(Lang.self, forKey: .lang)
        text = try c.decode(String.self, forKey: .text)
        reading = try c.decodeIfPresent([ReadingToken].self, forKey: .reading)
        romanization = try c.decodeIfPresent(String.self, forKey: .romanization)
        translation = try c.decode(String.self, forKey: .translation)
        definition = try c.decodeIfPresent(String.self, forKey: .definition)
        formality = try c.decodeIfPresent(Formality.self, forKey: .formality)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        example = try c.decodeIfPresent(CardExample.self, forKey: .example)
        switch try c.decode(CardType.self, forKey: .type) {
        case .word:
            kind = .word(
                partOfSpeech: try c.decode(PartOfSpeech.self, forKey: .partOfSpeech),
                senseKey: try c.decode(String.self, forKey: .senseKey)
            )
        case .phrase:
            kind = .phrase
        case .chunk:
            kind = .chunk(
                source: try c.decode(Evidence.self, forKey: .source),
                role: try c.decode(String.self, forKey: .role),
                explanation: try c.decode(String.self, forKey: .explanation)
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind.type, forKey: .type)
        try c.encode(lang, forKey: .lang)
        try c.encode(text, forKey: .text)
        try c.encodeIfPresent(reading, forKey: .reading)
        try c.encodeIfPresent(romanization, forKey: .romanization)
        try c.encode(translation, forKey: .translation)
        try c.encodeIfPresent(definition, forKey: .definition)
        try c.encodeIfPresent(formality, forKey: .formality)
        try c.encodeIfPresent(notes, forKey: .notes)
        try c.encodeIfPresent(example, forKey: .example)
        switch kind {
        case let .word(partOfSpeech, senseKey):
            try c.encode(partOfSpeech, forKey: .partOfSpeech)
            try c.encode(senseKey, forKey: .senseKey)
        case .phrase:
            break
        case let .chunk(source, role, explanation):
            try c.encode(source, forKey: .source)
            try c.encode(role, forKey: .role)
            try c.encode(explanation, forKey: .explanation)
        }
    }
}

public struct Candidate: Hashable, Sendable, Codable {
    public var card: Card
    public var sources: [Evidence]?

    public init(card: Card, sources: [Evidence]? = nil) {
        self.card = card
        self.sources = sources
    }
}

public struct Usage: Hashable, Sendable, Codable {
    public var model: String
    public var inputTokens: Int
    public var outputTokens: Int
    public var totalTokens: Int
    public var costUsd: Double?
    public var durationMs: Double
}

// MARK: - /phrasebook (v4)

public struct PhrasebookPhrase: Hashable, Sendable, Codable {
    public var id: String
    /// Always a Phrase.
    public var card: Card

    public init(id: String, card: Card) {
        self.id = id
        self.card = card
    }
}

public struct PhrasebookConversationLine: Hashable, Sendable, Codable {
    public var id: String
    /// Always a Phrase.
    public var card: Card
    public var speaker: Speaker

    public init(id: String, card: Card, speaker: Speaker) {
        self.id = id
        self.card = card
        self.speaker = speaker
    }
}

public struct PhrasebookExchangeTurn: Hashable, Sendable, Codable {
    public var speaker: Speaker
    public var responses: [PhrasebookPhrase]

    public init(speaker: Speaker, responses: [PhrasebookPhrase]) {
        self.speaker = speaker
        self.responses = responses
    }
}

public struct PhrasebookExchange: Hashable, Sendable, Codable {
    public var id: String
    public var title: String
    public var lines: [PhrasebookExchangeTurn]

    public init(id: String, title: String, lines: [PhrasebookExchangeTurn]) {
        self.id = id
        self.title = title
        self.lines = lines
    }
}

public struct PhrasebookWordFamily: Hashable, Sendable, Codable {
    public var id: String
    public var title: String
    /// Word candidates only.
    public var items: [Candidate]

    public init(id: String, title: String, items: [Candidate]) {
        self.id = id
        self.title = title
        self.items = items
    }
}

public struct PhrasebookGroup: Hashable, Sendable, Codable {
    public var id: String
    public var title: String
    public var thingsToSay: [PhrasebookPhrase]
    public var likelyExchanges: [PhrasebookExchange]
    public var words: [PhrasebookWordFamily]
    public var exampleConversation: [PhrasebookConversationLine]

    public init(
        id: String, title: String, thingsToSay: [PhrasebookPhrase], likelyExchanges: [PhrasebookExchange],
        words: [PhrasebookWordFamily], exampleConversation: [PhrasebookConversationLine]
    ) {
        self.id = id
        self.title = title
        self.thingsToSay = thingsToSay
        self.likelyExchanges = likelyExchanges
        self.words = words
        self.exampleConversation = exampleConversation
    }
}

public enum PhrasebookCountSection: String, Codable, CaseIterable, Hashable, Sendable {
    case thingsToSay, likelyExchanges, exchangeTurns, responses, exampleConversation, words
}

/// Counts above these limits are kept and reported with a `count-overrun` flag; they are never rejected.
public let phrasebookCountLimits: [PhrasebookCountSection: Int] = [
    .thingsToSay: 8, .likelyExchanges: 4, .exchangeTurns: 6, .responses: 3, .exampleConversation: 12, .words: 18,
]

/// Most topics in one phrasebook: the `/context` checklist, the `/phrasebook` request and its response groups.
public let phrasebookMaxTopics = 6

public enum PhrasebookSection: String, Codable, CaseIterable, Hashable, Sendable {
    case thingsToSay, likelyExchanges, words, exampleConversation
}

/// Mirrors the `PhrasebookFlag` union. Field presence per code is enforced by the validator.
public struct PhrasebookFlag: Hashable, Sendable {
    public enum Code: String, Hashable, Sendable {
        case vocabSourceMissing = "vocab-source-missing"
        case countOverrun = "count-overrun"
        case contentDropped = "content-dropped"
        case wordFamilyMerged = "word-family-merged"
        case speakerRepeated = "speaker-repeated"
        case sectionMissing = "section-missing"
    }

    public var code: Code
    public var groupIndex: Int
    public var section: String?
    public var reason: String?
    public var wordIndex: Int?
    public var familyIndex: Int?
    public var exchangeIndex: Int?
    public var lineIndex: Int?
    public var received: Int?
    public var limit: Int?

    public init(
        code: Code, groupIndex: Int, section: String? = nil, reason: String? = nil, wordIndex: Int? = nil,
        familyIndex: Int? = nil, exchangeIndex: Int? = nil, lineIndex: Int? = nil, received: Int? = nil, limit: Int? = nil
    ) {
        self.code = code
        self.groupIndex = groupIndex
        self.section = section
        self.reason = reason
        self.wordIndex = wordIndex
        self.familyIndex = familyIndex
        self.exchangeIndex = exchangeIndex
        self.lineIndex = lineIndex
        self.received = received
        self.limit = limit
    }
}

public struct PhrasebookResponse: Hashable, Sendable {
    public var title: String
    public var groups: [PhrasebookGroup]
    public var flags: [PhrasebookFlag]
    public var usage: Usage
}

// MARK: - /context, /phrasebook-title, /phrasebook-image

public struct ContextQuestion: Hashable, Sendable {
    public var label: String
    public var options: [String]
}

public struct ChecklistItem: Hashable, Sendable {
    public var label: String
    public var checked: Bool
}

public struct ContextResponse: Hashable, Sendable {
    public var questions: [ContextQuestion]
    public var checklist: [ChecklistItem]
    public var artwork: ContextArtwork
    public var usage: Usage
}

public enum ArtworkColor: String, Codable, CaseIterable, Hashable, Sendable {
    case red, orange, yellow, green, blue, purple
}

public enum StampSize: String, Codable, CaseIterable, Hashable, Sendable {
    case large, medium, small
}

/// Stamps per sheet, drawn in two rows of four; the first is the emblem.
public let stampCount = 8
public let maxStampAccents = 2
public let maxStampSubject = 120
public let maxStampAccent = 60

public struct StampSubject: Hashable, Sendable, Codable {
    public var subject: String
    public var size: StampSize
    /// Omitted from the wire shape when nil.
    public var accent: String?

    public init(subject: String, size: StampSize, accent: String? = nil) {
        self.subject = subject
        self.size = size
        self.accent = accent
    }
}

/// Seed-based artwork plan from `/context`: the base colour and the stamps to draw.
public struct ContextArtwork: Hashable, Sendable, Codable {
    public var color: ArtworkColor
    public var stamps: [StampSubject]

    public init(color: ArtworkColor, stamps: [StampSubject]) {
        self.color = color
        self.stamps = stamps
    }
}

public struct PhrasebookImageRequest: Hashable, Sendable, Codable {
    public var stamps: [StampSubject]

    public init(stamps: [StampSubject]) {
        self.stamps = stamps
    }
}

/// OKLCH: lightness 0–1, chroma, hue in degrees.
public struct OklchColor: Hashable, Sendable {
    public var l: Double
    public var c: Double
    public var h: Double

    public init(l: Double, c: Double, h: Double) {
        self.l = l
        self.c = c
        self.h = h
    }
}

public struct ArtworkPaletteEntry: Hashable, Sendable {
    public var base: OklchColor
    public var accent: OklchColor
}

/// Rendering palette (`ARTWORK_PALETTE`). Each stamp's tint shifts only the base.
public let artworkPalette: [ArtworkColor: ArtworkPaletteEntry] = [
    .red: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 27), accent: OklchColor(l: 0.7333, c: 0.1283, h: 329.4)),
    .orange: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 55), accent: OklchColor(l: 0.7333, c: 0.1283, h: 357.4)),
    .yellow: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 100), accent: OklchColor(l: 0.7333, c: 0.1283, h: 42.4)),
    .green: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 157.0585), accent: OklchColor(l: 0.7333, c: 0.1283, h: 99.4585)),
    .blue: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 255), accent: OklchColor(l: 0.7333, c: 0.1248, h: 197.4)),
    .purple: ArtworkPaletteEntry(base: OklchColor(l: 0.4781, c: 0.0829, h: 305), accent: OklchColor(l: 0.7333, c: 0.1283, h: 247.4)),
]

public struct PhrasebookImage: Hashable, Sendable, Codable {
    /// `data:image/png;base64,...`, validated against the image API bounds.
    public var dataUrl: String
    public var mediaType: String
    public var width: Int
    public var height: Int

    public init(dataUrl: String, mediaType: String = "image/png", width: Int, height: Int) {
        self.dataUrl = dataUrl
        self.mediaType = mediaType
        self.width = width
        self.height = height
    }

    /// Decoded PNG bytes, or nil when the data URL is malformed.
    public var pngData: Data? {
        guard let comma = dataUrl.firstIndex(of: ",") else { return nil }
        return Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...]))
    }
}

/// A position in the sprite, in sprite pixels.
public struct SpriteSlot: Hashable, Sendable, Codable {
    public var x: Int
    public var y: Int

    public init(x: Int, y: Int) {
        self.x = x
        self.y = y
    }
}

/// Shift of a stamp's base colour: hue in degrees, OKLCH lightness.
public struct StampTint: Hashable, Sendable, Codable {
    public var hue: Double
    public var lightness: Double

    public init(hue: Double, lightness: Double) {
        self.hue = hue
        self.lightness = lightness
    }
}

public struct StampPlacement: Hashable, Sendable, Codable {
    /// Size of the rotated stamp in sprite pixels; the base and accent slots share it.
    public var width: Int
    public var height: Int
    /// Clockwise degrees already baked into the sprite.
    public var rotation: Double
    public var base: SpriteSlot
    /// Encoded as `null` when absent.
    public var accent: SpriteSlot?
    public var tint: StampTint

    public init(width: Int, height: Int, rotation: Double, base: SpriteSlot, accent: SpriteSlot?, tint: StampTint) {
        self.width = width
        self.height = height
        self.rotation = rotation
        self.base = base
        self.accent = accent
        self.tint = tint
    }

    private enum CodingKeys: String, CodingKey { case width, height, rotation, base, accent, tint }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(width, forKey: .width)
        try c.encode(height, forKey: .height)
        try c.encode(rotation, forKey: .rotation)
        try c.encode(base, forKey: .base)
        try c.encode(accent, forKey: .accent)
        try c.encode(tint, forKey: .tint)
    }
}

/// Staggered rows: odd rows shift half a cell; each stamp is centred in its cell. Sprite pixels.
public struct StampLattice: Hashable, Sendable, Codable {
    public var kind = "staggered-rows"
    public var cellWidth: Int
    public var cellHeight: Int

    public init(cellWidth: Int, cellHeight: Int) {
        self.cellWidth = cellWidth
        self.cellHeight = cellHeight
    }
}

/// One stamp placed inside a repeating diagonal tile, in sprite pixels.
public struct StampTilePlacement: Hashable, Sendable, Codable {
    public var stamp: Int
    public var x: Double
    public var y: Double
    public var rotation: Double

    public init(stamp: Int, x: Double, y: Double, rotation: Double) {
        self.stamp = stamp
        self.x = x
        self.y = y
        self.rotation = rotation
    }
}

/// Packed 1× diagonally repeating tile in sprite pixels.
public struct StampDiagonalTile: Hashable, Sendable, Codable {
    public var kind = "diagonal"
    public var width: Double
    public var height: Double
    public var angle: Double
    public var placements: [StampTilePlacement]

    public init(width: Double, height: Double, angle: Double, placements: [StampTilePlacement]) {
        self.width = width
        self.height = height
        self.angle = angle
        self.placements = placements
    }
}

public struct StampLayout: Hashable, Sendable, Codable {
    public var version = 1
    /// Index of the stamp shown alone as the phrasebook's icon.
    public var emblem: Int
    public var lattice: StampLattice
    /// Packed 1× diagonal tile; nil for saved phrasebooks that predate it.
    public var tile: StampDiagonalTile?
    public var stamps: [StampPlacement]

    public init(emblem: Int, lattice: StampLattice, tile: StampDiagonalTile? = nil, stamps: [StampPlacement]) {
        self.emblem = emblem
        self.lattice = lattice
        self.tile = tile
        self.stamps = stamps
    }
}

/// A transparent PNG whose alpha holds the base masks, and below them the accent masks.
public struct StampArtwork: Hashable, Sendable, Codable {
    public var sprite: PhrasebookImage
    public var layout: StampLayout

    public init(sprite: PhrasebookImage, layout: StampLayout) {
        self.sprite = sprite
        self.layout = layout
    }
}

public struct PhrasebookImageStage: Hashable, Sendable, Codable {
    public var provider: String
    public var model: String
    public var costUsd: Double?
    public var durationMs: Int

    private enum CodingKeys: String, CodingKey { case provider, model, costUsd, durationMs }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(provider, forKey: .provider)
        try c.encode(model, forKey: .model)
        try c.encode(costUsd, forKey: .costUsd)
        try c.encode(durationMs, forKey: .durationMs)
    }
}

public struct PhrasebookImageUsage: Hashable, Sendable, Codable {
    public var model: String
    public var costUsd: Double?
    public var durationMs: Int
    public var stages: [PhrasebookImageStage]

    private enum CodingKeys: String, CodingKey { case model, costUsd, durationMs, stages }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(model, forKey: .model)
        try c.encode(costUsd, forKey: .costUsd)
        try c.encode(durationMs, forKey: .durationMs)
        try c.encode(stages, forKey: .stages)
    }
}

public struct PhrasebookImageResponse: Hashable, Sendable, Codable {
    public var artwork: StampArtwork
    public var usage: PhrasebookImageUsage
}

// MARK: - /phrase-breakdown (v2)

/// The sanitized creation request saved with a phrasebook and sent as breakdown context.
public struct Generation: Hashable, Sendable, Codable {
    public var seed: String
    public var ability: Ability
    public var answers: [String: String]

    public init(seed: String, ability: Ability, answers: [String: String]) {
        self.seed = seed
        self.ability = ability
        self.answers = answers
    }
}

public struct BreakdownContext: Hashable, Sendable, Codable {
    public var generation: Generation?
    public var groupTitle: String?
    public var speaker: Speaker?

    public init(generation: Generation? = nil, groupTitle: String? = nil, speaker: Speaker? = nil) {
        self.generation = generation
        self.groupTitle = groupTitle
        self.speaker = speaker
    }
}

public struct BreakdownRequest: Hashable, Sendable, Codable {
    public var schemaVersion: Int
    public var source: PhraseSource
    public var context: BreakdownContext?

    public init(source: PhraseSource, context: BreakdownContext? = nil) {
        schemaVersion = LoudmouthCore.schemaVersion
        self.source = source
        self.context = context
    }
}

public enum BreakdownTarget: Hashable, Sendable {
    /// Index into the containing chunk's `words`.
    case word(index: Int)
    /// Always a Chunk card.
    case chunk(card: Card)
}

public struct BreakdownChunk: Hashable, Sendable {
    public var start: Int
    public var end: Int
    public var text: String
    public var gloss: String
    public var role: String
    public var explanation: String
    public var words: [Candidate]
    public var target: BreakdownTarget
}

public struct BreakdownFlag: Hashable, Sendable {
    public enum Reason: String, Hashable, Sendable { case omitted, unresolved }
    public var chunkIndex: Int
    public var wordIndex: Int
    public var reason: Reason
}

public struct BreakdownResponse: Hashable, Sendable {
    public var chunks: [BreakdownChunk]
    public var flags: [BreakdownFlag]
    public var usage: Usage
}

/// `{schemaVersion:2, cards:Candidate[]}`: the content export opened from phrasebook settings.
public struct CardBatch: Hashable, Sendable, Codable {
    public var schemaVersion: Int
    public var cards: [Candidate]

    public init(cards: [Candidate]) {
        schemaVersion = LoudmouthCore.schemaVersion
        self.cards = cards
    }
}
