import SwiftUI
import ImageIO
import LoudmouthCore

/// The navigation library read from the graph (web `loadNavItems`).
struct NavigationShelf {
    struct Book: Identifiable {
        let deck: Deck
        var id: String { deck.id }
    }

    struct Language: Identifiable {
        let lang: Lang
        let subtitle: String
        var id: Lang { lang }
    }

    /// Most recently opened (else created) first, then name, then id.
    let books: [Book]
    /// Languages with saved cards or phrasebooks, by code.
    let languages: [Language]

    var isEmpty: Bool { books.isEmpty && languages.isEmpty }

    init(graph: LibraryGraph) {
        let decks = graph.decks().sorted { left, right in
            let leftTime = left.lastAccessedAt ?? left.createdAt
            let rightTime = right.lastAccessedAt ?? right.createdAt
            if leftTime != rightTime { return leftTime > rightTime }
            switch left.name.localizedCompare(right.name) {
            case .orderedAscending: return true
            case .orderedDescending: return false
            case .orderedSame: return left.id < right.id
            }
        }
        books = decks.map { Book(deck: $0) }
        let langs = Set(graph.langs()).union(decks.map(\.lang)).sorted { $0.rawValue < $1.rawValue }
        languages = langs.map { lang in
            let count = decks.filter { $0.lang == lang }.count
            return Language(
                lang: lang,
                subtitle: "\(count) phrasebook\(count == 1 ? "" : "s") · \(savedCardCount(graph.entries(lang: lang).count))"
            )
        }
    }
}

/// Web `cardCount`.
func savedCardCount(_ count: Int) -> String {
    "\(count) saved card\(count == 1 ? "" : "s")"
}

/// Returning-user library (Figma 1381:37374; web `.nav-library`): scrollable illustrated hero with
/// parallax + speech bubble crossfading into a slim fixed minibar, sticky **Phrasebooks** / **Languages**
/// tabs, vertical full-width rows, and a floating bottom **Create phrasebook** pill CTA.
struct NavigationLibraryView: View {
    let shelf: NavigationShelf
    let errorMessage: String?
    let onRetry: () -> Void
    let openDeck: (String) -> Void
    let openLanguage: (Lang) -> Void
    let create: () -> Void

    enum NavTab: String, CaseIterable {
        case phrasebooks, languages

        var title: String {
            switch self {
            case .phrasebooks: "Phrasebooks"
            case .languages: "Languages"
            }
        }
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var selectedTab: NavTab = Preferences.sessionState?.navTab.flatMap(NavTab.init(rawValue:)) ?? .phrasebooks
    @State private var scrollOffset: CGFloat = 0

    private static let heroHeight: CGFloat = 362
    private static let minibarHeight: CGFloat = 52
    private static let snapY: CGFloat = heroHeight - minibarHeight

    private var motion: HeaderMotion {
        headerMotion(
            y: Double(scrollOffset),
            snapY: Double(Self.snapY),
            wasCollapsed: false,
            reducedMotion: reduceMotion
        )
    }

    private var bubbleOpacity: CGFloat { CGFloat(motion.bubbleOpacity) }
    private var minibarOpacity: CGFloat { CGFloat(motion.minibarOpacity) }

