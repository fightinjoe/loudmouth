// Phrasebook view model, ported from `web/app/src/js/phrasebook-chapters.ts`. Content is organized by
// category: each category chapter gathers every topic's Words, Key phrases, Exchanges or Conversation.
// Unplaced collections and Starred follow the same chapter shape.

public let starredChapterKey = "starred"

public enum CategoryKey: String, CaseIterable, Hashable, Sendable {
    case words, phrases, exchanges, conversation
}

public enum StarredTab: String, CaseIterable, Hashable, Sendable {
    case words, phrases
}

public struct CategoryInfo: Hashable, Sendable {
    public let key: CategoryKey
    public let title: String
    public let glyph: String
    /// What one landing card of this category counts (“3 groups”).
    public let unit: String
}

public let categories: [CategoryInfo] = [
    CategoryInfo(key: .words, title: "Words", glyph: "Aa", unit: "group"),
    CategoryInfo(key: .phrases, title: "Key phrases", glyph: "“", unit: "topic"),
    CategoryInfo(key: .exchanges, title: "Exchanges", glyph: "⇆", unit: "exchange"),
    CategoryInfo(key: .conversation, title: "Conversation", glyph: "…", unit: "topic"),
]

public struct StarredTabInfo: Hashable, Sendable {
    public let key: StarredTab
    public let label: String
}

public let starredTabs: [StarredTabInfo] = [
    StarredTabInfo(key: .words, label: "Words"),
    StarredTabInfo(key: .phrases, label: "Phrases"),
]

public struct TopicExchange: Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    /// Response options per turn, in turn order (turns without surviving options are omitted).
    public var turns: [[LibraryEntry]]
}

public struct TopicWordFamily: Hashable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var entries: [LibraryEntry]
}

/// One Group's content; topics are identified by Group ID, never their possibly duplicated titles.
public struct Topic: Hashable, Sendable, Identifiable {
    public var groupId: String
    public var title: String
    public var thingsToSay: [LibraryEntry]
    public var likelyExchanges: [TopicExchange]
    public var words: [TopicWordFamily]
    public var exampleConversation: [LibraryEntry]

    public var id: String { groupId }
}

public struct CategoryChapter: Hashable, Sendable {
    public var category: CategoryKey
    public var title: String
    public var topics: [Topic]

    public var key: String { categoryChapterKey(category) }
}

public enum DeckChapter: Hashable, Sendable, Identifiable {
    case category(CategoryChapter)
    /// Group-less Phrase occurrences.
    case translations([LibraryEntry])
    /// Words without a topic placement.
    case words([LibraryEntry])
    case chunks([LibraryEntry])
    case starred([LibraryEntry])

    public var key: String {
        switch self {
        case let .category(chapter): chapter.key
        case .translations: "translations"
        case .words: "words"
        case .chunks: "chunks"
        case .starred: starredChapterKey
        }
    }

    public var id: String { key }

    public var title: String {
        switch self {
        case let .category(chapter): chapter.title
        case .translations: "Translations"
        case .words: "Words"
        case .chunks: "Chunks"
        case .starred: "Starred"
        }
    }

    /// A collection chapter's entries; empty for a category chapter (whose content is in its topics).
    public var entries: [LibraryEntry] {
        switch self {
        case .category: []
        case let .translations(entries), let .words(entries), let .chunks(entries), let .starred(entries): entries
        }
    }
}

public func categoryChapterKey(_ category: CategoryKey) -> String {
    "category:\(category.rawValue)"
}

