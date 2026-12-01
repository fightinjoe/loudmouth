import SwiftUI
import LoudmouthCore

/// A stored phrasebook (port of the web content pane for a stored deck): illustrated title layer,
/// category landing, Review tray, and the in-pane chapter sheet. State such as the open chapter and
/// the remembered Starred tab lives for this phrasebook only; RootView keys the view by deck.
struct PhrasebookView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Chapter shown in the sheet; nil while the landing is in front.
    @State private var chapterKey: String?
    /// Starred tab remembered for this phrasebook during the session.
    @State private var starredTab: StarredTab = .words
    @State private var focusRequest: ChapterFocusRequest?
    @State private var focusToken = 0
    /// Every entry key in reorder order while reordering (web `editOrder`).
    @State private var editOrder: [String]?
    @State private var isSaving = false
    @State private var errorMessage: String?

    var body: some View {
        if let deck = library.graph.deck(id: deckId) {
            content(deck)
        } else {
            Theme.bgSurface.ignoresSafeArea()
        }
    }

    private func content(_ deck: Deck) -> some View {
        let entries = library.graph.entries(deckId: deckId)
        let groups = library.graph.groups(deckId: deckId)
        let chapters = getDeckChapters(entries: visibleEntries(entries), groups: groups)
        let openChapter = chapterKey.flatMap { key in chapters.first { $0.key == key } }
        let hasStars = entries.contains { $0.isStarred }

        return ZStack {
            PhrasebookFrame(
                title: deck.name,
                lang: deck.lang,
                illustration: deck.illustration,
                onSettings: { router.present(.settings(deckId: deckId)) },
                isInert: openChapter != nil
            ) {
                PhrasebookLanding(chapters: chapters) { target in
                    open(target, entries: entries, groups: groups)
                }
            } footer: {
                footer(hasStars: hasStars, showsError: openChapter == nil)
            }

            if let openChapter {
                PhrasebookStyle.scrim
                    .ignoresSafeArea()
                    .onTapGesture(perform: closeChapter)
                    .accessibilityHidden(true)
                    .transition(.opacity)
                sheet(deck: deck, chapter: openChapter, chapters: chapters, entries: entries, groups: groups)
                    .transition(.move(edge: .bottom))
            }
        }
        .animation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 1), value: openChapter?.key == nil)
        .environment(\.cardRowErrorHandler, CardRowErrorHandler { errorMessage = $0 })
        .onChange(of: errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
    }

    /// Entries in reorder order while reordering, otherwise as stored.
    private func visibleEntries(_ entries: [LibraryEntry]) -> [LibraryEntry] {
        guard let editOrder else { return entries }
        let byKey = Dictionary(entries.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
        return editOrder.compactMap { byKey[$0] }
    }

    // MARK: Footer (inline error, Review tray)

    private func footer(hasStars: Bool, showsError: Bool) -> some View {
        VStack(spacing: 0) {
            if showsError, let errorMessage {
                Text(verbatim: errorMessage)
                    .font(PhrasebookStyle.body(15))
                    .foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
            }
            Button {
                guard !library.graph.reviewEntries(deckId: deckId).isEmpty else { return }
                router.present(.review(deckId: deckId))
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "rectangle.stack")
                    Text("Review starred cards")
                }
                .font(PhrasebookStyle.body(16, weight: .semibold))
                .foregroundStyle(Theme.bgSurface)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.phrasebookAccent, in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!hasStars)
            .opacity(hasStars ? 1 : 0.45)
            .accessibilityLabel(Text("Review"))
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
            .overlay(alignment: .top) { Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1) }
        }
        .background(Theme.bgSurface.ignoresSafeArea(edges: .bottom))
    }

    // MARK: Chapter sheet

    private func sheet(
        deck: Deck, chapter: DeckChapter, chapters: [DeckChapter], entries: [LibraryEntry], groups: [GroupRecord]
    ) -> some View {
        GeometryReader { proxy in
            let shape = UnevenRoundedRectangle(topLeadingRadius: 32, topTrailingRadius: 32, style: .continuous)
            ChapterSheetView(
                deck: deck,
                chapter: chapter,
                chapters: chapters,
                starredTab: $starredTab,
                focusRequest: focusRequest,
                isEditing: editOrder != nil,
                isSaving: isSaving,
                errorMessage: errorMessage,
                bottomInset: proxy.safeAreaInsets.bottom,
                onClose: closeChapter,
                onSelectChapter: { key in
                    open(ChapterOpenTarget(chapterKey: key), entries: entries, groups: groups)
                },
                onEnterEdit: { enterEdit(entries: entries) },
                onCancelEdit: { editOrder = nil },
                onDone: saveOrder,
                onOpenInContext: { entry in
                    open(ChapterOpenTarget(chapterKey: entryChapterKey(entry), focus: .entry(entry.key)), entries: entries, groups: groups)
                },
                onReorder: reorder
            )
            .frame(height: max(0, proxy.size.height - max(44, proxy.safeAreaInsets.top + 12)))
            .background(Theme.bgSurface, in: shape)
            .clipShape(shape)
            .shadow(color: .black.opacity(0.18), radius: 7, x: 0, y: -4)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            .ignoresSafeArea(.container, edges: [.top, .bottom])
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape, closeChapter)
        }
        .ignoresSafeArea(.container, edges: [.top, .bottom])
    }

    // MARK: Actions (web content-pane transitions)

    /// Opens or switches the sheet; Starred keeps its remembered tab unless the card names one. While
    /// reordering, switching to another chapter is refused.
    private func open(_ target: ChapterOpenTarget, entries: [LibraryEntry], groups: [GroupRecord]) {
        guard let key = normalizeChapterKey(entries: entries, groups: groups, requestedKey: target.chapterKey) else { return }
        if editOrder != nil && key != chapterKey { return }
        if key == starredChapterKey, let tab = target.tab { starredTab = tab }
        chapterKey = key
        if let focus = target.focus {
            focusToken += 1
            focusRequest = ChapterFocusRequest(chapterKey: key, focus: focus, token: focusToken)
        } else {
            focusRequest = nil
        }
    }

    /// Back, the scrim, or escape: leaves reorder without saving.
    private func closeChapter() {
        chapterKey = nil
        focusRequest = nil
        editOrder = nil
    }

    private func enterEdit(entries: [LibraryEntry]) {
        guard let chapterKey, chapterKey != starredChapterKey else { return }
        editOrder = entries.map(\.key)
    }

    /// Replaces only the reordered scope's slots; persistence gets every entry key.
    private func reorder(_ scopeKeys: [String]) {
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

    private func saveOrder() {
        guard let order = editOrder, !isSaving else { return }
        isSaving = true
        errorMessage = nil
        Task {
            do {
                try await library.reorderEntries(deckId: deckId, entryKeys: order)
                if editOrder != nil { editOrder = nil }
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
            isSaving = false
        }
    }
}
