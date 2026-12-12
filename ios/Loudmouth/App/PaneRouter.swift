import Foundation
import Observation
import LoudmouthCore

/// What the content pane shows.
enum ContentSelection: Hashable {
    case phrasebook(deckId: String)
    case languageBrowse(Lang)
    case languageStarred(Lang)
}

/// Creation entry options. `seed` prefills an example situation; it is never submitted on its own.
struct CreationEntry: Hashable {
    var language: Lang? = nil
    var seed: String? = nil
}

/// The action layer: one sheet at a time.
enum ActionPane: Identifiable, Hashable {
    case creation(CreationEntry)
    case review(deckId: String)
    case settings(deckId: String)
    case jsonExport(deckId: String)

    var id: String {
        switch self {
        case .creation: "creation"
        case let .review(deckId): "review:\(deckId)"
        case let .settings(deckId): "settings:\(deckId)"
        case let .jsonExport(deckId): "json-export:\(deckId)"
        }
    }
}

/// The phrase shown in the details (breakdown) layer.
struct BreakdownSelection: Identifiable, Hashable {
    let deckId: String
    let entry: LibraryEntry
    var id: String { entry.key }
}

/// Pane Protocol layers: shell (navigation) → content → details → action.
@MainActor @Observable final class PaneRouter {
    var content: ContentSelection?
    /// The shell's navigation pane is exposed behind the content pane.
    var isNavigationRevealed: Bool
    /// Selected category tab persists across phrasebooks, except Starred returns to Words on deck switch.
    var activeTab: TabKey = .words
    /// Inline reorder mode in the active phrasebook category (launched from Deck Settings).
    var isReordering: Bool = false
    var details: BreakdownSelection? = nil
    var action: ActionPane? = nil

    /// Reopens the last phrasebook (and its persisted tab/shell state); without one, navigation starts revealed.
    init(lastDeckId: String? = Preferences.lastDeckId) {
        let saved = Preferences.sessionState
        let deckId = lastDeckId ?? saved?.reading?.deckId
        content = deckId.map { ContentSelection.phrasebook(deckId: $0) }
        if let savedReading = saved?.reading, savedReading.deckId == deckId {
            activeTab = savedReading.tab
        }
        if deckId == nil {
            isNavigationRevealed = true
        } else {
            isNavigationRevealed = saved?.shell == "background"
        }
    }

    func openPhrasebook(_ deckId: String) {
        TTSService.shared.stop()
        if case let .phrasebook(currentId) = content, currentId != deckId, activeTab == .starred {
            activeTab = .words
        } else if case .phrasebook = content {} else if activeTab == .starred {
            activeTab = .words
        }
        content = .phrasebook(deckId: deckId)
        isNavigationRevealed = false
        isReordering = false
        details = nil
        if Preferences.lastDeckId != deckId { Preferences.lastDeckId = deckId }
        Preferences.updateSessionState { $0.shell = "foreground" }
    }

    func openLanguageBrowse(_ lang: Lang) {
        TTSService.shared.stop()
        content = .languageBrowse(lang)
        isNavigationRevealed = false
        isReordering = false
        details = nil
    }

    func openLanguageStarred(_ lang: Lang) {
        TTSService.shared.stop()
        content = .languageStarred(lang)
        isNavigationRevealed = false
        isReordering = false
        details = nil
    }

    func revealNavigation() {
        TTSService.shared.stop()
        isReordering = false
        isNavigationRevealed = true
        Preferences.updateSessionState { $0.shell = "background" }
    }

    func hideNavigation() {
        isNavigationRevealed = false
        Preferences.updateSessionState { $0.shell = "foreground" }
    }

    func enterReorderMode() {
        guard activeTab != .starred else { return }
        TTSService.shared.stop()
        action = nil
        details = nil
        isReordering = true
    }

    func exitReorderMode() {
        isReordering = false
    }

    func present(_ pane: ActionPane) {
        TTSService.shared.stop()
        details = nil
        action = pane
    }

    func dismissAction() {
        TTSService.shared.stop()
        action = nil
    }

    func showBreakdown(_ selection: BreakdownSelection) {
        TTSService.shared.stop()
        details = selection
    }

    func dismissDetails() {
        TTSService.shared.stop()
        details = nil
    }
}
