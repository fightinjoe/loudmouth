import Foundation
import SwiftData
import LoudmouthCore

// SwiftData mirrors of the seven v4 library tables (`web/app/src/js/db.ts`), one model per table.
// IDs are strings and there are no SwiftData relationships; `LibraryGraph` owns all joins.
// Enums are stored as raw strings and nested content as JSON encoded with the Core Codable types.

struct StoredRecordError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

enum StoredCoding {
    static func encode<T: Encodable>(_ value: T) throws -> Data {
        try JSONEncoder().encode(value)
    }

    static func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        try JSONDecoder().decode(type, from: data)
    }

    static func value<T: RawRepresentable>(_ type: T.Type, _ raw: String, field: String) throws -> T where T.RawValue == String {
        guard let value = T(rawValue: raw) else {
            throw StoredRecordError(message: "Stored \(field) has an unknown value.")
        }
        return value
    }
}

@Model
final class StoredDeck {
    @Attribute(.unique) var id: String
    var name: String = ""
    var lang: String = ""
    var createdAt: Date = Date.distantPast
    var lastAccessedAt: Date?
    var mode: String = ""
    var deckOrder: String = ""
    var readingDisplay: String = ""
    var generation: Data?
    @Attribute(.externalStorage) var illustration: Data?

    init(id: String) {
        self.id = id
    }

    func assign(_ deck: Deck) throws {
        name = deck.name
        lang = deck.lang.rawValue
        createdAt = deck.createdAt
        lastAccessedAt = deck.lastAccessedAt
        mode = deck.mode.rawValue
        deckOrder = deck.order.rawValue
        readingDisplay = deck.readingDisplay.rawValue
        generation = try deck.generation.map { try StoredCoding.encode($0) }
        illustration = try deck.illustration.map { try StoredCoding.encode($0) }
    }

    func record() throws -> Deck {
        Deck(
            id: id,
            name: name,
            lang: try StoredCoding.value(Lang.self, lang, field: "deck language"),
            createdAt: createdAt,
            lastAccessedAt: lastAccessedAt,
            mode: try StoredCoding.value(DeckMode.self, mode, field: "deck mode"),
            order: try StoredCoding.value(DeckOrder.self, deckOrder, field: "deck order"),
            readingDisplay: try StoredCoding.value(ReadingDisplay.self, readingDisplay, field: "deck reading display"),
            generation: try generation.map { try StoredCoding.decode(Generation.self, from: $0) },
            illustration: try illustration.map { try StoredCoding.decode(DeckIllustration.self, from: $0) }
        )
    }
}

@Model
final class StoredCard {
    @Attribute(.unique) var id: String
    var identityKey: String = ""
    var lang: String = ""
    var cardType: String = ""
    var createdAt: Date = Date.distantPast
    var content: Data = Data()

    init(id: String) {
        self.id = id
    }

    func assign(_ card: CardRecord) throws {
        identityKey = card.identityKey
        lang = card.lang.rawValue
        cardType = card.type.rawValue
        createdAt = card.createdAt
        content = try StoredCoding.encode(card.content)
    }

    func record() throws -> CardRecord {
        CardRecord(
            id: id,
            identityKey: identityKey,
            lang: try StoredCoding.value(Lang.self, lang, field: "card language"),
            type: try StoredCoding.value(CardType.self, cardType, field: "card type"),
            createdAt: createdAt,
            content: try StoredCoding.decode(Card.self, from: content)
        )
    }
}

@Model
final class StoredGroup {
    @Attribute(.unique) var id: String
    var deckId: String = ""
    var title: String = ""
    var position: Int = 0
    var exchanges: Data = Data()
    var wordFamilies: Data = Data()
    var conversationStarredAt: Date?

    init(id: String) {
        self.id = id
    }

    func assign(_ group: GroupRecord) throws {
        deckId = group.deckId
        title = group.title
        position = group.position
        exchanges = try StoredCoding.encode(group.exchanges)
        wordFamilies = try StoredCoding.encode(group.wordFamilies)
        conversationStarredAt = group.conversationStarredAt
    }

