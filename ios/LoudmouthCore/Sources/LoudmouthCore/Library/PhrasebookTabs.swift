import Foundation

// Phrasebook view model, ported from `web/app/src/js/phrasebook-tabs.ts`. The page is organized by
// category tabs; each tab lists every topic's content for that category as sections. Unplaced collections
// join the Words and Phrases tabs, and Starred is a tab of its own while anything is starred.

public enum CategoryKey: String, CaseIterable, Hashable, Sendable, Codable {
    case words, phrases, exchanges, conversation
}

public enum TabKey: String, CaseIterable, Hashable, Sendable, Codable {
    case words, phrases, exchanges, conversation, starred

    public init(_ category: CategoryKey) {
        switch category {
        case .words: self = .words
        case .phrases: self = .phrases
        case .exchanges: self = .exchanges
        case .conversation: self = .conversation
        }
    }

    public var category: CategoryKey? {
        switch self {
        case .words: .words
        case .phrases: .phrases
        case .exchanges: .exchanges
        case .conversation: .conversation
        case .starred: nil
        }
    }
}

public struct CategoryInfo: Hashable, Sendable {
    public let key: CategoryKey
    public let title: String
    public let empty: String

    public init(key: CategoryKey, title: String, empty: String) {
        self.key = key
        self.title = title
        self.empty = empty
    }
}

public let categories: [CategoryInfo] = [
    CategoryInfo(key: .words, title: "Words", empty: "No words in this phrasebook."),
    CategoryInfo(key: .phrases, title: "Phrases", empty: "No phrases in this phrasebook."),
    CategoryInfo(key: .exchanges, title: "Exchanges", empty: "No exchanges in this phrasebook."),
    CategoryInfo(key: .conversation, title: "Conversation", empty: "No conversation in this phrasebook."),
]

public let languageStarredCategories: [CategoryInfo] = [
    CategoryInfo(key: .words, title: "Words", empty: "No starred words."),
    CategoryInfo(key: .phrases, title: "Phrases", empty: "No starred phrases."),
    CategoryInfo(key: .exchanges, title: "Exchanges", empty: "No starred exchanges."),
    CategoryInfo(key: .conversation, title: "Conversations", empty: "No starred conversations."),
]

public struct TopicExchange: Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var starredAt: Date?
    /// Response options per turn, in turn order (turns without surviving options are omitted).
    public var turns: [[LibraryEntry]]

    public init(id: String, title: String, starredAt: Date? = nil, turns: [[LibraryEntry]]) {
        self.id = id
        self.title = title
        self.starredAt = starredAt
        self.turns = turns
    }
}

public struct TopicWordFamily: Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var entries: [LibraryEntry]

    public init(id: String, title: String, entries: [LibraryEntry]) {
        self.id = id
        self.title = title
        self.entries = entries
    }
}

/// One Group's content; topics are identified by Group ID, never their possibly duplicated titles.
public struct Topic: Hashable, Sendable, Identifiable {
    public var groupId: String
    public var deckId: String
    public var title: String
    public var conversationStarredAt: Date?
    public var thingsToSay: [LibraryEntry]
    public var likelyExchanges: [TopicExchange]
    public var words: [TopicWordFamily]
    public var exampleConversation: [LibraryEntry]

    public var id: String { groupId }

    public init(
        groupId: String, deckId: String, title: String, conversationStarredAt: Date? = nil,
        thingsToSay: [LibraryEntry], likelyExchanges: [TopicExchange], words: [TopicWordFamily],
        exampleConversation: [LibraryEntry]
    ) {
        self.groupId = groupId
        self.deckId = deckId
        self.title = title
        self.conversationStarredAt = conversationStarredAt
        self.thingsToSay = thingsToSay
        self.likelyExchanges = likelyExchanges
        self.words = words
        self.exampleConversation = exampleConversation
    }
}

/// A titled run of cards under one sticky heading. `region` is the reorder bucket; exchanges reorder per
/// turn instead, and Starred does not reorder.
public enum DeckTabSection: Hashable, Sendable, Identifiable {
    case list(key: String, title: String, entries: [LibraryEntry], region: String? = nil)
    case conversation(
        key: String, title: String, groupId: String, deckId: String, starredAt: Date?,
        entries: [LibraryEntry], region: String? = nil
    )
    case exchange(
        key: String, title: String, groupId: String, exchangeId: String, deckId: String,
        starredAt: Date?, turns: [[LibraryEntry]]
    )

