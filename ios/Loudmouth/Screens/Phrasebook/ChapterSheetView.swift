import SwiftUI
import LoudmouthCore

/// A request to scroll the sheet's page to a section or row once that chapter shows.
struct ChapterFocusRequest: Equatable {
    let chapterKey: String
    let focus: ChapterFocus
    let token: Int
}

/// The chapter sheet (web `chapter-sheet.ts`): a modal surface inside the content pane with Back, the
/// chapter menu in its title, reorder controls, and the chapter body. Starred has Words/Phrases tabs
/// over a paging scroller; every other chapter is one vertical page with pinned section headings.
struct ChapterSheetView: View {
    let deck: Deck
    let chapter: DeckChapter
    let chapters: [DeckChapter]
    @Binding var starredTab: StarredTab
    let focusRequest: ChapterFocusRequest?
    let isEditing: Bool
    let isSaving: Bool
    let errorMessage: String?
    let bottomInset: CGFloat
    let onClose: () -> Void
    let onSelectChapter: (String) -> Void
    let onEnterEdit: () -> Void
    let onCancelEdit: () -> Void
    let onDone: () -> Void
    let onOpenInContext: (LibraryEntry) -> Void
    /// A reorder scope's keys in their new order.
    let onReorder: ([String]) -> Void

    private var isStarred: Bool {
        if case .starred = chapter { return true }
        return false
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Group {
                if isEditing && !isStarred {
                    ChapterReorderList(chapter: chapter, deck: deck, bottomInset: bottomInset, onReorder: onReorder)
                } else if case let .starred(entries) = chapter {
                    StarredPager(
                        entries: entries,
                        chapters: chapters,
                        deck: deck,
                        starredTab: $starredTab,
                        bottomInset: bottomInset,
                        onOpenInContext: onOpenInContext
                    )
                } else {
                    ChapterPage(chapter: chapter, deck: deck, focusRequest: focusRequest, bottomInset: bottomInset)
                        .id(chapter.key)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            if let errorMessage {
                Text(verbatim: errorMessage)
                    .font(PhrasebookStyle.body(15))
                    .foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.top, 10)
                    .padding(.bottom, 10 + bottomInset)
                    .background(Theme.bgSurface)
                    .overlay(alignment: .top) { Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1) }
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 4) {
            Button(action: onClose) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Theme.phrasebookAccent)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Back to phrasebook"))

            chapterMenu
                .frame(maxWidth: .infinity)

            tools
                .frame(minWidth: 44, alignment: .trailing)
        }
        .padding(.top, 16)
        .padding(.horizontal, 12)
        .frame(minHeight: 64)
    }

    /// Starred (only when stars exist) and categories while they have content, then collections;
    /// the current chapter is always listed and checked.
    private var menuChapters: [DeckChapter] {
        let listed: (DeckChapter) -> Bool = { candidate in
            if candidate.key == chapter.key { return true }
            switch candidate {
            case let .starred(entries): return !entries.isEmpty
            case let .category(category): return categoryCount(category) > 0
            default: return true
            }
        }
        let starred = chapters.filter { if case .starred = $0 { return true } else { return false } }
        let others = chapters.filter { if case .starred = $0 { return false } else { return true } }
        return (starred + others).filter(listed)
    }

    private var chapterMenu: some View {
        Menu {
            Picker(selection: Binding(get: { chapter.key }, set: { onSelectChapter($0) })) {
                ForEach(menuChapters) { item in
                    Text(verbatim: item.title).tag(item.key)
                }
            } label: {
                Text("Chapters")
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 4) {
                Text(verbatim: chapter.title)
                    .font(PhrasebookStyle.condensed(22, weight: .regular))
                    .foregroundStyle(Theme.textBody)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                Image(systemName: "chevron.down")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.phrasebookAccent)
                    .opacity(isEditing ? 0 : 1)
            }
            .padding(.horizontal, 6)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isEditing)
        .accessibilityLabel(Text(verbatim: "\(chapter.title), choose another chapter"))
    }

    @ViewBuilder private var tools: some View {
        if isEditing {
            HStack(spacing: 0) {
                Button(action: onCancelEdit) {
                    Text("Cancel")
                        .foregroundStyle(Theme.phrasebookAccent)
                        .padding(.horizontal, 8)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                Button(action: onDone) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(Theme.phrasebookAccent)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .disabled(isSaving)
                .accessibilityLabel(Text("Done"))
            }
        } else {
            Button(action: onEnterEdit) {
                Image(systemName: "pencil")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Theme.phrasebookAccent)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Reorder cards"))
            .opacity(isStarred ? 0 : 1)
            .disabled(isStarred)
            .accessibilityHidden(isStarred)
        }
    }
}

