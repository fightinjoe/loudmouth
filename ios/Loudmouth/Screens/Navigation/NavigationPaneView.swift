import SwiftUI
import LoudmouthCore

/// The shell layer's navigation pane (port of `web/app/src/panes/nav-pane.ts`).
///
/// First use shows the welcome landing; once the library has a phrasebook or saved cards it
/// shows the two-row phrasebook shelf and the language shelf. It never moves: the content pane
/// slides aside to reveal it (see `RootView`).
struct NavigationPaneView: View {
    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    /// Last failure to open a phrasebook (web shows it in the `nav-error` box).
    @State private var openError: String?

    var body: some View {
        let shelf = NavigationShelf(graph: library.graph)
        let unavailable = library.unavailableMessage
        let populated = unavailable == nil && !shelf.isEmpty
        GeometryReader { geometry in
            ZStack(alignment: .top) {
                NavigationPaper(fadeTop: populated ? 130 : 235)
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 0) {
                        if !populated {
                            NavigationLandingTitle()
                                .frame(maxWidth: .infinity)
                                .frame(minHeight: max(350, geometry.size.height * 0.45), alignment: .top)
                        }
                        if let message = unavailable ?? openError {
                            NavigationErrorBox(message: message)
                        }
                        if unavailable == nil {
                            if populated {
                                NavigationLibraryView(shelf: shelf, openDeck: openDeck, openLanguage: openLanguage, create: { create(seed: nil) })
                            } else {
                                NavigationWelcomeView(isVisible: isVisible, create: create(seed:))
                            }
                        }
                    }
                    .padding(.top, populated ? 40 : 0)
                    .padding(.bottom, 36)
                }
                .scrollBounceBehavior(.basedOnSize)
                .safeAreaInset(edge: .top, spacing: 0) {
                    if populated { NavigationCompactTitle() }
                }
            }
        }
        .foregroundStyle(Theme.textBody)
        .background(Theme.textbookPaper.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Your phrasebook library")
    }

    /// The pane is on screen: revealed, or nothing is open over it.
    private var isVisible: Bool {
        router.isNavigationRevealed || router.content == nil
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
        router.openLanguage(lang)
    }

    private func create(seed: String?) {
        router.present(.creation(CreationEntry(seed: seed)))
    }
}

// MARK: - Shared pieces

/// "Catchphrase" with the tagline, tilted like the web landing header.
private struct NavigationLandingTitle: View {
    var body: some View {
        VStack(spacing: 8) {
            Text("Catchphrase")
                .font(Theme.headingFont(size: 32))
                .foregroundStyle(Theme.textbookBlue)
                .accessibilityAddTraits(.isHeader)
            Text("Collect the language you need,\navoid the rest!")
                .font(.system(size: 20))
                .lineSpacing(4)
                .foregroundStyle(Theme.textSecondary)
        }
        .multilineTextAlignment(.center)
        .rotationEffect(.degrees(-4))
        .padding(.top, 38)
        .padding(.horizontal, 20)
    }
}

/// The populated library's fixed white title bar.
private struct NavigationCompactTitle: View {
    var body: some View {
        Text("Catchphrase")
            .font(Theme.headingFont(size: 26))
            .foregroundStyle(Theme.textbookBlue)
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity)
            .padding(.top, 22)
            .padding(.bottom, 24)
            .padding(.horizontal, 20)
            .background {
                UnevenRoundedRectangle(bottomLeadingRadius: 40, bottomTrailingRadius: 40, style: .continuous)
                    .fill(Theme.bgSurface)
                    .shadow(color: .black.opacity(0.13), radius: 5, y: 4)
                    .ignoresSafeArea(edges: .top)
            }
    }
}

/// Paper with the tilted frog pattern at the top, fading into plain paper.
private struct NavigationPaper: View {
    /// Where the fade to plain paper starts (web: 235px landing, 130px library).
    let fadeTop: CGFloat

    var body: some View {
        ZStack(alignment: .top) {
            Theme.textbookPaper
            Image("PhrasebookPaper")
                .resizable()
                .frame(width: 842, height: 480)
                .rotationEffect(.degrees(-4.66))
                .offset(y: -60)
                .frame(maxWidth: .infinity, alignment: .top)
            VStack(spacing: 0) {
                Color.clear.frame(height: fadeTop)
                LinearGradient(colors: [Theme.textbookPaper.opacity(0), Theme.textbookPaper], startPoint: .top, endPoint: .bottom)
                    .frame(height: 160)
                Theme.textbookPaper
            }
        }
        .clipped()
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

/// Web `.nav-error`: a bordered white box with the failure message.
private struct NavigationErrorBox: View {
    let message: String

    var body: some View {
        Text(verbatim: message)
            .font(.body)
            .foregroundStyle(Theme.textBody)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.textBody, lineWidth: 1))
            .padding(.horizontal, 24)
            .padding(.vertical, 20)
            .accessibilityAddTraits(.isStaticText)
    }
}

/// Web `.nav-primary`: full-width textbook-blue pill.
struct NavigationPrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 48)
            .padding(.horizontal, 18)
            .background(Theme.textbookBlue, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}
