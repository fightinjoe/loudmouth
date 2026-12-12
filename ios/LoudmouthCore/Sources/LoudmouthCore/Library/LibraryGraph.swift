import Foundation

// In-memory v4 library graph: the Swift port of the read side of `web/app/src/js/db.ts`.
// Persistence lives in the app; every mutation here returns a `LibraryChangeSet` that the app writes
// atomically and then applies with `apply(_:)`.

/// Upserts and deletes per table; one atomic unit. A key never appears both upserted and deleted.
public struct LibraryChangeSet: Sendable, Equatable {
    public var decks: [Deck] = []
    public var deletedDeckIds: Set<String> = []
    public var cards: [CardRecord] = []
    public var deletedCardIds: Set<String> = []
    public var groups: [GroupRecord] = []
    public var deletedGroupIds: Set<String> = []
    public var memberships: [Membership] = []
    public var deletedMemberships: Set<MembershipKey> = []
    public var occurrences: [Occurrence] = []
    public var deletedOccurrenceIds: Set<String> = []
    public var topicWords: [TopicWordPlacement] = []
    public var deletedTopicWordIds: Set<String> = []
    public var provenance: [Provenance] = []
    public var deletedProvenanceIds: Set<String> = []

    public init() {}

    public var isEmpty: Bool {
        decks.isEmpty && deletedDeckIds.isEmpty && cards.isEmpty && deletedCardIds.isEmpty
            && groups.isEmpty && deletedGroupIds.isEmpty && memberships.isEmpty && deletedMemberships.isEmpty
            && occurrences.isEmpty && deletedOccurrenceIds.isEmpty && topicWords.isEmpty && deletedTopicWordIds.isEmpty
            && provenance.isEmpty && deletedProvenanceIds.isEmpty
    }
}

/// What a star toggle targets: a saved card by ID, or a Candidate resolved/inserted by identity.
public enum StarTarget: Hashable, Sendable {
    case cardId(String)
    case candidate(Candidate)
}

public enum DeckUpdate: Hashable, Sendable {
    case name(String)
    case mode(DeckMode)
    case order(DeckOrder)
    case readingDisplay(ReadingDisplay)
    case accessedAt(Date)
}

public enum LibraryError: Error, Equatable, CustomStringConvertible {
    /// Input failed validation; `path` names the offending field (schema validator paths included).
    case invalidInput(path: String, message: String)
    case deckNotFound(String)
    case cardNotFound(String)
    case groupNotFound(groupId: String, deckId: String)
    case exchangeNotFound(exchangeId: String, groupId: String)
    /// A card's language differs from the phrasebook's.
    case languageMismatch(String)
    /// A stored card no longer matches its indexed language, type or identity key.
    case corruptCard(String)
    /// A draft Word source names a draft occurrence that is not being committed.
    case unselectedDraftReference(String)
    case duplicateEntryKeys
    case incompleteEntryKeys
    /// An entry would move out of its topic, section, exchange turn, word family or collection.
    case crossSectionReorder

    public var description: String {
        switch self {
        case let .invalidInput(path, message): "\(path) \(message)"
        case let .deckNotFound(id): "Deck \(id) does not exist."
        case let .cardNotFound(id): "Card \(id) does not exist."
        case let .groupNotFound(groupId, deckId): "Group \(groupId) does not exist in deck \(deckId)."
        case let .exchangeNotFound(exchangeId, groupId): "Exchange \(exchangeId) does not exist in group \(groupId)."
        case let .languageMismatch(message): message
        case let .corruptCard(id): "Stored card \(id) violates its identity invariants."
        case let .unselectedDraftReference(id): "Source refers to unselected draft occurrence \(id)."
        case .duplicateEntryKeys: "entryKeys must not contain duplicates."
        case .incompleteEntryKeys: "entryKeys must contain every current entry exactly once."
        case .crossSectionReorder: "Entries may only be reordered within their topic and section."
        }
    }
}

/// Exact code-unit text key. Swift `String` equality is canonical equivalence; web compares exact strings.
struct ExactText: Hashable, Sendable {
    let units: [UInt16]
    init(_ text: String) { units = Array(text.utf16) }
}

public struct LibraryGraph: Sendable, Equatable {
    var decksById: [String: Deck] = [:]
    var cardsById: [String: CardRecord] = [:]
    var groupsById: [String: GroupRecord] = [:]
    var membershipsByKey: [MembershipKey: Membership] = [:]
    var occurrencesById: [String: Occurrence] = [:]
    var topicWordsById: [String: TopicWordPlacement] = [:]
    var provenanceById: [String: Provenance] = [:]
    /// Unique `cards.identityKey` index.
    var cardIdByIdentity: [ExactText: String] = [:]

