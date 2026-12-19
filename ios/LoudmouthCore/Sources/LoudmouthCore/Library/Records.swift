import Foundation

// Swift mirror of the v4 library records in `web/app/src/js/library-types.ts`
// (normative rules: `docs/card-schema.md#library-records-and-ownership`).
// IDs are UUID strings; positions are nonnegative integers.

public enum DeckMode: String, Codable, CaseIterable, Hashable, Sendable {
    case study, review, reverse
}

public enum DeckOrder: String, Codable, CaseIterable, Hashable, Sendable {
    case standard = "default"
    case random, reverse
}

public enum ReadingDisplay: String, Codable, CaseIterable, Hashable, Sendable {
    case reading, romanization
}

/// Progress of one illustration request; `Art` is the ready payload.
public enum IllustrationState<Art: Hashable & Sendable>: Hashable, Sendable {
    case pending
    case failed
    case ready(Art)
}

/// A legacy 16:9 watercolor cover, kept on phrasebooks created before stamp artwork.
public struct WatercolorIllustration: Hashable, Sendable {
    public var requestId: String
    public var prompt: String
    public var state: IllustrationState<PhrasebookImage>

    public init(requestId: String, prompt: String, state: IllustrationState<PhrasebookImage>) {
        self.requestId = requestId
        self.prompt = prompt
        self.state = state
    }
}

/// Rubber-stamp artwork requested from the `/context` artwork plan.
public struct StampIllustration: Hashable, Sendable {
    public var requestId: String
    public var color: ArtworkColor
    public var stamps: [StampSubject]
    public var state: IllustrationState<StampArtwork>

    public init(requestId: String, color: ArtworkColor, stamps: [StampSubject], state: IllustrationState<StampArtwork>) {
        self.requestId = requestId
        self.color = color
        self.stamps = stamps
        self.state = state
    }
}

/// Web `DeckIllustration`: the legacy watercolor shape (no `kind`) or `kind: "stamps"`.
public enum DeckIllustration: Hashable, Sendable, Codable {
    case watercolor(WatercolorIllustration)
    case stamps(StampIllustration)

    public var requestId: String {
        switch self {
        case let .watercolor(art): art.requestId
        case let .stamps(art): art.requestId
        }
    }

    public var isPending: Bool {
        switch self {
        case let .watercolor(art): art.state == .pending
        case let .stamps(art): art.state == .pending
        }
    }

    public var isReady: Bool {
        switch self {
        case let .watercolor(art): if case .ready = art.state { true } else { false }
        case let .stamps(art): if case .ready = art.state { true } else { false }
        }
    }

    /// The same request, failed.
    public func failed() -> DeckIllustration {
        switch self {
        case var .watercolor(art):
            art.state = .failed
            return .watercolor(art)
        case var .stamps(art):
            art.state = .failed
            return .stamps(art)
        }
    }

    private enum CodingKeys: String, CodingKey { case kind, requestId, prompt, color, stamps, state, image, artwork }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let requestId = try c.decode(String.self, forKey: .requestId)
        func state<Art: Decodable & Hashable & Sendable>(_ key: CodingKeys) throws -> IllustrationState<Art> {
            switch try c.decode(String.self, forKey: .state) {
            case "pending": return .pending
            case "failed": return .failed
            case "ready": return .ready(try c.decode(Art.self, forKey: key))
            case let other:
                throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "Unknown illustration state \(other)")
            }
        }
        switch try c.decodeIfPresent(String.self, forKey: .kind) {
        case nil:
            self = .watercolor(WatercolorIllustration(
                requestId: requestId, prompt: try c.decode(String.self, forKey: .prompt), state: try state(.image)
            ))
        case "stamps":
            self = .stamps(StampIllustration(
                requestId: requestId, color: try c.decode(ArtworkColor.self, forKey: .color),
                stamps: try c.decode([StampSubject].self, forKey: .stamps), state: try state(.artwork)
            ))
        case let other?:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "Unknown illustration kind \(other)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        func encodeState<Art: Encodable & Hashable & Sendable>(_ state: IllustrationState<Art>, _ key: CodingKeys) throws {
            switch state {
            case .pending: try c.encode("pending", forKey: .state)
            case .failed: try c.encode("failed", forKey: .state)
            case let .ready(art):
                try c.encode("ready", forKey: .state)
                try c.encode(art, forKey: key)
            }
        }
        switch self {
        case let .watercolor(art):
            try c.encode(art.requestId, forKey: .requestId)
            try c.encode(art.prompt, forKey: .prompt)
            try encodeState(art.state, .image)
        case let .stamps(art):
            try c.encode("stamps", forKey: .kind)
            try c.encode(art.requestId, forKey: .requestId)
            try c.encode(art.color, forKey: .color)
            try c.encode(art.stamps, forKey: .stamps)
            try encodeState(art.state, .artwork)
        }
    }
}

