import SwiftUI
import LoudmouthCore

/// The shell layer's navigation pane (port of `web/app/src/panes/nav-pane.ts`).
///
/// First use shows the empty home screen (Figma 1352:23417): full-bleed frog pattern behind the
/// tilted yellow HatchPhrase speech bubble and one large **Create phrasebook** button. Once the
/// library has a phrasebook or saved cards, it shows the returning-user library (Figma 1381:37374):
/// scrollable frog hero with parallax + speech bubble crossfading into a slim fixed title bar,
/// sticky **Phrasebooks** / **Languages** tabs, vertical rows, and a floating **Create phrasebook** pill.
struct NavigationPaneView: View {
    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @State private var openError: String?

    var body: some View {
        let shelf = NavigationShelf(graph: library.graph)
        let unavailable = library.unavailableMessage
        let populated = unavailable == nil && !shelf.isEmpty

        Group {
            if unavailable == nil && !populated {
                NavigationWelcomeView(
                    errorMessage: openError,
                    onRetry: { openError = nil },
                    create: { create(seed: nil) }
                )
            } else {
                NavigationLibraryView(
                    shelf: shelf,
                    errorMessage: unavailable ?? openError,
                    onRetry: { openError = nil },
                    openDeck: openDeck,
                    openLanguage: openLanguage,
                    create: { create(seed: nil) }
                )
            }
        }
        .foregroundStyle(Theme.textBody)
        .background(Theme.bgCanvasEmpty.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Your phrasebook library")
    }

    private func openDeck(_ deckId: String) {
        Task {
            do {
                try await library.updateDeck(id: deckId, .accessedAt(.now))
                openError = nil
                router.openPhrasebook(deckId)
            } catch {
                openError = error.localizedDescription
            }
        }
    }

    private func openLanguage(_ lang: Lang) {
        openError = nil
        router.openLanguageBrowse(lang)
    }

    private func create(seed: String?) {
        router.present(.creation(CreationEntry(seed: seed)))
    }
}

// MARK: - Shared navigation chrome

/// The shared yellow HatchPhrase speech bubble used on both the empty home screen and the library hero.
struct NavigationSpeechBubble: View {
    var body: some View {
        SpeechBubbleView(
            topColor: Theme.homeBubbleTop,
            bottomColor: Theme.homeBubbleBottom,
            width: 380,
            height: 230
        ) {
            VStack(spacing: 6) {
                Text("HatchPhrase")
                    .font(Theme.headingFont(size: 32, weight: .semibold))
                    .foregroundStyle(Theme.emphasis)
                    .accessibilityAddTraits(.isHeader)
                Text("Custom phrasebooks\nfor real situations")
                    .font(PhrasebookStyle.body(20))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.fgCaption)
                    .multilineTextAlignment(.center)
            }
        }
    }
}

/// Web `.nav-create`: the large emphasis-blue pill with soft blue border and shadow.
struct NavigationCreateButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(PhrasebookStyle.condensed(22, weight: .semibold))
            .foregroundStyle(.white)
            .frame(maxWidth: 308)
            .padding(.vertical, 20)
            .padding(.horizontal, 16)
            .background(Theme.emphasis, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.borderEmphasisSoft, lineWidth: 3))
            .shadow(color: .black.opacity(0.25), radius: 5, x: 0, y: 0)
            .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

/// Web `.nav-error`: a bordered white box with the failure message and a Reload library action.
struct NavigationErrorBox: View {
    let message: String
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: message)
                .font(.body)
                .foregroundStyle(Theme.textBody)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Reload library", action: onRetry)
                .font(PhrasebookStyle.condensed(16, weight: .semibold))
                .foregroundStyle(Theme.textbookBlue)
                .buttonStyle(.plain)
        }
        .padding(16)
        .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.textBody, lineWidth: 1))
        .padding(.horizontal, 24)
        .padding(.vertical, 16)
    }
}