    public init() {}

    public init(
        decks: [Deck], cards: [CardRecord], groups: [GroupRecord], memberships: [Membership],
        occurrences: [Occurrence], topicWords: [TopicWordPlacement], provenance: [Provenance]
    ) {
        for deck in decks { decksById[deck.id] = deck }
        for card in cards { setCard(card) }
        for group in groups { groupsById[group.id] = group }
        for membership in memberships { membershipsByKey[membership.key] = membership }
        for occurrence in occurrences { occurrencesById[occurrence.id] = occurrence }
        for placement in topicWords { topicWordsById[placement.id] = placement }
        for row in provenance { provenanceById[row.id] = row }
    }

    // MARK: Raw records (sorted by primary key)

    public var deckRecords: [Deck] { decksById.values.sorted { $0.id < $1.id } }
    public var cardRecords: [CardRecord] { cardsById.values.sorted { $0.id < $1.id } }
    public var groupRecords: [GroupRecord] { groupsById.values.sorted { $0.id < $1.id } }
    public var membershipRecords: [Membership] {
        membershipsByKey.values.sorted { ($0.deckId, $0.cardId) < ($1.deckId, $1.cardId) }
    }
    public var occurrenceRecords: [Occurrence] { occurrencesById.values.sorted { $0.id < $1.id } }
    public var topicWordRecords: [TopicWordPlacement] { topicWordsById.values.sorted { $0.id < $1.id } }
    public var provenanceRecords: [Provenance] { provenanceById.values.sorted { $0.id < $1.id } }

    // MARK: Applying change sets

    public mutating func apply(_ changes: LibraryChangeSet) {
        for id in changes.deletedDeckIds { decksById[id] = nil }
        for id in changes.deletedCardIds { removeCard(id: id) }
        for id in changes.deletedGroupIds { groupsById[id] = nil }
        for key in changes.deletedMemberships { membershipsByKey[key] = nil }
        for id in changes.deletedOccurrenceIds { occurrencesById[id] = nil }
        for id in changes.deletedTopicWordIds { topicWordsById[id] = nil }
        for id in changes.deletedProvenanceIds { provenanceById[id] = nil }
        for deck in changes.decks { decksById[deck.id] = deck }
        for card in changes.cards { setCard(card) }
        for group in changes.groups { groupsById[group.id] = group }
        for membership in changes.memberships { membershipsByKey[membership.key] = membership }
        for occurrence in changes.occurrences { occurrencesById[occurrence.id] = occurrence }
        for placement in changes.topicWords { topicWordsById[placement.id] = placement }
        for row in changes.provenance { provenanceById[row.id] = row }
    }

    mutating func setCard(_ card: CardRecord) {
        if let old = cardsById[card.id], cardIdByIdentity[ExactText(old.identityKey)] == card.id {
            cardIdByIdentity[ExactText(old.identityKey)] = nil
        }
        cardsById[card.id] = card
        cardIdByIdentity[ExactText(card.identityKey)] = card.id
    }

    mutating func removeCard(id: String) {
        guard let old = cardsById.removeValue(forKey: id) else { return }
        if cardIdByIdentity[ExactText(old.identityKey)] == id { cardIdByIdentity[ExactText(old.identityKey)] = nil }
    }

    func card(identityKey: String) -> CardRecord? {
        cardIdByIdentity[ExactText(identityKey)].flatMap { cardsById[$0] }
    }

    // MARK: Reads

    public func deck(id: String) -> Deck? { decksById[id] }

    /// `getDecks`: every deck (or one language's), in primary-key order.
    public func decks(lang: Lang? = nil) -> [Deck] {
        decksById.values.filter { lang == nil || $0.lang == lang }.sorted { $0.id < $1.id }
    }

    /// `getRecentDecks`: the `limit` most recently accessed (else created) decks, newest first.
    public func recentDecks(limit: Int) -> [Deck] {
        let sorted = decksById.values.sorted { left, right in
            let leftTime = left.lastAccessedAt ?? left.createdAt
            let rightTime = right.lastAccessedAt ?? right.createdAt
            return leftTime != rightTime ? leftTime > rightTime : left.id < right.id
        }
        return Array(sorted.prefix(max(0, limit)))
    }