    public var key: String {
        switch self {
        case let .list(key, _, _, _): key
        case let .conversation(key, _, _, _, _, _, _): key
        case let .exchange(key, _, _, _, _, _, _): key
        }
    }

    public var id: String { key }

    public var title: String {
        switch self {
        case let .list(_, title, _, _): title
        case let .conversation(_, title, _, _, _, _, _): title
        case let .exchange(_, title, _, _, _, _, _): title
        }
    }

    public var isEmpty: Bool {
        switch self {
        case let .list(_, _, entries, _), let .conversation(_, _, _, _, _, entries, _): entries.isEmpty
        case let .exchange(_, _, _, _, _, _, turns): turns.isEmpty
        }
    }

    public var entries: [LibraryEntry] {
        switch self {
        case let .list(_, _, entries, _), let .conversation(_, _, _, _, _, entries, _): entries
        case let .exchange(_, _, _, _, _, _, turns): turns.flatMap { $0 }
        }
    }
}

public struct DeckTab: Hashable, Sendable, Identifiable {
    public var key: TabKey
    public var title: String
    public var empty: String
    public var sections: [DeckTabSection]

    public var id: TabKey { key }

    public init(key: TabKey, title: String, empty: String, sections: [DeckTabSection]) {
        self.key = key
        self.title = title
        self.empty = empty
        self.sections = sections
    }
}

private func buildTopics(entries: [LibraryEntry], orderedGroups: [GroupRecord]) -> [Topic] {
    let phrases = entries.filter { $0.card.type == .phrase }
    return orderedGroups.map { group in
        let sortedExchanges = group.exchanges.enumerated()
            .sorted { ($0.element.position, $0.offset) < ($1.element.position, $1.offset) }
            .map(\.element)
        let sortedFamilies = group.wordFamilies.enumerated()
            .sorted { ($0.element.position, $0.offset) < ($1.element.position, $1.offset) }
            .map(\.element)
        return Topic(
            groupId: group.id,
            deckId: group.deckId,
            title: group.title,
            conversationStarredAt: group.conversationStarredAt,
            thingsToSay: phrases.filter { $0.occurrence?.groupId == group.id && $0.occurrence?.section == .thingsToSay },
            likelyExchanges: sortedExchanges.map { exchange in
                let exchangeEntries = phrases.filter {
                    $0.occurrence?.groupId == group.id && $0.occurrence?.exchangeId == exchange.id
                }
                let turnIndexes = Set(exchangeEntries.compactMap { $0.occurrence?.turnIndex }).sorted()
                return TopicExchange(
                    id: exchange.id,
                    title: exchange.title,
                    starredAt: exchange.starredAt,
                    turns: turnIndexes.map { turnIndex in exchangeEntries.filter { $0.occurrence?.turnIndex == turnIndex } }
                )
            },
            words: sortedFamilies.map { family in
                TopicWordFamily(
                    id: family.id,
                    title: family.title,
                    entries: entries.filter { $0.wordPlacement?.groupId == group.id && $0.wordPlacement?.familyId == family.id }
                )
            },
            exampleConversation: phrases.filter {
                $0.occurrence?.groupId == group.id && $0.occurrence?.section == .exampleConversation
            }
        )
    }
}

/// Topics in stored Group order, each with its four sections.
public func getTopics(entries: [LibraryEntry] = [], groups: [GroupRecord] = []) -> [Topic] {
    let ordered = groups.sorted { ($0.position, $0.id) < ($1.position, $1.id) }
    return buildTopics(entries: entries, orderedGroups: ordered)
}

/// Each starred membership once, in saved entry order: the same set and order as Review.
public func starredEntries(_ entries: [LibraryEntry]) -> [LibraryEntry] {
    var seen = Set<MembershipKey>()
    return entries.filter { entry in
        guard let membership = entry.membership, membership.starredAt != nil else { return false }
        return seen.insert(membership.key).inserted
    }
}

/// Number of starred items (individual cards + starred exchanges + starred conversations) in a Starred tab.
public func starredTabCount(_ tab: DeckTab?) -> Int {
    guard let tab else { return 0 }
    return tab.sections.reduce(0) { sum, section in
        switch section {
        case .exchange, .conversation: sum + 1
        case let .list(_, _, entries, _): sum + entries.count
        }
    }
}

/// Whether a Starred tab has individual starred cards eligible for flashcard Review.
public func hasReviewableStarred(_ tab: DeckTab?) -> Bool {
    guard let tab else { return false }
    return tab.sections.contains { section in
        if case let .list(_, _, entries, _) = section { return !entries.isEmpty }
        return false
    }
}