    var body: some View {
        GeometryReader { geometry in
            let safeTop = geometry.safeAreaInsets.top
            let resolvedTab = effectiveTab

            ZStack(alignment: .top) {
                ScrollView(.vertical) {
                    LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                        hero(safeTop: safeTop, width: geometry.size.width)

                        if let errorMessage {
                            NavigationErrorBox(message: errorMessage, onRetry: onRetry)
                        }

                        Section {
                            tabContent(for: resolvedTab)
                                .padding(.top, 10)
                                .padding(.horizontal, 16)
                                .padding(.bottom, 116)
                        } header: {
                            tabBar(activeTab: resolvedTab)
                        }
                    }
                }
                .ignoresSafeArea(edges: .top)
                .onScrollGeometryChange(for: CGFloat.self) { geo in
                    geo.contentOffset.y + geo.contentInsets.top
                } action: { _, y in
                    scrollOffset = y
                }

                // Slim fading minibar once the hero speech bubble scrolls away.
                minibar(safeTop: safeTop)
                    .opacity(minibarOpacity)
                    .allowsHitTesting(minibarOpacity > 0.5)

                // Floating Create phrasebook pill at bottom.
                VStack {
                    Spacer()
                    Button("Create phrasebook", action: create)
                        .buttonStyle(NavigationCreateButtonStyle())
                        .padding(.horizontal, 24)
                        .padding(.bottom, 28)
                }
            }
        }
        .background(Theme.bgCanvasEmpty.ignoresSafeArea())
        .onChange(of: shelf.books.isEmpty, initial: true) { _, emptyBooks in
            if emptyBooks && !shelf.languages.isEmpty {
                selectedTab = .languages
            }
        }
        .onChange(of: selectedTab) { _, tab in
            Preferences.updateSessionState { $0.navTab = tab.rawValue }
        }
    }

    private var effectiveTab: NavTab {
        if shelf.books.isEmpty && !shelf.languages.isEmpty && selectedTab == .phrasebooks {
            return .languages
        }
        return selectedTab
    }

    // MARK: Hero & Minibar

    private func hero(safeTop: CGFloat, width: CGFloat) -> some View {
        let totalHeight = Self.heroHeight + safeTop
        let parallaxOffset = CGFloat(motion.artOffset)
        return ZStack(alignment: .center) {
            ZStack {
                Theme.bgCanvasEmpty
                Image("HomeBackground")
                    .resizable()
                    .scaledToFill()
                    .frame(width: width, height: totalHeight + 160)
                    .offset(y: parallaxOffset)
                    .blendMode(.multiply)
            }
            .compositingGroup()
            .frame(width: width, height: totalHeight)
            .clipped()
            .accessibilityHidden(true)

            NavigationSpeechBubble()
                .padding(.top, safeTop + 20)
                .opacity(bubbleOpacity)
        }
        .frame(width: width, height: totalHeight)
        .clipped()
    }

    private func minibar(safeTop: CGFloat) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: safeTop)
            Text("HatchPhrase")
                .font(Theme.headingFont(size: 20, weight: .semibold))
                .foregroundStyle(Theme.emphasis)
                .frame(maxWidth: .infinity)
                .frame(height: Self.minibarHeight)
                .accessibilityAddTraits(.isHeader)
        }
        .background(Theme.bgCanvasEmpty.ignoresSafeArea(edges: .top))
    }

    // MARK: Sticky Tabs

    private func tabBar(activeTab: NavTab) -> some View {
        HStack(spacing: 0) {
            ForEach(NavTab.allCases, id: \.self) { tab in
                let isSelected = tab == activeTab
                Button {
                    selectedTab = tab
                } label: {
                    Text(tab.title.uppercased())
                        .font(PhrasebookStyle.condensed(14, weight: .semibold))
                        .tracking(0.6)
                        .foregroundStyle(isSelected ? Theme.textbookBlue : Theme.fgCaption)
                        .frame(maxWidth: .infinity)
                        .frame(height: 51)
                        .overlay(alignment: .bottom) {
                            if isSelected {
                                Rectangle().fill(Theme.textbookBlue).frame(height: 2)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected ? [.isSelected] : [])
            }
        }
        .background(Theme.bgCanvasEmpty)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.textbookRule).frame(height: 1)
        }
    }

    // MARK: Tab Content

    @ViewBuilder
    private func tabContent(for tab: NavTab) -> some View {
        switch tab {
        case .phrasebooks:
            if shelf.books.isEmpty {
                emptyTabMessage("No phrasebooks yet.")
            } else {
                LazyVStack(spacing: 8) {
                    ForEach(shelf.books) { book in
                        NavigationBookRow(book: book) { openDeck(book.deck.id) }
                    }
                }
            }
        case .languages:
            if shelf.languages.isEmpty {
                emptyTabMessage("No languages yet.")
            } else {
                LazyVStack(spacing: 8) {
                    ForEach(shelf.languages) { language in
                        NavigationLanguageRow(language: language) { openLanguage(language.lang) }
                    }
                }
            }
        }
    }

    private func emptyTabMessage(_ message: String) -> some View {
        Text(message)
            .font(PhrasebookStyle.body(16))
            .foregroundStyle(Theme.fgCaption)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.vertical, 36)
    }
}