/// A phrasebook.
public struct Deck: Hashable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var lang: Lang
    public var createdAt: Date
    public var lastAccessedAt: Date?
    public var mode: DeckMode
    public var order: DeckOrder
    public var readingDisplay: ReadingDisplay
    public var generation: Generation?
    public var illustration: DeckIllustration?

    public init(
        id: String, name: String, lang: Lang, createdAt: Date, lastAccessedAt: Date? = nil,
        mode: DeckMode = .study, order: DeckOrder = .standard, readingDisplay: ReadingDisplay = .reading,
        generation: Generation? = nil, illustration: DeckIllustration? = nil
    ) {
        self.id = id
        self.name = name
        self.lang = lang
        self.createdAt = createdAt
        self.lastAccessedAt = lastAccessedAt
        self.mode = mode
        self.order = order
        self.readingDisplay = readingDisplay
        self.generation = generation
        self.illustration = illustration
    }
}

public struct CardRecord: Hashable, Sendable, Identifiable {
    public var id: String
    public var identityKey: String
    public var lang: Lang
    public var type: CardType
    public var createdAt: Date
    public var content: Card

    public init(id: String, identityKey: String, lang: Lang, type: CardType, createdAt: Date, content: Card) {
        self.id = id
        self.identityKey = identityKey
        self.lang = lang
        self.type = type
        self.createdAt = createdAt
        self.content = content
    }
}

public struct TitledPosition: Hashable, Sendable, Codable, Identifiable {
    public var id: String
    public var title: String
    public var position: Int

    public init(id: String, title: String, position: Int) {
        self.id = id
        self.title = title
        self.position = position
    }
}

public struct GroupExchange: Hashable, Sendable, Codable, Identifiable {
    public var id: String
    public var title: String
    public var position: Int
    public var starredAt: Date?

    public init(id: String, title: String, position: Int, starredAt: Date? = nil) {
        self.id = id
        self.title = title
        self.position = position
        self.starredAt = starredAt
    }
}

/// A phrasebook topic (`groups` table).
public struct GroupRecord: Hashable, Sendable, Identifiable {
    public var id: String
    public var deckId: String
    public var title: String
    public var position: Int
    public var exchanges: [GroupExchange]
    public var wordFamilies: [TitledPosition]
    public var conversationStarredAt: Date?

    public init(
        id: String, deckId: String, title: String, position: Int,
        exchanges: [GroupExchange], wordFamilies: [TitledPosition], conversationStarredAt: Date? = nil
    ) {
        self.id = id
        self.deckId = deckId
        self.title = title
        self.position = position
        self.exchanges = exchanges
        self.wordFamilies = wordFamilies
        self.conversationStarredAt = conversationStarredAt
    }
}

/// One deck/card pair; owns the star.
public struct Membership: Hashable, Sendable {
    public var deckId: String
    public var cardId: String
    public var createdAt: Date
    public var position: Int
    public var starredAt: Date?

    public init(deckId: String, cardId: String, createdAt: Date, position: Int, starredAt: Date? = nil) {
        self.deckId = deckId
        self.cardId = cardId
        self.createdAt = createdAt
        self.position = position
        self.starredAt = starredAt
    }

    public var key: MembershipKey { MembershipKey(deckId: deckId, cardId: cardId) }
}

public struct MembershipKey: Hashable, Sendable {
    public var deckId: String
    public var cardId: String