/// The four category tabs (always, possibly empty), then Starred while anything is starred. `keepStarred`
/// keeps an open Starred tab after its last star goes, so the page does not vanish under the reader. Empty
/// sections are omitted.
public func getDeckTabs(
    entries: [LibraryEntry] = [],
    groups: [GroupRecord] = [],
    keepStarred: Bool = false
) -> [DeckTab] {
    let topics = getTopics(entries: entries, groups: groups)
    let unplacedTranslations = entries.filter { $0.card.type == .phrase && $0.occurrence?.groupId == nil }
    let unplacedWords = entries.filter { $0.card.type == .word && $0.wordPlacement == nil }
    let unplacedChunks = entries.filter { $0.card.type == .chunk }

    let sectionsByCategory: [CategoryKey: [DeckTabSection]] = [
        .words: topics.flatMap { topic in
            topic.words.map { family in
                DeckTabSection.list(key: "family:\(family.id)", title: family.title, entries: family.entries, region: "family:\(family.id)")
            }
        } + [
            .list(key: "words", title: "Saved words", entries: unplacedWords, region: "words"),
            .list(key: "chunks", title: "Saved chunks", entries: unplacedChunks, region: "chunks"),
        ],
        .phrases: topics.map { topic in
            DeckTabSection.list(key: "topic:\(topic.groupId)", title: topic.title, entries: topic.thingsToSay, region: "thingsToSay:\(topic.groupId)")
        } + [
            .list(key: "translations", title: "Translations", entries: unplacedTranslations, region: "translations"),
        ],
        .exchanges: topics.flatMap { topic in
            topic.likelyExchanges.map { exchange in
                DeckTabSection.exchange(
                    key: "exchange:\(exchange.id)",
                    title: exchange.title,
                    groupId: topic.groupId,
                    exchangeId: exchange.id,
                    deckId: topic.deckId,
                    starredAt: exchange.starredAt,
                    turns: exchange.turns
                )
            }
        },
        .conversation: topics.map { topic in
            DeckTabSection.conversation(
                key: "conversation:\(topic.groupId)",
                title: topic.title,
                groupId: topic.groupId,
                deckId: topic.deckId,
                starredAt: topic.conversationStarredAt,
                entries: topic.exampleConversation,
                region: "exampleConversation:\(topic.groupId)"
            )
        },
    ]

    var tabs = categories.map { info in
        DeckTab(
            key: TabKey(info.key),
            title: info.title,
            empty: info.empty,
            sections: (sectionsByCategory[info.key] ?? []).filter { !$0.isEmpty }
        )
    }

    let starred = starredEntries(entries)
    let starredExchanges: [DeckTabSection] = topics.flatMap { topic in
        topic.likelyExchanges
            .filter { $0.starredAt != nil && !$0.turns.isEmpty }
            .map { exchange in
                DeckTabSection.exchange(
                    key: "starred:exchange:\(exchange.id)",
                    title: exchange.title,
                    groupId: topic.groupId,
                    exchangeId: exchange.id,
                    deckId: topic.deckId,
                    starredAt: exchange.starredAt,
                    turns: exchange.turns
                )
            }
    }
    let starredConversations: [DeckTabSection] = topics
        .filter { $0.conversationStarredAt != nil && !$0.exampleConversation.isEmpty }
        .map { topic in
            DeckTabSection.conversation(
                key: "starred:conversation:\(topic.groupId)",
                title: topic.title,
                groupId: topic.groupId,
                deckId: topic.deckId,
                starredAt: topic.conversationStarredAt,
                entries: topic.exampleConversation,
                region: nil
            )
        }
    let starredCardSections: [DeckTabSection] = [
        .list(key: "starred:words", title: "Words", entries: starred.filter { $0.card.type == .word }),
        .list(key: "starred:phrases", title: "Phrases", entries: starred.filter { $0.card.type != .word }),
    ].filter { !$0.isEmpty }

    let starredSections = starredCardSections + starredExchanges + starredConversations
    if !starredSections.isEmpty || keepStarred {
        tabs.append(DeckTab(key: .starred, title: "Starred", empty: "No starred cards.", sections: starredSections))
    }
    return tabs
}