/// Topics in stored Group order, each with its four sections.
public func getTopics(entries: [LibraryEntry] = [], groups: [GroupRecord] = []) -> [Topic] {
    let phrases = entries.filter { $0.card.type == .phrase }
    return groups.sorted { ($0.position, $0.id) < ($1.position, $1.id) }.map { group in
        Topic(
            groupId: group.id,
            title: group.title,
            thingsToSay: phrases.filter { $0.occurrence?.groupId == group.id && $0.occurrence?.section == .thingsToSay },
            likelyExchanges: stableSortedByPosition(group.exchanges).map { exchange in
                let exchangeEntries = phrases.filter {
                    $0.occurrence?.groupId == group.id && $0.occurrence?.exchangeId == exchange.id
                }
                let turnIndexes = Set(exchangeEntries.compactMap { $0.occurrence?.turnIndex }).sorted()
                return TopicExchange(
                    id: exchange.id, title: exchange.title,
                    turns: turnIndexes.map { turnIndex in exchangeEntries.filter { $0.occurrence?.turnIndex == turnIndex } }
                )
            },
            words: stableSortedByPosition(group.wordFamilies).map { family in
                TopicWordFamily(
                    id: family.id, title: family.title,
                    entries: entries.filter { $0.wordPlacement?.groupId == group.id && $0.wordPlacement?.familyId == family.id }
                )
            },
            exampleConversation: phrases.filter {
                $0.occurrence?.groupId == group.id && $0.occurrence?.section == .exampleConversation
            }
        )
    }
}

private func stableSortedByPosition(_ items: [TitledPosition]) -> [TitledPosition] {
    items.enumerated().sorted { ($0.element.position, $0.offset) < ($1.element.position, $1.offset) }.map(\.element)
}

/// Four category chapters (always), non-empty unplaced collections, then Starred.
public func getDeckChapters(entries: [LibraryEntry] = [], groups: [GroupRecord] = []) -> [DeckChapter] {
    let topics = getTopics(entries: entries, groups: groups)
    var chapters = categories.map { DeckChapter.category(CategoryChapter(category: $0.key, title: $0.title, topics: topics)) }
    let phrases = entries.filter { $0.card.type == .phrase }
    let translations = phrases.filter { $0.occurrence?.groupId == nil }
    let words = entries.filter { $0.card.type == .word && $0.wordPlacement == nil }
    let chunks = entries.filter { $0.card.type == .chunk }
    if !translations.isEmpty { chapters.append(.translations(translations)) }
    if !words.isEmpty { chapters.append(.words(words)) }
    if !chunks.isEmpty { chapters.append(.chunks(chunks)) }
    var seenMemberships = Set<MembershipKey>()
    let starred = entries.filter { entry in
        guard let membership = entry.membership, membership.starredAt != nil else { return false }
        return seenMemberships.insert(membership.key).inserted
    }
    chapters.append(.starred(starred))
    return chapters
}

/// How many landing cards a category has: word families and exchanges with content, or topics with Key
/// phrases or Conversation. Zero hides the category.
public func categoryCount(_ chapter: CategoryChapter) -> Int {
    switch chapter.category {
    case .words:
        chapter.topics.reduce(0) { $0 + $1.words.filter { !$0.entries.isEmpty }.count }
    case .exchanges:
        chapter.topics.reduce(0) { $0 + $1.likelyExchanges.filter { !$0.turns.isEmpty }.count }
    case .phrases:
        chapter.topics.filter { !$0.thingsToSay.isEmpty }.count
    case .conversation:
        chapter.topics.filter { !$0.exampleConversation.isEmpty }.count
    }
}

/// Returns the key while it still names a chapter. Categories and Starred stay valid when empty so an open
/// sheet does not vanish mid-edit.
public func normalizeChapterKey(entries: [LibraryEntry], groups: [GroupRecord], requestedKey: String?) -> String? {
    guard let requestedKey else { return nil }
    return getDeckChapters(entries: entries, groups: groups).first { $0.key == requestedKey }?.key
}

/// The chapter that shows an entry in context: its category, or its unplaced collection.
public func entryChapterKey(_ entry: LibraryEntry) -> String {
    if entry.wordPlacement != nil { return categoryChapterKey(.words) }
    if let occurrence = entry.occurrence, occurrence.groupId != nil {
        switch occurrence.section {
        case .likelyExchanges: return categoryChapterKey(.exchanges)
        case .exampleConversation: return categoryChapterKey(.conversation)
        case .thingsToSay, nil: return categoryChapterKey(.phrases)
        }
    }
    switch entry.card.type {
    case .chunk: return "chunks"
    case .word: return "words"
    case .phrase: return "translations"
    }
}
