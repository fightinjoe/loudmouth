import SwiftUI
import LoudmouthCore

/// The Pane Protocol stage (`docs/web/pane-protocol.html`), bottom to top:
/// shell (`NavigationPaneView`, never moves) → content (phrasebook or language browse, slides
/// fully aside to reveal navigation) → details (`PhraseBreakdownView`) → action (one `.sheet`).
///
/// There is no edge-swipe reveal: both content surfaces are textbook readers that own horizontal
/// gestures (web disables its shell swipe handle over `data-reading-shelves`), and each has its
/// own Library control calling `router.revealNavigation()`. Reopening content is an explicit tap
/// in the navigation pane, as on web.
struct RootView: View {
    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router

    private static let slide = Animation.easeOut(duration: 0.25)

    var body: some View {
        @Bindable var router = router
        GeometryReader { geometry in
            let width = geometry.size.width
            ZStack(alignment: .topLeading) {
                NavigationPaneView()

                if let content = visibleContent {
                    contentPane(content, width: width)
                        .zIndex(1)
                }

                // The details layer owns its scrim and its open/close motion.
                if let selection = router.details, visibleContent != nil {
                    PhraseBreakdownView(selection: selection)
                        .id(selection.id)
                        .zIndex(2)
                }
            }
        }
        .sheet(item: $router.action) { pane in
            actionPane(pane)
        }
        .onChange(of: hasStaleReference, initial: true) { _, stale in
            if stale { dropStaleReferences() }
        }
    }

    // MARK: Content layer

    /// What the content pane shows; nothing while the library is unavailable.
    private var visibleContent: ContentSelection? {
        library.unavailableMessage == nil ? router.content : nil
    }

    private func contentPane(_ content: ContentSelection, width: CGFloat) -> some View {
        let revealed = router.isNavigationRevealed
        return contentView(content)
            .frame(width: width)
            .frame(maxHeight: .infinity)
            .background(Theme.bgSurface.ignoresSafeArea())
            .compositingGroup()
            .shadow(color: .black.opacity(revealed ? 0 : 0.25), radius: 14, x: -4)
            .offset(x: revealed ? width : 0)
            .animation(Self.slide, value: revealed)
            .allowsHitTesting(!revealed)
            .accessibilityHidden(revealed)
    }

    @ViewBuilder
    private func contentView(_ content: ContentSelection) -> some View {
        switch content {
        case let .phrasebook(deckId):
            PhrasebookView(deckId: deckId).id(deckId)
        case let .languageBrowse(lang):
            LanguageBrowseView(lang: lang).id("browse:\(lang.rawValue)")
        case let .languageStarred(lang):
            LanguageStarredView(lang: lang).id("starred:\(lang.rawValue)")
        }
    }

    // MARK: Action layer

    @ViewBuilder
    private func actionPane(_ pane: ActionPane) -> some View {
        switch pane {
        case let .creation(entry):
            CreationView(entry: entry)
        case let .stars(deckId):
            StarsView(deckId: deckId)
        case let .review(deckId):
            ReviewView(deckId: deckId)
        case let .settings(deckId):
            DeckSettingsView(deckId: deckId)
        case let .jsonExport(deckId):
            JSONExportView(deckId: deckId)
        }
    }

    // MARK: Stale references

    /// A pane still names a phrasebook that is gone (deleted, or the remembered last deck no
    /// longer exists). The details layer belongs to the content it was opened from (language
    /// browse opens it with a non-deck id), so it goes when that content goes.
    private var hasStaleReference: Bool {
        let graph = library.graph
        if case let .phrasebook(deckId) = router.content, graph.deck(id: deckId) == nil { return true }
        if router.details != nil, visibleContent == nil { return true }
        if let deckId = router.action?.phrasebookId, graph.deck(id: deckId) == nil { return true }
        return false
    }

    private func dropStaleReferences() {
        let graph = library.graph
        if let deckId = router.action?.phrasebookId, graph.deck(id: deckId) == nil {
            router.dismissAction()
        }
        if case let .phrasebook(deckId) = router.content, graph.deck(id: deckId) == nil {
            router.content = nil
            router.revealNavigation()
        }
        if router.details != nil, visibleContent == nil {
            router.dismissDetails()
        }
    }
}

private extension ActionPane {
    /// The phrasebook an action pane works on; creation has none.
    var phrasebookId: String? {
        switch self {
        case .creation: nil
        case let .stars(deckId), let .review(deckId), let .settings(deckId), let .jsonExport(deckId): deckId
        }
    }
}