// MARK: - Category and collection page

/// One vertical page covering every topic's content for a category, or a collection's single list.
private struct ChapterPage: View {
    let chapter: DeckChapter
    let deck: Deck
    let focusRequest: ChapterFocusRequest?
    let bottomInset: CGFloat

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var flashID: String?
    @State private var flashGeneration = 0

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                    content
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 48 + bottomInset)
            }
            .scrollIndicators(.hidden)
            .ignoresSafeArea(.container, edges: .bottom)
            .onAppear { reveal(focusRequest, proxy: proxy) }
            .onChange(of: focusRequest) { _, request in reveal(request, proxy: proxy) }
        }
    }

    @ViewBuilder private var content: some View {
        switch chapter {
        case let .category(category):
            categoryContent(category)
        default:
            VStack(spacing: 8) {
                rows(chapter.entries, style: .chapter)
            }
            .padding(.top, 10)
        }
    }

    @ViewBuilder private func categoryContent(_ chapter: CategoryChapter) -> some View {
        let topics = chapter.topics
        switch chapter.category {
        case .words:
            if topics.allSatisfy({ $0.words.isEmpty }) {
                emptyMessage("No words in this phrasebook.")
            } else {
                ForEach(topics) { topic in
                    ForEach(topic.words) { family in
                        section(id: ChapterFocus.family(family.id).scrollID, title: family.title, context: topic.title) {
                            VStack(spacing: 8) {
                                rows(family.entries, style: .chapter)
                            }
                            if family.entries.isEmpty { emptyMessage("Nothing in this family yet.") }
                        }
                    }
                }
            }
        case .exchanges:
            if topics.allSatisfy({ $0.likelyExchanges.isEmpty }) {
                emptyMessage("No exchanges in this phrasebook.")
            } else {
                ForEach(topics) { topic in
                    ForEach(topic.likelyExchanges) { exchange in
                        let scrollID = ChapterFocus.exchange(exchange.id).scrollID
                        section(id: scrollID, title: exchange.title, context: topic.title) {
                            VStack(alignment: .leading, spacing: 8) {
                                if exchange.turns.isEmpty {
                                    emptyMessage("Nothing in this exchange yet.")
                                } else {
                                    ForEach(exchange.turns.indices, id: \.self) { index in
                                        turn(exchange.turns[index])
                                    }
                                }
                            }
                            .modifier(FlashOutline(isActive: flashID == scrollID))
                        }
                    }
                }
            }
        case .phrases:
            let withPhrases = topics.filter { !$0.thingsToSay.isEmpty }
            if withPhrases.isEmpty {
                emptyMessage("No key phrases in this phrasebook.")
            } else {
                ForEach(withPhrases) { topic in
                    section(id: ChapterFocus.topic(topic.groupId).scrollID, title: topic.title, context: nil) {
                        VStack(spacing: 12) {
                            rows(topic.thingsToSay, style: .keyPhrase)
                        }
                    }
                }
            }
        case .conversation:
            let withConversation = topics.filter { !$0.exampleConversation.isEmpty }
            if withConversation.isEmpty {
                emptyMessage("No conversation in this phrasebook.")
            } else {
                ForEach(withConversation) { topic in
                    section(id: ChapterFocus.topic(topic.groupId).scrollID, title: topic.title, context: nil) {
                        VStack(spacing: 8) {
                            ForEach(topic.exampleConversation) { entry in
                                let partner = entry.occurrence?.speaker == .partner
                                row(entry, style: partner ? .partnerLine : .chapter)
                                    .containerRelativeFrame(.horizontal) { length, _ in max(0, (length - 20) * 0.86) }
                                    .frame(maxWidth: .infinity, alignment: partner ? .trailing : .leading)
                            }
                        }
                    }
                }
            }
        }
    }

    /// A section headed by its group (family or exchange) with the topic beneath, or headed by its topic.
    /// A zero-height anchor before the section is the scroll target so the heading lands at the top.
    @ViewBuilder private func section<Content: View>(
        id: String,
        title: String,
        context: String?,
        @ViewBuilder content: () -> Content
    ) -> some View {
        Color.clear.frame(height: 0).id(id)
        Section {
            VStack(alignment: .leading, spacing: 8) {
                if let context {
                    Text(verbatim: context)
                        .textCase(.uppercase)
                        .font(PhrasebookStyle.condensed(12))
                        .tracking(0.24)
                        .foregroundStyle(Theme.fgCaption)
                        .lineLimit(1)
                        .padding(.top, -6)
                }
                content()
            }
            .padding(.bottom, 16)
        } header: {
            Text(verbatim: title)
                .textCase(.uppercase)
                .font(PhrasebookStyle.condensed(14))
                .foregroundStyle(Theme.phrasebookAccent)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.bgSurface)
                .padding(.horizontal, -10)
                .accessibilityAddTraits(.isHeader)
        }
    }

    /// One exchange turn: learner left on gray, partner right on white with a border; explicit
    /// response options inside the turn are separated by "or".
    private func turn(_ options: [LibraryEntry]) -> some View {
        let speaker = options.first?.occurrence?.speaker ?? .you
        let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        let label = "\(speaker == .you ? "You" : "Partner")\(options.count > 1 ? ", \(options.count) alternatives" : "")"
        return VStack(spacing: 0) {
            ForEach(options.indices, id: \.self) { index in
                if index > 0 { OptionSeparator() }
                row(options[index], style: .turn)
            }
        }
        .background(speaker == .you ? Theme.bgSubtle : Theme.bgSurface)
        .clipShape(shape)
        .overlay {
            if speaker == .partner { shape.strokeBorder(PhrasebookStyle.gray200, lineWidth: 1) }
        }
        .containerRelativeFrame(.horizontal) { length, _ in max(0, (length - 20) * 0.86) }
        .frame(maxWidth: .infinity, alignment: speaker == .you ? .leading : .trailing)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: label))
    }

    private func rows(_ entries: [LibraryEntry], style: CardRowStyle) -> some View {
        ForEach(entries) { entry in row(entry, style: style) }
    }

    private func row(_ entry: LibraryEntry, style: CardRowStyle) -> some View {
        let scrollID = ChapterFocus.entry(entry.key).scrollID
        return CardRowView(entry: entry, readingDisplay: deck.readingDisplay, deckId: deck.id, style: style)
            .modifier(FlashOutline(isActive: flashID == scrollID))
            .id(scrollID)
    }

    private func emptyMessage(_ message: String) -> some View {
        Text(message)
            .font(PhrasebookStyle.body(15))
            .lineSpacing(4)
            .foregroundStyle(Theme.textSecondary)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Scrolls to a section or row once laid out; exchanges and rows flash briefly.
    private func reveal(_ request: ChapterFocusRequest?, proxy: ScrollViewProxy) {
        guard let request, request.chapterKey == chapter.key else { return }
        let focus = request.focus
        Task { @MainActor in
            await Task.yield()
            if case .entry = focus {
                proxy.scrollTo(focus.scrollID, anchor: .center)
            } else {
                proxy.scrollTo(focus.scrollID, anchor: .top)
            }
            guard focus.flashes else { return }
            flashGeneration += 1
            let generation = flashGeneration
            flashID = focus.scrollID
            if reduceMotion {
                try? await Task.sleep(for: .milliseconds(1600))
                if flashGeneration == generation { flashID = nil }
            } else {
                try? await Task.sleep(for: .milliseconds(640))
                if flashGeneration == generation {
                    withAnimation(.easeOut(duration: 0.96)) { flashID = nil }
                }
            }
        }
    }
}