    func record() throws -> GroupRecord {
        GroupRecord(
            id: id,
            deckId: deckId,
            title: title,
            position: position,
            exchanges: try StoredCoding.decode([GroupExchange].self, from: exchanges),
            wordFamilies: try StoredCoding.decode([TitledPosition].self, from: wordFamilies),
            conversationStarredAt: conversationStarredAt
        )
    }
}

/// Keyed by the deck/card pair (`[deckId+cardId]` in the web schema).
@Model
final class StoredMembership {
    @Attribute(.unique) var key: String
    var deckId: String = ""
    var cardId: String = ""
    var createdAt: Date = Date.distantPast
    var position: Int = 0
    var starredAt: Date?

    init(key: String) {
        self.key = key
    }

    /// UUID IDs never contain the separator, so the composite key is unambiguous.
    static func storageKey(_ key: MembershipKey) -> String {
        "\(key.deckId)|\(key.cardId)"
    }

    func assign(_ membership: Membership) {
        deckId = membership.deckId
        cardId = membership.cardId
        createdAt = membership.createdAt
        position = membership.position
        starredAt = membership.starredAt
    }

    func record() -> Membership {
        Membership(deckId: deckId, cardId: cardId, createdAt: createdAt, position: position, starredAt: starredAt)
    }
}

@Model
final class StoredOccurrence {
    @Attribute(.unique) var id: String
    var deckId: String = ""
    var groupId: String?
    var section: String?
    var cardId: String = ""
    var position: Int = 0
    var translation: String = ""
    var speaker: String?
    var exchangeId: String?
    var turnIndex: Int?

    init(id: String) {
        self.id = id
    }

    func assign(_ occurrence: Occurrence) {
        deckId = occurrence.deckId
        groupId = occurrence.groupId
        section = occurrence.section?.rawValue
        cardId = occurrence.cardId
        position = occurrence.position
        translation = occurrence.translation
        speaker = occurrence.speaker?.rawValue
        exchangeId = occurrence.exchangeId
        turnIndex = occurrence.turnIndex
    }

    func record() throws -> Occurrence {
        Occurrence(
            id: id,
            deckId: deckId,
            groupId: groupId,
            section: try section.map { try StoredCoding.value(OccurrenceSection.self, $0, field: "occurrence section") },
            cardId: cardId,
            position: position,
            translation: translation,
            speaker: try speaker.map { try StoredCoding.value(Speaker.self, $0, field: "occurrence speaker") },
            exchangeId: exchangeId,
            turnIndex: turnIndex
        )
    }
}

@Model
final class StoredTopicWord {
    @Attribute(.unique) var id: String
    var deckId: String = ""
    var groupId: String = ""
    var familyId: String = ""
    var cardId: String = ""
    var position: Int = 0

    init(id: String) {
        self.id = id
    }

    func assign(_ placement: TopicWordPlacement) {
        deckId = placement.deckId
        groupId = placement.groupId
        familyId = placement.familyId
        cardId = placement.cardId
        position = placement.position
    }

    func record() -> TopicWordPlacement {
        TopicWordPlacement(id: id, deckId: deckId, groupId: groupId, familyId: familyId, cardId: cardId, position: position)
    }
}

@Model
final class StoredProvenance {
    @Attribute(.unique) var id: String
    var cardId: String = ""
    var deckId: String = ""
    var sourceKey: String = ""
    var source: Data = Data()
    var createdAt: Date = Date.distantPast

    init(id: String) {
        self.id = id
    }

    func assign(_ provenance: Provenance) throws {
        cardId = provenance.cardId
        deckId = provenance.deckId
        sourceKey = provenance.sourceKey
        source = try StoredCoding.encode(provenance.source)
        createdAt = provenance.createdAt
    }

    func record() throws -> Provenance {
        Provenance(
            id: id,
            cardId: cardId,
            deckId: deckId,
            sourceKey: sourceKey,
            source: try StoredCoding.decode(Evidence.self, from: source),
            createdAt: createdAt
        )
    }
}
