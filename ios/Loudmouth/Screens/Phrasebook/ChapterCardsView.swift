import SwiftUI
import LoudmouthCore

/// A section the chapter sheet scrolls to when it opens (web `data-focus`), or a row revealed by
/// **In context ›**. Exchanges and rows also flash briefly.
enum ChapterFocus: Hashable {
    case family(String)
    case topic(String)
    case exchange(String)
    case entry(String)

    /// The scroll ID of the section or row in the sheet.
    var scrollID: String {
        switch self {
        case let .family(id): "family:\(id)"
        case let .topic(id): "topic:\(id)"
        case let .exchange(id): "exchange:\(id)"
        case let .entry(key): "entry:\(key)"
        }
    }

    var flashes: Bool {
        switch self {
        case .exchange, .entry: true
        case .family, .topic: false
        }
    }
}

/// Where a landing card opens the chapter sheet: chapter, optional Starred tab, optional section to reveal.
struct ChapterOpenTarget: Hashable {
    var chapterKey: String
    var tab: StarredTab? = nil
    var focus: ChapterFocus? = nil
}

/// The phrasebook landing (web `renderStarredSlot` + `renderChapterList`): Starred when it has stars,
/// one card per category with content, then the supplemental collections.
struct PhrasebookLanding: View {
    let chapters: [DeckChapter]
    let onOpen: (ChapterOpenTarget) -> Void

    var body: some View {
        VStack(spacing: 12) {
            if let starred = starredEntries, !starred.isEmpty {
                ChapterCard(
                    style: .starred,
                    target: ChapterOpenTarget(chapterKey: starredChapterKey),
                    marker: .symbol("star.fill"),
                    name: "Starred",
                    count: "\(starred.count)",
                    groups: starredGroups(starred),
                    onOpen: onOpen
                )
            }
            ForEach(chapters) { chapter in
                switch chapter {
                case let .category(category):
                    categoryCard(category)
                case .translations, .words, .chunks:
                    collectionCard(chapter)
                case .starred:
                    EmptyView()
                }
            }
        }
        .padding(10)
    }

    private var starredEntries: [LibraryEntry]? {
        for chapter in chapters {
            if case let .starred(entries) = chapter { return entries }
        }
        return nil
    }

    private var topics: [Topic] {
        for chapter in chapters {
            if case let .category(category) = chapter { return category.topics }
        }
        return []
    }

    // MARK: Starred (web `renderStarredCard`)

    private func starredGroups(_ starred: [LibraryEntry]) -> [DeckGroupModel] {
        var familyTitles: [String: String] = [:]
        for topic in topics {
            for family in topic.words where familyTitles[family.id] == nil { familyTitles[family.id] = family.title }
        }
        var families: [(title: String, entries: [LibraryEntry])] = []
        for word in starred where word.card.type == .word {
            let familyTitle = word.wordPlacement.flatMap { familyTitles[$0.familyId] } ?? ""
            let title = familyTitle.isEmpty ? "Words" : familyTitle
            if let index = families.firstIndex(where: { $0.title == title }) {
                families[index].entries.append(word)
            } else {
                families.append((title, [word]))
            }
        }
        let phrases = starred.filter { $0.card.type != .word }
        let words = DeckGroupModel(id: "starred-words", label: "Starred words", cards: families.map { family in
            DeckCardModel(
                id: "starred-words:\(family.title)",
                target: ChapterOpenTarget(chapterKey: starredChapterKey, tab: .words),
                heading: family.title,
                content: .standard(first: family.entries.first),
                foot: PhrasebookStyle.plural(family.entries.count, "word")
            )
        })
        let phraseGroup = DeckGroupModel(id: "starred-phrases", label: "Starred phrases", cards: phrases.isEmpty ? [] : [
            DeckCardModel(
                id: "starred-phrases",
                target: ChapterOpenTarget(chapterKey: starredChapterKey, tab: .phrases),
                heading: "Phrases",
                content: .standard(first: phrases.first),
                foot: PhrasebookStyle.plural(phrases.count, "phrase")
            ),
        ])
        return [words, phraseGroup]
    }

    // MARK: Categories (web `renderCategoryCard`)

    @ViewBuilder private func categoryCard(_ chapter: CategoryChapter) -> some View {
        let count = categoryCount(chapter)
        if count > 0, let meta = categories.first(where: { $0.key == chapter.category }) {
            ChapterCard(
                style: .category,
                target: ChapterOpenTarget(chapterKey: chapter.key),
                marker: .glyph(meta.glyph),
                name: meta.title,
                count: PhrasebookStyle.plural(count, meta.unit),
                groups: categoryGroups(chapter),
                onOpen: onOpen
            )
        }
    }