// MARK: - Vertical Library Rows

/// Web `.nav-book`: full-width white card (minHeight 84, radius 20) with 2-line title, flag + language,
/// and a 64×64 rounded thumbnail on the right.
private struct NavigationBookRow: View {
    let book: NavigationShelf.Book
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: book.deck.name)
                        .font(PhrasebookStyle.body(18, weight: .medium))
                        .foregroundStyle(Theme.textBody)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(verbatim: "\(book.deck.lang.flag) \(book.deck.lang.displayName)")
                        .font(PhrasebookStyle.body(16))
                        .foregroundStyle(Theme.fgCaption)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                NavigationBookThumbnail(illustration: book.deck.illustration)
            }
            .padding(.vertical, 10)
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity, minHeight: 84)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}

/// Ready stamp artwork shows its emblem stamp alone on `#f9fafb` with 8 pt padding; a ready legacy
/// watercolor cover fills the 64×64 rounded thumbnail; otherwise the frog paper fallback.
private struct NavigationBookThumbnail: View {
    let illustration: DeckIllustration?
    @State private var art: (requestId: String, art: Art)?

    private enum Art {
        case cover(CGImage)
        case emblem(CGImage)
    }

    private var readyKey: String? {
        guard let illustration, illustration.isReady else { return nil }
        return illustration.requestId
    }

    var body: some View {
        ZStack {
            Theme.bgCanvasEmpty
            if let art, art.requestId == readyKey {
                switch art.art {
                case let .cover(image):
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .scaledToFill()
                case let .emblem(image):
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFit()
                        .padding(8)
                }
            } else {
                Image("HomeBackground")
                    .resizable()
                    .scaledToFill()
                    .blendMode(.multiply)
            }
        }
        .compositingGroup()
        .frame(width: 64, height: 64)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityHidden(true)
        .task(id: readyKey) {
            guard let key = readyKey, let illustration else {
                art = nil
                return
            }
            let decoded = await Task.detached(priority: .utility) { Self.thumbnail(illustration) }.value
            guard !Task.isCancelled else { return }
            art = decoded.map { (key, $0) }
        }
    }

    nonisolated private static func thumbnail(_ illustration: DeckIllustration) -> Art? {
        switch illustration {
        case let .watercolor(art):
            guard case let .ready(image) = art.state, let data = image.pngData,
                  let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 256,
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map(Art.cover)
        case let .stamps(art):
            guard case let .ready(artwork) = art.state else { return nil }
            let emblem = artwork.layout.emblem
            return InkedStamps.render(artwork, color: art.color, only: emblem)?.images[emblem].map(Art.emblem)
        }
    }
}

/// Web `.nav-language`: full-width white card (padding 16×20, radius 20) showing flag + name and counts.
private struct NavigationLanguageRow: View {
    let language: NavigationShelf.Language
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: "\(language.lang.flag) \(language.lang.displayName)")
                    .font(PhrasebookStyle.body(18, weight: .medium))
                    .foregroundStyle(Theme.textBody)
                Text(verbatim: language.subtitle)
                    .font(PhrasebookStyle.body(14))
                    .foregroundStyle(Theme.fgCaption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 16)
            .padding(.horizontal, 20)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}
