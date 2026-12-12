import SwiftUI
import LoudmouthCore

/// Group display state on a phrasebook tab (web `GroupState` in `content-pane.ts`).
/// First group on every tab starts in `.peek`; all later groups start `.collapsed`.
/// `.peek` is initial-only and cannot be toggled back into.
enum SectionDisplayState: Equatable {
    case peek, collapsed, expanded
}

/// A stored phrasebook (port of the web content pane for a stored deck): single vertically scrolling
/// page with hero artwork, tilted speech bubble, category tabs (**Words**, **Phrases**, **Exchanges**,
/// **Conversation**, plus conditional **Starred**), collapsible/peek section groups, group star & play
/// actions, "In context ›" jumps, and category-scoped reorder mode launched from Settings.
struct PhrasebookView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router

    /// Keeps an open Starred tab visible after its last star is removed until the learner leaves it.
    @State private var keepStarred = false
    /// Per-section display state, keyed by `"\(tabKey.rawValue)|\(section.key)"`.
    @State private var sectionStates: [String: SectionDisplayState]
    /// Detent header collapsed state, persisted per phrasebook in session state.
    @State private var headerCollapsed: Bool
    /// Highlighted entry key for 1.6 s after "In context ›".
    @State private var highlightedEntryKey: String?
    @State private var highlightTask: Task<Void, Never>?
    @State private var scrollTargetId: String?
    @State private var scrollTrigger = 0

    /// Reorder draft (every entry key in the phrasebook).
    @State private var editOrder: [String]?
    @State private var isSaving = false
    @State private var errorMessage: String?

    init(deckId: String) {
        self.deckId = deckId
        let saved = Preferences.sessionState?.reading
        if let saved, saved.deckId == deckId {
            _headerCollapsed = State(initialValue: saved.headerCollapsed == true)
            var restored: [String: SectionDisplayState] = [:]
            for (key, value) in saved.groupStates ?? [:] {
                if value == "expanded" { restored[key] = .expanded }
                else if value == "collapsed" { restored[key] = .collapsed }
            }
            _sectionStates = State(initialValue: restored)
        } else {
            _headerCollapsed = State(initialValue: false)
            _sectionStates = State(initialValue: [:])
        }
    }

    var body: some View {
        if let deck = library.graph.deck(id: deckId) {
            content(deck)
        } else {
            Theme.bgSurface.ignoresSafeArea()
        }
    }

    private func content(_ deck: Deck) -> some View {
        let palette = PhrasebookPalette.forIllustration(deck.illustration)
        let storedEntries = library.graph.entries(deckId: deckId)
        let entries = visibleEntries(storedEntries)
        let groups = library.graph.groups(deckId: deckId)
        let topics = getTopics(entries: entries, groups: groups)
        let tabs = getDeckTabs(entries: entries, groups: groups, keepStarred: keepStarred)
        let activeTabKey = resolveTab(tabs, requested: router.activeTab)
        let activeTab = tabs.first { $0.key == activeTabKey } ?? tabs[0]
        let starredTab = tabs.first { $0.key == .starred }
        let starredCount = starredTabCount(starredTab)
        let isEditing = router.isReordering && editOrder != nil && activeTabKey != .starred

        return PhrasebookReaderFrame(
            title: deck.name,
            lang: deck.lang,
            illustration: deck.illustration,
            tabs: tabs,
            activeTab: activeTabKey,
            starredCount: starredCount,
            isEditing: isEditing,
            isSaving: isSaving,
            initialCollapsed: headerCollapsed,
            onHeaderCollapsedChange: { collapsed in
                headerCollapsed = collapsed
                persistReadingState(tab: activeTabKey)
            },
            onSelectTab: { nextTab in
                TTSService.shared.stop()
                if nextTab != .starred { keepStarred = false }
                router.activeTab = nextTab
                persistReadingState(tab: nextTab)
            },
            onLibrary: { router.revealNavigation() },
            onSettings: { router.present(.settings(deckId: deckId)) },
            onCancelEdit: cancelEdit,
            onDoneEdit: saveOrder,
            scrollToId: scrollTargetId,
            scrollTrigger: scrollTrigger
        ) {
            VStack(alignment: .leading, spacing: 0) {
                if let errorMessage {
                    Text(verbatim: errorMessage)
                        .font(PhrasebookStyle.body(15))
                        .foregroundStyle(Theme.danger)
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                }

                if isEditing {
                    PhrasebookReorderView(
                        tab: activeTab,
                        readingDisplay: deck.readingDisplay,
                        onReorder: reorderScope
                    )
                } else {
                    PhrasebookTabContentView(
                        tab: activeTab,
                        topics: topics,
                        deckId: deck.id,
                        lang: deck.lang,
                        readingDisplay: deck.readingDisplay,
                        readOnly: false,
                        sectionState: { section, index in
                            stateFor(tab: activeTab.key, section: section, index: index)
                        },
                        onToggleSection: { section, index in
                            toggleSection(tab: activeTab.key, section: section, index: index)
                        },
                        onExpandSection: { section in
                            sectionStates[stateKey(activeTab.key, section.key)] = .expanded
                            persistReadingState(tab: activeTab.key)
                        },
                        onToggleExchangeStar: { groupId, exchangeId in
                            toggleExchangeStar(groupId: groupId, exchangeId: exchangeId, onStarredTab: activeTab.key == .starred)
                        },
                        onToggleConversationStar: { groupId in
                            toggleConversationStar(groupId: groupId, onStarredTab: activeTab.key == .starred)
                        },
                        onReview: {
                            guard hasReviewableStarred(starredTab) else { return }
                            router.present(.review(deckId: deckId))
                        },
                        onOpenInContext: { entry in
                            jumpInContext(entry: entry, entries: entries, groups: groups)
                        },
                        highlightedEntryKey: highlightedEntryKey
                    )
                }
            }
            .padding(.bottom, 48)
        }
        .environment(\.phrasebookPalette, palette)
        .environment(\.cardRowErrorHandler, CardRowErrorHandler { message in
            errorMessage = message
            if activeTabKey == .starred { keepStarred = true }
        })
        .onChange(of: router.isReordering) { _, reordering in
            if reordering {
                if activeTabKey == .starred {
                    router.exitReorderMode()
                } else if editOrder == nil {
                    editOrder = storedEntries.map(\.key)
                }
            } else {
                editOrder = nil
            }
        }
        .onChange(of: errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        .onDisappear {
            highlightTask?.cancel()
            highlightTask = nil
        }
    }

    // MARK: Section state

    private func stateKey(_ tab: TabKey, _ sectionKey: String) -> String {
        "\(tab.rawValue)|\(sectionKey)"
    }

    private func stateFor(tab: TabKey, section: DeckTabSection, index: Int) -> SectionDisplayState {
        if let stored = sectionStates[stateKey(tab, section.key)] { return stored }
        return index == 0 ? .peek : .collapsed
    }

    private func toggleSection(tab: TabKey, section: DeckTabSection, index: Int) {
        let current = stateFor(tab: tab, section: section, index: index)
        sectionStates[stateKey(tab, section.key)] = current == .expanded ? .collapsed : .expanded
        persistReadingState(tab: tab)
    }

    private func persistReadingState(tab: TabKey) {
        var encodedGroups: [String: String] = [:]
        for (key, value) in sectionStates {
            if value == .expanded { encodedGroups[key] = "expanded" }
            else if value == .collapsed { encodedGroups[key] = "collapsed" }
        }
        Preferences.updateSessionState { state in
            state.reading = ReadingSessionState(
                deckId: deckId,
                tab: tab,
                headerCollapsed: headerCollapsed ? true : nil,
                groupStates: encodedGroups.isEmpty ? nil : encodedGroups
            )
        }
    }

    // MARK: Group starring

    private func toggleExchangeStar(groupId: String, exchangeId: String, onStarredTab: Bool) {
        errorMessage = nil
        if onStarredTab { keepStarred = true }
        Task {
            do {
                _ = try await library.toggleExchangeStar(deckId: deckId, groupId: groupId, exchangeId: exchangeId)
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
        }
    }

    private func toggleConversationStar(groupId: String, onStarredTab: Bool) {
        errorMessage = nil
        if onStarredTab { keepStarred = true }
        Task {
            do {
                _ = try await library.toggleConversationStar(deckId: deckId, groupId: groupId)
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
        }
    }

    // MARK: In context jump

    private func jumpInContext(entry: LibraryEntry, entries: [LibraryEntry], groups: [GroupRecord]) {
        let targetCategory = entryTab(entry)
        let targetTabKey = TabKey(targetCategory)
        let targetTabs = getDeckTabs(entries: entries, groups: groups)
        if let targetTab = targetTabs.first(where: { $0.key == targetTabKey }),
           let targetSection = targetTab.sections.first(where: { $0.entries.contains { $0.key == entry.key } }) {
            sectionStates[stateKey(targetTabKey, targetSection.key)] = .expanded
        }
        keepStarred = false
        router.activeTab = targetTabKey
        headerCollapsed = true
        persistReadingState(tab: targetTabKey)
        scrollTargetId = "entry:\(entry.key)"
        scrollTrigger += 1

        highlightedEntryKey = entry.key
        highlightTask?.cancel()
        highlightTask = Task {
            try? await Task.sleep(for: .milliseconds(1600))
            guard !Task.isCancelled else { return }
            highlightedEntryKey = nil
        }
    }

    // MARK: Reorder

    private func visibleEntries(_ entries: [LibraryEntry]) -> [LibraryEntry] {
        guard let editOrder else { return entries }
        let byKey = Dictionary(entries.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
        return editOrder.compactMap { byKey[$0] }
    }

    private func reorderScope(_ scopeKeys: [String]) {
        guard var order = editOrder, scopeKeys.count >= 2 else { return }
        let scope = Set(scopeKeys)
        var next = 0
        for index in order.indices where scope.contains(order[index]) {
            guard next < scopeKeys.count else { return }
            order[index] = scopeKeys[next]
            next += 1
        }
        editOrder = order
    }

    private func cancelEdit() {
        editOrder = nil
        router.exitReorderMode()
    }

    private func saveOrder() {
        guard let order = editOrder, !isSaving else { return }
        isSaving = true
        errorMessage = nil
        Task {
            do {
                try await library.reorderEntries(deckId: deckId, entryKeys: order)
                editOrder = nil
                router.exitReorderMode()
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
            isSaving = false
        }
    }
}

// MARK: - Shared Tab Content (used by PhrasebookView and LanguageStarredView)

struct PhrasebookTabContentView: View {
    let tab: DeckTab
    let topics: [Topic]
    let deckId: String
    let lang: Lang
    let readingDisplay: ReadingDisplay
    let readOnly: Bool
    let sectionState: (DeckTabSection, Int) -> SectionDisplayState
    let onToggleSection: (DeckTabSection, Int) -> Void
    let onExpandSection: (DeckTabSection) -> Void
    var onToggleExchangeStar: ((String, String) -> Void)? = nil
    var onToggleConversationStar: ((String) -> Void)? = nil
    var onReview: (() -> Void)? = nil
    var onOpenInContext: ((LibraryEntry) -> Void)? = nil
    var highlightedEntryKey: String? = nil

    @Environment(\.phrasebookPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if tab.key == .starred && !readOnly {
                let canReview = hasReviewableStarred(tab)
                Button {
                    onReview?()
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "rectangle.stack")
                        Text("Review starred cards")
                    }
                    .font(PhrasebookStyle.body(16, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .padding(.horizontal, 16)
                    .background(palette.accent, in: Capsule())
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(!canReview)
                .opacity(canReview ? 1 : 0.45)
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 8)
            }

            if tab.sections.isEmpty {
                Text(tab.empty)
                    .font(PhrasebookStyle.body(16))
                    .foregroundStyle(Theme.fgCaption)
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.vertical, 48)
                    .padding(.horizontal, 20)
            } else {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(tab.sections.enumerated()), id: \.element.id) { index, section in
                        sectionView(section, index: index)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 10)
            }
        }
    }

    private func sectionCardCount(_ section: DeckTabSection) -> Int {
        switch section {
        case let .exchange(_, _, _, _, _, _, turns):
            turns.reduce(0) { $0 + $1.count }
        case let .list(_, _, entries, _), let .conversation(_, _, _, _, _, entries, _):
            entries.count
        }
    }

    /// Footer label shown in peek state when a section has more cards than `PhrasebookStyle.peekCardLimit`.
    private func peekMoreLabel(for section: DeckTabSection) -> String? {
        let remaining = sectionCardCount(section) - PhrasebookStyle.peekCardLimit
        guard remaining > 0 else { return nil }
        let singular: String
        let plural: String
        switch section {
        case .exchange:
            singular = "exchange"; plural = "exchanges"
        case .conversation:
            singular = "line"; plural = "lines"
        case let .list(key, _, _, _):
            if key == "chunks" {
                singular = "chunk"; plural = "chunks"
            } else if key == "starred:words" || tab.key == .words {
                singular = "word"; plural = "words"
            } else {
                singular = "phrase"; plural = "phrases"
            }
        }
        return "+ \(remaining) more \(remaining == 1 ? singular : plural)"
    }

    @ViewBuilder
    private func sectionView(_ section: DeckTabSection, index: Int) -> some View {
        let state = sectionState(section, index)
        let isStarredTab = tab.key == .starred
        let isStarredList: Bool = {
            if case .list = section { return isStarredTab }
            return false
        }()
        let moreLabel = state == .peek ? peekMoreLabel(for: section) : nil
        let limit = state == .peek ? PhrasebookStyle.peekCardLimit : nil

        VStack(alignment: .leading, spacing: state == .collapsed ? 0 : 8) {
            sectionHeader(section, state: state, index: index)

            if state != .collapsed {
                VStack(alignment: .leading, spacing: isStarredList ? 0 : 3) {
                    sectionCards(section, isStarredTab: isStarredTab, limit: limit)
                        .clipShape(
                            UnevenRoundedRectangle(
                                topLeadingRadius: 20,
                                bottomLeadingRadius: moreLabel != nil ? 0 : 20,
                                bottomTrailingRadius: moreLabel != nil ? 0 : 20,
                                topTrailingRadius: 20,
                                style: .continuous
                            )
                        )

                    if let moreLabel {
                        Button {
                            onExpandSection(section)
                        } label: {
                            Text(verbatim: moreLabel)
                                .font(PhrasebookStyle.condensed(18, weight: .regular))
                                .foregroundStyle(palette.accent)
                                .frame(maxWidth: .infinity, alignment: .trailing)
                                .padding(.vertical, 10)
                                .padding(.leading, 20)
                                .padding(.trailing, 16)
                                .background(Theme.textbookCard)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(moreLabel) in \(section.title)")
                    }
                }
            }
        }
    }

    private func sectionHeader(_ section: DeckTabSection, state: SectionDisplayState, index: Int) -> some View {
        let chevronAngle: Double = switch state {
        case .collapsed: 0
        case .peek: -90
        case .expanded: -180
        }
        return HStack(spacing: 4) {
            Button {
                onToggleSection(section, index)
            } label: {
                HStack(spacing: 6) {
                    Text(verbatim: section.title.uppercased())
                        .font(PhrasebookStyle.condensed(14, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(palette.accent)
                        .multilineTextAlignment(.leading)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textbookIcon)
                        .rotationEffect(.degrees(chevronAngle))
                        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: state)
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 40)
                .padding(.horizontal, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)

            if state == .expanded {
                groupActionControls(for: section)
            }
        }
    }

    @ViewBuilder
    private func groupActionControls(for section: DeckTabSection) -> some View {
        switch section {
        case let .exchange(_, title, groupId, exchangeId, _, starredAt, turns):
            HStack(spacing: 0) {
                if !readOnly, let onToggleExchangeStar {
                    let isStarred = starredAt != nil
                    Button {
                        onToggleExchangeStar(groupId, exchangeId)
                    } label: {
                        Image(systemName: isStarred ? "star.fill" : "star")
                            .font(.system(size: 18))
                            .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                            .frame(width: 40, height: 40)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(isStarred ? "Unstar" : "Star") exchange: \(title)")
                }
                Button {
                    let texts = turns.compactMap { $0.first }.map { ttsText($0.card) }
                    TTSService.shared.speakAll(texts, lang: lang)
                } label: {
                    Image(systemName: "speaker.wave.2")
                        .font(.system(size: 17))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play exchange: \(title)")
            }

        case let .conversation(_, title, groupId, _, starredAt, entries, _):
            HStack(spacing: 0) {
                if !readOnly, let onToggleConversationStar {
                    let isStarred = starredAt != nil
                    Button {
                        onToggleConversationStar(groupId)
                    } label: {
                        Image(systemName: isStarred ? "star.fill" : "star")
                            .font(.system(size: 18))
                            .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                            .frame(width: 40, height: 40)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(isStarred ? "Unstar" : "Star") conversation: \(title)")
                }
                Button {
                    let texts = entries.map { ttsText($0.card) }
                    TTSService.shared.speakAll(texts, lang: lang)
                } label: {
                    Image(systemName: "speaker.wave.2")
                        .font(.system(size: 17))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play conversation: \(title)")
            }

        case .list:
            EmptyView()
        }
    }

    @ViewBuilder
    private func sectionCards(_ section: DeckTabSection, isStarredTab: Bool, limit: Int?) -> some View {
        switch section {
        case let .list(_, _, entries, _):
            let visible = limit.map { Array(entries.prefix($0)) } ?? entries
            VStack(spacing: 3) {
                ForEach(visible) { entry in
                    if isStarredTab && !readOnly {
                        starredCardRow(entry)
                    } else {
                        CardRowView(
                            entry: entry,
                            readingDisplay: readingDisplay,
                            deckId: deckId,
                            suppressStarTint: isStarredTab,
                            isHighlighted: highlightedEntryKey == entry.key,
                            readOnly: readOnly
                        )
                        .id("entry:\(entry.key)")
                    }
                }
            }

        case let .conversation(_, _, _, _, _, entries, _):
            let visible = limit.map { Array(entries.prefix($0)) } ?? entries
            VStack(spacing: 3) {
                ForEach(visible) { entry in
                    CardRowView(
                        entry: entry,
                        readingDisplay: readingDisplay,
                        deckId: deckId,
                        speaker: entry.occurrence?.speaker,
                        suppressStarTint: isStarredTab,
                        isHighlighted: highlightedEntryKey == entry.key,
                        readOnly: readOnly
                    )
                    .id("entry:\(entry.key)")
                }
            }

        case let .exchange(_, _, _, _, _, _, turns):
            let visibleTurns = Self.limitedTurns(turns, limit: limit)
            VStack(spacing: 3) {
                ForEach(Array(visibleTurns.enumerated()), id: \.offset) { _, turn in
                    ForEach(Array(turn.enumerated()), id: \.element.id) { optionIndex, entry in
                        if optionIndex > 0 {
                            // Visually hidden "or" for screen readers between explicit response options.
                            Color.clear
                                .frame(width: 0, height: 0)
                                .accessibilityElement()
                                .accessibilityLabel("or")
                        }
                        CardRowView(
                            entry: entry,
                            readingDisplay: readingDisplay,
                            deckId: deckId,
                            speaker: entry.occurrence?.speaker,
                            suppressStarTint: isStarredTab,
                            isHighlighted: highlightedEntryKey == entry.key,
                            readOnly: readOnly
                        )
                        .id("entry:\(entry.key)")
                    }
                }
            }
        }
    }

    private static func limitedTurns(_ turns: [[LibraryEntry]], limit: Int?) -> [[LibraryEntry]] {
        guard let limit else { return turns }
        var remaining = limit
        var result: [[LibraryEntry]] = []
        for turn in turns where remaining > 0 {
            let slice = Array(turn.prefix(remaining))
            if !slice.isEmpty {
                result.append(slice)
                remaining -= slice.count
            }
        }
        return result
    }

    private func starredCardRow(_ entry: LibraryEntry) -> some View {
        let context = entryContextLabel(entry, topics: topics)
        return VStack(alignment: .leading, spacing: 0) {
            if !context.isEmpty {
                Text(verbatim: context.uppercased())
                    .font(PhrasebookStyle.condensed(12, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.fgCaption)
                    .padding(.top, 12)
                    .padding(.horizontal, 20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.textbookCard)
            }
            CardRowView(
                entry: entry,
                readingDisplay: readingDisplay,
                deckId: deckId,
                suppressStarTint: true
            )
            if let onOpenInContext {
                Button {
                    onOpenInContext(entry)
                } label: {
                    HStack(spacing: 4) {
                        Text("In context")
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .font(PhrasebookStyle.body(13, weight: .medium))
                    .foregroundStyle(palette.accent)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 12)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .background(Theme.textbookCard)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: - Reorder Mode (native grouped drag handles scoped per reorder bucket)

private struct ReorderBucket: Identifiable {
    let id: String
    let title: String
    let entries: [LibraryEntry]
}

private struct PhrasebookReorderView: View {
    let tab: DeckTab
    let readingDisplay: ReadingDisplay
    let onReorder: ([String]) -> Void

    private var buckets: [ReorderBucket] {
        var result: [ReorderBucket] = []
        for section in tab.sections {
            switch section {
            case let .list(key, title, entries, _), let .conversation(key, title, _, _, _, entries, _):
                if !entries.isEmpty {
                    result.append(ReorderBucket(id: key, title: title, entries: entries))
                }
            case let .exchange(key, title, _, _, _, _, turns):
                for (turnIdx, turn) in turns.enumerated() where !turn.isEmpty {
                    let suffix = turns.count > 1 ? " · Turn \(turnIdx + 1)" : ""
                    result.append(ReorderBucket(id: "\(key):turn:\(turnIdx)", title: "\(title)\(suffix)", entries: turn))
                }
            }
        }
        return result
    }

    var body: some View {
        if buckets.isEmpty {
            Text(tab.empty)
                .font(PhrasebookStyle.body(16))
                .foregroundStyle(Theme.fgCaption)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 48)
        } else {
            List {
                ForEach(buckets) { bucket in
                    Section {
                        ForEach(bucket.entries) { entry in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(verbatim: entry.card.text)
                                    .font(PhrasebookStyle.body(18))
                                    .foregroundStyle(Theme.textBody)
                                Text(verbatim: entry.card.translation)
                                    .font(PhrasebookStyle.translation(15))
                                    .foregroundStyle(Theme.fgCaption)
                            }
                            .padding(.vertical, 4)
                        }
                        .onMove { source, destination in
                            var keys = bucket.entries.map(\.key)
                            keys.move(fromOffsets: source, toOffset: destination)
                            onReorder(keys)
                        }
                    } header: {
                        Text(verbatim: bucket.title.uppercased())
                            .font(PhrasebookStyle.condensed(13, weight: .semibold))
                            .foregroundStyle(Theme.fgCaption)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollDisabled(true)
            .frame(minHeight: CGFloat(max(240, buckets.reduce(0) { $0 + $1.entries.count * 72 + 56 })))
            .environment(\.editMode, .constant(.active))
        }
    }
}