/// Language-wide Starred cards view: four category tabs (Words, Phrases, Exchanges, Conversations) showing
/// only items starred in that language. Groups retain incoming deck-recency order.
public func getLanguageStarredTabs(entries: [LibraryEntry] = [], groups: [GroupRecord] = []) -> [DeckTab] {
    let topics = buildTopics(entries: entries, orderedGroups: groups)
    var seenCardIds = Set<String>()
    let uniqueStarred = entries.filter { entry in
        guard entry.membership?.starredAt != nil else { return false }
        return seenCardIds.insert(entry.cardId).inserted
    }

    let starredWords = uniqueStarred.filter { $0.card.type == .word }
    let starredChunks = uniqueStarred.filter { $0.card.type == .chunk }
    let starredPhrases = uniqueStarred.filter { $0.card.type == .phrase }
    var placedWordIds = Set<String>()
    var placedPhraseIds = Set<String>()

    var wordSections: [DeckTabSection] = []
    for topic in topics {
        for family in topic.words {
            let familyStarred = starredWords.filter {
                $0.wordPlacement?.groupId == topic.groupId && $0.wordPlacement?.familyId == family.id
            }
            for entry in familyStarred { placedWordIds.insert(entry.cardId) }
            wordSections.append(.list(key: "family:\(family.id)", title: family.title, entries: familyStarred))
        }
    }
    wordSections.append(.list(key: "words", title: "Saved words", entries: starredWords.filter { !placedWordIds.contains($0.cardId) }))
    wordSections.append(.list(key: "chunks", title: "Saved chunks", entries: starredChunks))

    var phraseSections: [DeckTabSection] = []
    for topic in topics {
        let topicStarred = starredPhrases.filter { $0.occurrence?.groupId == topic.groupId }
        for entry in topicStarred { placedPhraseIds.insert(entry.cardId) }
        phraseSections.append(.list(key: "topic:\(topic.groupId)", title: topic.title, entries: topicStarred))
    }
    phraseSections.append(.list(key: "translations", title: "Translations", entries: starredPhrases.filter { !placedPhraseIds.contains($0.cardId) }))

    let exchangeSections: [DeckTabSection] = topics.flatMap { topic in
        topic.likelyExchanges
            .filter { $0.starredAt != nil }
            .map { exchange in
                DeckTabSection.exchange(
                    key: "exchange:\(exchange.id)",
                    title: exchange.title,
                    groupId: topic.groupId,
                    exchangeId: exchange.id,
                    deckId: topic.deckId,
                    starredAt: exchange.starredAt,
                    turns: exchange.turns
                )
            }
    }

    let conversationSections: [DeckTabSection] = topics
        .filter { $0.conversationStarredAt != nil }
        .map { topic in
            DeckTabSection.conversation(
                key: "conversation:\(topic.groupId)",
                title: topic.title,
                groupId: topic.groupId,
                deckId: topic.deckId,
                starredAt: topic.conversationStarredAt,
                entries: topic.exampleConversation
            )
        }

    let sectionsByCategory: [CategoryKey: [DeckTabSection]] = [
        .words: wordSections,
        .phrases: phraseSections,
        .exchanges: exchangeSections,
        .conversation: conversationSections,
    ]

    return languageStarredCategories.map { info in
        DeckTab(
            key: TabKey(info.key),
            title: info.title,
            empty: info.empty,
            sections: (sectionsByCategory[info.key] ?? []).filter { !$0.isEmpty }
        )
    }
}

/// The requested tab while this phrasebook has it; Starred falls back to Words once its last star goes.
public func resolveTab(_ tabs: [DeckTab], requested: TabKey) -> TabKey {
    tabs.contains { $0.key == requested } ? requested : .words
}

/// The category tab that shows an entry in context.
public func entryTab(_ entry: LibraryEntry) -> CategoryKey {
    if entry.wordPlacement != nil || entry.card.type != .phrase { return .words }
    switch entry.occurrence?.section {
    case .likelyExchanges: return .exchanges
    case .exampleConversation: return .conversation
    case .thingsToSay, nil: return .phrases
    }
}

/// Topic and word-family label for a starred entry, e.g. "Ordering drinks · Drinks".
public func entryContextLabel(_ entry: LibraryEntry, topics: [Topic]) -> String {
    let groupId = entry.wordPlacement?.groupId ?? entry.occurrence?.groupId
    guard let topic = topics.first(where: { $0.groupId == groupId }) else {
        switch entry.card.type {
        case .chunk: return "Saved chunks"
        case .word: return "Saved words"
        case .phrase: return "Translations"
        }
    }
    if let familyId = entry.wordPlacement?.familyId,
       let family = topic.words.first(where: { $0.id == familyId })?.title {
        return "\(topic.title) · \(family)"
    }
    return topic.title
}