    public init(deckId: String, cardId: String) {
        self.deckId = deckId
        self.cardId = cardId
    }
}

public enum OccurrenceSection: String, Codable, CaseIterable, Hashable, Sendable {
    case thingsToSay, likelyExchanges, exampleConversation
}

/// One placement of a Phrase in a phrasebook, with its own translation.
public struct Occurrence: Hashable, Sendable, Identifiable {
    public var id: String
    public var deckId: String
    public var groupId: String?
    public var section: OccurrenceSection?
    public var cardId: String
    public var position: Int
    public var translation: String
    public var speaker: Speaker?
    public var exchangeId: String?
    public var turnIndex: Int?

    public init(
        id: String, deckId: String, groupId: String? = nil, section: OccurrenceSection? = nil, cardId: String,
        position: Int, translation: String, speaker: Speaker? = nil, exchangeId: String? = nil, turnIndex: Int? = nil
    ) {
        self.id = id
        self.deckId = deckId
        self.groupId = groupId
        self.section = section
        self.cardId = cardId
        self.position = position
        self.translation = translation
        self.speaker = speaker
        self.exchangeId = exchangeId
        self.turnIndex = turnIndex
    }
}

/// One placement of a Word in a topic's word family (`topicWords` table).
public struct TopicWordPlacement: Hashable, Sendable, Identifiable {
    public var id: String
    public var deckId: String
    public var groupId: String
    public var familyId: String
    public var cardId: String
    public var position: Int

    public init(id: String, deckId: String, groupId: String, familyId: String, cardId: String, position: Int) {
        self.id = id
        self.deckId = deckId
        self.groupId = groupId
        self.familyId = familyId
        self.cardId = cardId
        self.position = position
    }
}

public struct Provenance: Hashable, Sendable, Identifiable {
    public var id: String
    public var cardId: String
    public var deckId: String
    public var sourceKey: String
    public var source: Evidence
    public var createdAt: Date

    public init(id: String, cardId: String, deckId: String, sourceKey: String, source: Evidence, createdAt: Date) {
        self.id = id
        self.cardId = cardId
        self.deckId = deckId
        self.sourceKey = sourceKey
        self.source = source
        self.createdAt = createdAt
    }
}

/// A joined, presentation-ready card. Phrase keys are occurrence IDs, topic Word keys are placement IDs,
/// and unplaced Word/Chunk keys identify the deck/card pair. Phrase `card.translation` is the occurrence's.
public struct LibraryEntry: Hashable, Sendable, Identifiable {
    public var key: String
    public var cardId: String
    public var card: Card
    public var membership: Membership?
    public var occurrence: Occurrence?
    public var wordPlacement: TopicWordPlacement?
    public var sources: [Evidence]

    public init(
        key: String, cardId: String, card: Card, membership: Membership? = nil, occurrence: Occurrence? = nil,
        wordPlacement: TopicWordPlacement? = nil, sources: [Evidence] = []
    ) {
        self.key = key
        self.cardId = cardId
        self.card = card
        self.membership = membership
        self.occurrence = occurrence
        self.wordPlacement = wordPlacement
        self.sources = sources
    }

    public var id: String { key }
    public var isStarred: Bool { membership?.starredAt != nil }
}

/// Input to `LibraryGraph.commitPhrasebook`.
public struct CommitPhrasebookInput: Hashable, Sendable {
    public var name: String
    public var lang: Lang
    public var readingDisplay: ReadingDisplay?
    public var generation: Generation?
    public var illustration: DeckIllustration?
    public var groups: [PhrasebookGroup]
    public var selectedIndexes: [Int]

    public init(
        name: String, lang: Lang, readingDisplay: ReadingDisplay? = nil, generation: Generation? = nil,
        illustration: DeckIllustration? = nil, groups: [PhrasebookGroup], selectedIndexes: [Int]
    ) {
        self.name = name
        self.lang = lang
        self.readingDisplay = readingDisplay
        self.generation = generation
        self.illustration = illustration
        self.groups = groups
        self.selectedIndexes = selectedIndexes
    }
}