/// "or" between explicit response options inside one exchange turn.
private struct OptionSeparator: View {
    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1)
            Text("or")
                .textCase(.uppercase)
                .font(PhrasebookStyle.condensed(11))
                .foregroundStyle(PhrasebookStyle.gray400)
                .fixedSize()
            Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1)
        }
        .padding(.horizontal, 20)
    }
}

/// The brief 3 pt accent ring around a revealed exchange or row (web `.chapter-flash`).
private struct FlashOutline: ViewModifier {
    let isActive: Bool

    func body(content: Content) -> some View {
        content.overlay {
            RoundedRectangle(cornerRadius: 23, style: .continuous)
                .strokeBorder(Theme.phrasebookAccent, lineWidth: 3)
                .padding(-3)
                .opacity(isActive ? 1 : 0)
                .allowsHitTesting(false)
        }
    }
}

// MARK: - Starred

/// Words and Phrases tabs over a horizontally paging scroller; the tab follows taps and swipes.
private struct StarredPager: View {
    let entries: [LibraryEntry]
    let chapters: [DeckChapter]
    let deck: Deck
    @Binding var starredTab: StarredTab
    let bottomInset: CGFloat
    let onOpenInContext: (LibraryEntry) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(starredTabs, id: \.key) { tab in
                    tabButton(tab)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 16)
            .overlay(alignment: .bottom) { Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1) }

            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack(spacing: 0) {
                        ForEach(starredTabs, id: \.key) { tab in
                            page(tab.key)
                                .containerRelativeFrame([.horizontal, .vertical])
                                .id(tab.key)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollIndicators(.hidden)
                .ignoresSafeArea(.container, edges: .bottom)
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: Binding<StarredTab?>(
                    get: { starredTab },
                    set: { if let tab = $0, tab != starredTab { starredTab = tab } }
                ))
                .onAppear { proxy.scrollTo(starredTab) }
            }
        }
    }

    private func tabButton(_ tab: StarredTabInfo) -> some View {
        let selected = tab.key == starredTab
        return Button {
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { starredTab = tab.key }
        } label: {
            Text(verbatim: tab.label)
                .textCase(.uppercase)
                .font(PhrasebookStyle.condensed(14))
                .foregroundStyle(selected ? Theme.phrasebookAccent : Theme.fgCaption)
                .padding(.vertical, 10)
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .overlay(alignment: .bottom) {
                    Rectangle().fill(selected ? Theme.phrasebookAccent : Color.clear).frame(height: 2)
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func page(_ tab: StarredTab) -> some View {
        let words = tab == .words
        let items = entries.filter { ($0.card.type == .word) == words }
        return ScrollView(.vertical) {
            if items.isEmpty {
                Text(words ? "No starred words." : "No starred phrases.")
                    .font(PhrasebookStyle.body(15))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
            } else {
                LazyVStack(alignment: .leading, spacing: words ? 8 : 12) {
                    ForEach(items) { entry in
                        item(entry, style: words ? .chapter : .keyPhrase)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 10)
                .padding(.bottom, 48 + bottomInset)
            }
        }
        .scrollIndicators(.hidden)
        .ignoresSafeArea(.container, edges: .bottom)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: words ? "Words" : "Phrases"))
    }

    private func item(_ entry: LibraryEntry, style: CardRowStyle) -> some View {
        let context = PhrasebookStyle.entryContextLabel(entry, chapters: chapters)
        return VStack(alignment: .leading, spacing: 0) {
            if !context.isEmpty {
                Text(verbatim: context)
                    .textCase(.uppercase)
                    .font(PhrasebookStyle.condensed(12))
                    .tracking(0.24)
                    .foregroundStyle(Theme.fgCaption)
                    .lineLimit(1)
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
            }
            CardRowView(entry: entry, readingDisplay: deck.readingDisplay, deckId: deck.id, style: style)
            Button { onOpenInContext(entry) } label: {
                Text("In context ›")
                    .textCase(.uppercase)
                    .font(PhrasebookStyle.condensed(13))
                    .foregroundStyle(Theme.phrasebookAccent2)
                    .padding(.horizontal, 8)
                    .frame(minHeight: 36)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.top, 2)
        }
    }
}

// MARK: - Reorder

/// Reorder mode: each section-local scope (a topic's Key phrases or Conversation, one exchange turn's
/// options, one word family, or a collection) is its own drag-to-reorder list.
private struct ChapterReorderList: View {
    let chapter: DeckChapter
    let deck: Deck
    let bottomInset: CGFloat
    let onReorder: ([String]) -> Void

    private struct Scope: Identifiable {
        let id: String
        let title: String
        let subtitle: String?
        let entries: [LibraryEntry]
    }

    private var scopes: [Scope] {
        switch chapter {
        case let .category(category):
            switch category.category {
            case .words:
                return category.topics.flatMap { topic in
                    topic.words.map { Scope(id: "family:\($0.id)", title: $0.title, subtitle: topic.title, entries: $0.entries) }
                }
            case .exchanges:
                return category.topics.flatMap { topic in
                    topic.likelyExchanges.flatMap { exchange in
                        exchange.turns.enumerated().map { index, options in
                            let speaker = options.first?.occurrence?.speaker == .partner ? "Partner" : "You"
                            let turnIndex = options.first?.occurrence?.turnIndex ?? index
                            return Scope(
                                id: "exchange:\(exchange.id):\(turnIndex)",
                                title: exchange.title,
                                subtitle: "\(topic.title) · \(speaker)",
                                entries: options
                            )
                        }
                    }
                }
            case .phrases:
                return category.topics.map { Scope(id: "thingsToSay:\($0.groupId)", title: $0.title, subtitle: nil, entries: $0.thingsToSay) }
            case .conversation:
                return category.topics.map {
                    Scope(id: "exampleConversation:\($0.groupId)", title: $0.title, subtitle: nil, entries: $0.exampleConversation)
                }
            }
        default:
            return [Scope(id: chapter.key, title: chapter.title, subtitle: nil, entries: chapter.entries)]
        }
    }

    var body: some View {
        List {
            ForEach(scopes.filter { !$0.entries.isEmpty }) { scope in
                Section {
                    ForEach(scope.entries) { entry in
                        CardRowView(entry: entry, readingDisplay: deck.readingDisplay, deckId: deck.id, style: .chapter, isEditing: true)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 4, leading: 10, bottom: 4, trailing: 10))
                    }
                    .onMove { source, destination in
                        var keys = scope.entries.map(\.key)
                        keys.move(fromOffsets: source, toOffset: destination)
                        onReorder(keys)
                    }
                } header: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: scope.title)
                            .font(PhrasebookStyle.condensed(14))
                            .foregroundStyle(Theme.phrasebookAccent)
                        if let subtitle = scope.subtitle {
                            Text(verbatim: subtitle)
                                .font(PhrasebookStyle.condensed(12))
                                .foregroundStyle(Theme.fgCaption)
                        }
                    }
                    .textCase(.uppercase)
                }
            }
        }
        .listStyle(.plain)
        .ignoresSafeArea(.container, edges: .bottom)
        .contentMargins(.bottom, 48 + bottomInset, for: .scrollContent)
        #if os(iOS)
        .environment(\.editMode, .constant(.active))
        #endif
    }
}