    private func categoryGroups(_ chapter: CategoryChapter) -> [DeckGroupModel] {
        let key = chapter.key
        switch chapter.category {
        case .words:
            return chapter.topics.map { topic in
                DeckGroupModel(id: topic.groupId, label: topic.title, cards: topic.words.filter { !$0.entries.isEmpty }.map { family in
                    DeckCardModel(
                        id: "family:\(family.id)",
                        target: ChapterOpenTarget(chapterKey: key, focus: .family(family.id)),
                        heading: family.title,
                        content: .standard(first: family.entries.first),
                        foot: PhrasebookStyle.plural(family.entries.count, "word")
                    )
                })
            }
        case .exchanges:
            return chapter.topics.map { topic in
                DeckGroupModel(id: topic.groupId, label: topic.title, cards: topic.likelyExchanges.filter { !$0.turns.isEmpty }.map { exchange in
                    DeckCardModel(
                        id: "exchange:\(exchange.id)",
                        target: ChapterOpenTarget(chapterKey: key, focus: .exchange(exchange.id)),
                        heading: exchange.title,
                        content: .standard(first: exchange.turns.first?.first),
                        foot: PhrasebookStyle.plural(exchange.turns.count, "line")
                    )
                })
            }
        case .phrases:
            return [DeckGroupModel(id: "phrases", label: "Key phrases by topic", cards: chapter.topics.filter { !$0.thingsToSay.isEmpty }.map { topic in
                DeckCardModel(
                    id: "topic:\(topic.groupId)",
                    target: ChapterOpenTarget(chapterKey: key, focus: .topic(topic.groupId)),
                    heading: topic.title,
                    content: .standard(first: topic.thingsToSay.first),
                    foot: PhrasebookStyle.plural(topic.thingsToSay.count, "phrase")
                )
            })]
        case .conversation:
            return [DeckGroupModel(id: "conversation", label: "Conversations by topic", cards: chapter.topics.filter { !$0.exampleConversation.isEmpty }.map { topic in
                DeckCardModel(
                    id: "topic:\(topic.groupId)",
                    target: ChapterOpenTarget(chapterKey: key, focus: .topic(topic.groupId)),
                    heading: topic.title,
                    content: .conversation(lines: Array(topic.exampleConversation.prefix(3))),
                    foot: PhrasebookStyle.plural(topic.exampleConversation.count, "line")
                )
            })]
        }
    }

    // MARK: Collections (web `renderCollectionCard`)

    private func collectionCard(_ chapter: DeckChapter) -> some View {
        let unit: String
        switch chapter {
        case .translations: unit = "phrase"
        case .words: unit = "word"
        default: unit = "chunk"
        }
        let target = ChapterOpenTarget(chapterKey: chapter.key)
        return ChapterCard(
            style: .category,
            target: target,
            marker: .symbol("square.stack"),
            name: chapter.title,
            count: nil,
            groups: [DeckGroupModel(id: chapter.key, label: chapter.title, cards: [
                DeckCardModel(
                    id: chapter.key,
                    target: target,
                    heading: chapter.title,
                    content: .standard(first: chapter.entries.first),
                    foot: PhrasebookStyle.plural(chapter.entries.count, unit)
                ),
            ])],
            onOpen: onOpen
        )
    }
}

// MARK: - Card models

struct DeckCardModel: Identifiable {
    enum Content {
        /// Heading, the first item with its English, and a count.
        case standard(first: LibraryEntry?)
        /// The first lines as speaker-aligned bubbles.
        case conversation(lines: [LibraryEntry])
    }

    let id: String
    let target: ChapterOpenTarget
    let heading: String
    let content: Content
    let foot: String
}

/// Joined deck cards sharing one rounded group; an empty group renders nothing.
struct DeckGroupModel: Identifiable {
    let id: String
    let label: String
    let cards: [DeckCardModel]
}

// MARK: - Chapter card

private struct ChapterCard: View {
    enum Style { case category, starred }
    enum Marker {
        case glyph(String)
        case symbol(String)
    }

    let style: Style
    let target: ChapterOpenTarget
    let marker: Marker
    let name: String
    /// Shown after the name as "· 3 groups"; collections have none.
    let count: String?
    let groups: [DeckGroupModel]
    let onOpen: (ChapterOpenTarget) -> Void