    /// `getLangs`: languages that have saved cards, sorted by code.
    public func langs() -> [Lang] {
        Set(cardsById.values.map(\.lang)).sorted { $0.rawValue < $1.rawValue }
    }

    /// `getGroups`: a deck's topics by position.
    public func groups(deckId: String) -> [GroupRecord] {
        groupsById.values.filter { $0.deckId == deckId }.sorted { ($0.position, $0.id) < ($1.position, $1.id) }
    }

    /// Evidence per card: the given deck's first, then by creation time and ID (`provenanceOrder`).
    private func sourcesByCard(preferringDeck deckId: String?) -> [String: [Evidence]] {
        Dictionary(grouping: provenanceById.values, by: \.cardId).mapValues { rows in
            rows.sorted { left, right in
                let leftCurrent = deckId != nil && left.deckId == deckId ? 0 : 1
                let rightCurrent = deckId != nil && right.deckId == deckId ? 0 : 1
                if leftCurrent != rightCurrent { return leftCurrent < rightCurrent }
                if left.createdAt != right.createdAt { return left.createdAt < right.createdAt }
                return left.id < right.id
            }
            .map(\.source)
        }
    }

    /// `getCards`: Phrase occurrences, topic Word placements, unplaced Chunks, then unplaced Words.
    public func entries(deckId: String) -> [LibraryEntry] {
        var membershipByCard: [String: Membership] = [:]
        for membership in membershipsByKey.values where membership.deckId == deckId {
            membershipByCard[membership.cardId] = membership
        }
        let occurrences = occurrencesById.values.filter { $0.deckId == deckId }
        let placements = topicWordsById.values.filter { $0.deckId == deckId }
        let sources = sourcesByCard(preferringDeck: deckId)

        let phraseEntries = occurrences.compactMap { occurrence -> (key: PhraseSortKey, entry: LibraryEntry)? in
            guard let membership = membershipByCard[occurrence.cardId],
                  let record = cardsById[occurrence.cardId], record.content.type == .phrase else { return nil }
            var card = record.content
            card.translation = occurrence.translation
            let entry = LibraryEntry(key: occurrence.id, cardId: record.id, card: card, membership: membership, occurrence: occurrence)
            return (phraseSortKey(occurrence), entry)
        }
        .sorted { $0.key < $1.key }
        .map(\.entry)

        let wordEntries = placements.compactMap { placement -> (key: WordSortKey, entry: LibraryEntry)? in
            guard let membership = membershipByCard[placement.cardId],
                  let record = cardsById[placement.cardId], record.content.type == .word else { return nil }
            let group = groupsById[placement.groupId]
            let familyPosition = group?.wordFamilies.first { $0.id == placement.familyId }?.position ?? 0
            let entry = LibraryEntry(
                key: placement.id, cardId: record.id, card: record.content, membership: membership,
                wordPlacement: placement, sources: sources[record.id] ?? []
            )
            return ((group?.position ?? 0, familyPosition, placement.position, placement.id), entry)
        }
        .sorted { $0.key < $1.key }
        .map(\.entry)

        let placedWordIds = Set(placements.map(\.cardId))
        let unplaced = membershipByCard.values
            .sorted { ($0.position, $0.cardId) < ($1.position, $1.cardId) }
            .compactMap { membership -> LibraryEntry? in
                guard let record = cardsById[membership.cardId], record.content.type != .phrase,
                      !placedWordIds.contains(record.id) else { return nil }
                return LibraryEntry(
                    key: unplacedEntryKey(deckId: deckId, cardId: record.id), cardId: record.id, card: record.content,
                    membership: membership, sources: sources[record.id] ?? []
                )
            }
        return phraseEntries + wordEntries
            + unplaced.filter { $0.card.type == .chunk } + unplaced.filter { $0.card.type == .word }
    }

    private typealias PhraseSortKey = (Int, Int, Int, Int, Int, String)
    private typealias WordSortKey = (Int, Int, Int, String)

    /// Group-less occurrences first by position; then group, section, exchange, turn and position.
    private func phraseSortKey(_ occurrence: Occurrence) -> PhraseSortKey {
        guard let groupId = occurrence.groupId else { return (-1, 0, 0, 0, occurrence.position, occurrence.id) }
        let group = groupsById[groupId]
        let exchangePosition = group?.exchanges.first { $0.id == occurrence.exchangeId }?.position ?? 0
        return (
            group?.position ?? Int.max, occurrence.section.map(sectionOrder) ?? 0, exchangePosition,
            occurrence.turnIndex ?? 0, occurrence.position, occurrence.id
        )
    }

