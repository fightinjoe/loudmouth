import Foundation
import Observation
import LoudmouthCore

/// What the content pane shows.
enum ContentSelection: Hashable {
    case phrasebook(deckId: String)
    case language(Lang)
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
    var details: BreakdownSelection? = nil
    var action: ActionPane? = nil

    /// Reopens the last phrasebook with navigation hidden; without one, navigation starts revealed.
    init(lastDeckId: String? = Preferences.lastDeckId) {
        content = lastDeckId.map { ContentSelection.phrasebook(deckId: $0) }
        isNavigationRevealed = lastDeckId == nil
    }

    func openPhrasebook(_ deckId: String) {
        content = .phrasebook(deckId: deckId)
        isNavigationRevealed = false
        details = nil
        if Preferences.lastDeckId != deckId { Preferences.lastDeckId = deckId }
    }

    func openLanguage(_ lang: Lang) {
        content = .language(lang)
        isNavigationRevealed = false
        details = nil
    }

    func revealNavigation() {
        isNavigationRevealed = true
    }

    func hideNavigation() {
        isNavigationRevealed = false
    }

    func present(_ pane: ActionPane) {
        details = nil
        action = pane
    }

    func dismissAction() {
        action = nil
    }

    func showBreakdown(_ selection: BreakdownSelection) {
        details = selection
    }

    func dismissDetails() {
        details = nil
    }
}