    private var lineColor: Color { style == .starred ? Theme.phrasebookStarLine : PhrasebookStyle.gray200 }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            row
        }
        .padding(.top, 4)
        .padding(.horizontal, 10)
        .padding(.bottom, 14)
        .background(style == .starred ? Theme.phrasebookStarBg : Theme.bgSubtle, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private var header: some View {
        Button { onOpen(target) } label: {
            HStack(spacing: 12) {
                markerView
                    .frame(minWidth: 30)
                    .foregroundStyle(Theme.phrasebookAccent)
                    .accessibilityHidden(true)
                nameText
                    .font(PhrasebookStyle.body(18, weight: .semibold))
                    .foregroundStyle(Theme.textBody)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("Open")
                    .textCase(.uppercase)
                    .font(PhrasebookStyle.condensed(12))
                    .foregroundStyle(Theme.phrasebookAccent)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 30)
                    .background(Theme.phrasebookAccentWash, in: Capsule())
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 4)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var markerView: some View {
        switch marker {
        case let .glyph(glyph):
            Text(verbatim: glyph).font(Theme.headingFont(size: 24))
        case let .symbol(name):
            Image(systemName: name).font(.system(size: 20, weight: .semibold))
        }
    }

    private var nameText: Text {
        guard let count else { return Text(verbatim: name) }
        return Text(verbatim: name)
            + Text(verbatim: " · \(count)").fontWeight(.regular).foregroundColor(Theme.fgCaption)
    }

    /// One horizontally snapping row of deck cards; groups are joined cards inside one rounded border.
    private var row: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 0) {
                ForEach(Array(visibleGroups.enumerated()), id: \.element.id) { groupIndex, group in
                    ForEach(Array(group.cards.enumerated()), id: \.element.id) { index, card in
                        DeckCardView(
                            card: card,
                            isFirst: index == 0,
                            isLast: index == group.cards.count - 1,
                            lineColor: lineColor,
                            onOpen: onOpen
                        )
                        .padding(.leading, index == 0 ? (groupIndex == 0 ? 0 : 8) : -1)
                    }
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, 10, for: .scrollContent)
        .padding(.horizontal, -10)
        .padding(.top, 4)
        .padding(.bottom, 12)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: style == .starred ? "Starred collections" : name))
    }

    private var visibleGroups: [DeckGroupModel] { groups.filter { !$0.cards.isEmpty } }
}

private struct DeckCardView: View {
    let card: DeckCardModel
    let isFirst: Bool
    let isLast: Bool
    let lineColor: Color
    let onOpen: (ChapterOpenTarget) -> Void

    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: isFirst ? 16 : 0,
            bottomLeadingRadius: isFirst ? 16 : 0,
            bottomTrailingRadius: isLast ? 16 : 0,
            topTrailingRadius: isLast ? 16 : 0,
            style: .continuous
        )
    }

    var body: some View {
        Button { onOpen(card.target) } label: {
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: card.heading)
                    .textCase(.uppercase)
                    .font(PhrasebookStyle.condensed(14))
                    .foregroundStyle(Theme.phrasebookAccent)
                    .lineLimit(1)
                content
                Spacer(minLength: 0)
                Text(verbatim: card.foot)
                    .font(PhrasebookStyle.condensed(12))
                    .foregroundStyle(Theme.fgCaption)
                    .lineLimit(1)
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 168, maxHeight: .infinity, alignment: .topLeading)
            .background(Theme.bgSurface, in: shape)
            .overlay(shape.strokeBorder(lineColor, lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .containerRelativeFrame(.horizontal) { length, _ in min(196, length * 0.62) }
    }

    @ViewBuilder private var content: some View {
        switch card.content {
        case let .standard(first):
            if let first {
                Text(verbatim: first.card.text)
                    .font(PhrasebookStyle.body(22))
                    .foregroundStyle(Theme.textBody)
                    .lineLimit(1)
                Text(verbatim: first.card.translation)
                    .font(PhrasebookStyle.body(15))
                    .foregroundStyle(Theme.fgCaption)
                    .lineLimit(3)
            }
        case let .conversation(lines):
            ForEach(lines) { line in
                let partner = line.occurrence?.speaker == .partner
                Text(verbatim: line.card.text)
                    .font(PhrasebookStyle.body(14))
                    .foregroundStyle(Theme.textBody)
                    .lineLimit(1)
                    .padding(.vertical, 5)
                    .padding(.horizontal, 9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(partner ? Theme.bgSurface : Theme.bgSubtle, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay {
                        if partner {
                            RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(PhrasebookStyle.gray200, lineWidth: 1)
                        }
                    }
                    .padding(partner ? .leading : .trailing, 20)
            }
        }
    }
}