    /// `getCardsByLang`: one entry per saved card keyed by card ID, oldest first, without membership.
    public func entries(lang: Lang) -> [LibraryEntry] {
        let sources = sourcesByCard(preferringDeck: nil)
        return cardsById.values.filter { $0.lang == lang }
            .sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
            .map { record in
                LibraryEntry(key: record.id, cardId: record.id, card: record.content, sources: sources[record.id] ?? [])
            }
    }

    /// `getReviewCards`: the first displayed entry of every starred membership.
    public func reviewEntries(deckId: String) -> [LibraryEntry] {
        var seen = Set<String>()
        return entries(deckId: deckId).filter { entry in
            guard entry.membership?.starredAt != nil else { return false }
            return seen.insert(entry.cardId).inserted
        }
    }

    /// `getStarredByLang`: all starred cards, starred exchanges, and starred conversations across every
    /// phrasebook in `lang`. Groups stay in deck-recency then topic-position order.
    public func starredByLang(_ lang: Lang) -> LangStarredData {
        let langDecks = decks(lang: lang).sorted { left, right in
            let leftTime = left.lastAccessedAt ?? left.createdAt
            let rightTime = right.lastAccessedAt ?? right.createdAt
            if leftTime != rightTime { return leftTime > rightTime }
            if left.name != right.name { return left.name < right.name }
            return left.id < right.id
        }
        guard !langDecks.isEmpty else { return LangStarredData(entries: [], groups: [], starredCount: 0) }

        var resultGroups: [GroupRecord] = []
        var resultEntries: [LibraryEntry] = []
        var starredCardIds = Set<String>()
        var starredExchangeCount = 0
        var starredConversationCount = 0

        for deck in langDecks {
            let deckEntries = entries(deckId: deck.id)
            let deckGroups = groups(deckId: deck.id)

            var starredExchangeIds = Set<String>()
            var starredConversationGroupIds = Set<String>()
            var groupsWithStarredEntries = Set<String>()

            for entry in deckEntries {
                guard entry.membership?.starredAt != nil else { continue }
                starredCardIds.insert(entry.cardId)
                if let groupId = entry.occurrence?.groupId ?? entry.wordPlacement?.groupId {
                    groupsWithStarredEntries.insert(groupId)
                }
            }

            for group in deckGroups {
                var hasStarredGroup = false
                for exchange in group.exchanges where exchange.starredAt != nil {
                    starredExchangeIds.insert(exchange.id)
                    starredExchangeCount += 1
                    hasStarredGroup = true
                }
                if group.conversationStarredAt != nil {
                    starredConversationGroupIds.insert(group.id)
                    starredConversationCount += 1
                    hasStarredGroup = true
                }
                if hasStarredGroup || groupsWithStarredEntries.contains(group.id) {
                    resultGroups.append(group)
                }
            }

            for entry in deckEntries {
                let isCardStarred = entry.membership?.starredAt != nil
                let inStarredExchange = entry.occurrence?.section == .likelyExchanges
                    && entry.occurrence?.exchangeId.map(starredExchangeIds.contains) == true
                let inStarredConversation = entry.occurrence?.section == .exampleConversation
                    && entry.occurrence?.groupId.map(starredConversationGroupIds.contains) == true
                if isCardStarred || inStarredExchange || inStarredConversation {
                    resultEntries.append(entry)
                }
            }
        }

        return LangStarredData(
            entries: resultEntries,
            groups: resultGroups,
            starredCount: starredCardIds.count + starredExchangeCount + starredConversationCount
        )
    }
}

public struct LangStarredData: Hashable, Sendable {
    public var entries: [LibraryEntry]
    public var groups: [GroupRecord]
    public var starredCount: Int

    public init(entries: [LibraryEntry], groups: [GroupRecord], starredCount: Int) {
        self.entries = entries
        self.groups = groups
        self.starredCount = starredCount
    }
}

private func sectionOrder(_ section: OccurrenceSection) -> Int {
    switch section {
    case .thingsToSay: 0
    case .likelyExchanges: 1
    case .exampleConversation: 2
    }
}

/// `JSON.stringify([deckId, cardId])`, the web key of an unplaced Word/Chunk entry.
func unplacedEntryKey(deckId: String, cardId: String) -> String {
    jsJSONTuple([.string(deckId), .string(cardId)])
}
