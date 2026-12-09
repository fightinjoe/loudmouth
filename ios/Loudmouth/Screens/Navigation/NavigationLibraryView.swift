import SwiftUI
import ImageIO
import LoudmouthCore

/// The navigation library read from the graph (web `loadNavItems`).
struct NavigationShelf {
    struct Book: Identifiable {
        let deck: Deck
        let subtitle: String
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
        books = decks.map { deck in
            Book(deck: deck, subtitle: savedCardCount(Set(graph.entries(deckId: deck.id).map(\.cardId)).count))
        }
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

/// Returning-user library (web `.nav-library`): phrasebook shelf, language shelf, create action.
struct NavigationLibraryView: View {
    let shelf: NavigationShelf
    let openDeck: (String) -> Void
    let openLanguage: (Lang) -> Void
    let create: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                NavigationSectionTitle(title: "Phrasebooks")
                Text("Most recently opened first. Swipe or scroll sideways for every book.")
                    .font(.system(size: 12))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 14)
                    .padding(.top, 10)
                bookShelf
            }
            .padding(.bottom, 26)

            VStack(alignment: .leading, spacing: 0) {
                NavigationSectionTitle(title: "Languages")
                languageShelf
            }
            .padding(.bottom, 26)

            Button("Create another phrasebook", action: create)
                .buttonStyle(NavigationPrimaryButtonStyle())
                .padding(.horizontal, 24)
                .padding(.bottom, 16)
        }
    }

    private enum ShelfItem: Identifiable {
        case book(NavigationShelf.Book)
        case create

        var id: String {
            switch self {
            case let .book(book): "book:\(book.id)"
            case .create: "create"
            }
        }
    }

    /// Web `renderBooks`: the create cell follows the first (most recent) book.
    private var shelfItems: [ShelfItem] {
        var items = shelf.books.map(ShelfItem.book)
        items.insert(.create, at: items.isEmpty ? 0 : 1)
        return items
    }

    private var bookShelf: some View {
        ScrollView(.horizontal) {
            LazyHGrid(rows: [GridItem(.fixed(150), spacing: 10), GridItem(.fixed(150))], spacing: 10) {
                ForEach(shelfItems) { item in
                    Group {
                        switch item {
                        case let .book(book):
                            NavigationBookTile(book: book) { openDeck(book.deck.id) }
                        case .create:
                            NavigationCreateCell(action: create)
                        }
                    }
                    .containerRelativeFrame(.horizontal, alignment: .leading) { length, _ in min(353, length - 32) }
                }
            }
            .scrollTargetLayout()
            .padding(.vertical, 12)
        }
        .contentMargins(.horizontal, 10, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
        .scrollIndicators(.hidden)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("All phrasebooks, two-row horizontal shelf")
    }

    private var languageShelf: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 10) {
                ForEach(shelf.languages) { language in
                    NavigationLanguageTile(language: language) { openLanguage(language.lang) }
                }
            }
            .scrollTargetLayout()
            .padding(.vertical, 12)
        }
        .contentMargins(.horizontal, 10, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .never))
        .scrollIndicators(.hidden)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Browse saved cards by language")
    }
}

/// Web `.nav-library-section > h2`: a tab with a rounded top-trailing corner.
private struct NavigationSectionTitle: View {
    let title: String

    var body: some View {
        Text(title)
            .font(.system(size: 22, weight: .medium))
            .foregroundStyle(Theme.textbookBlue)
            .padding(.vertical, 14)
            .padding(.horizontal, 18)
            .frame(minWidth: 190, alignment: .leading)
            .background(Theme.textbookBlueSoft, in: UnevenRoundedRectangle(topTrailingRadius: 20))
            .accessibilityAddTraits(.isHeader)
    }
}

/// Web `renderBook`: name, language, card count, and the illustration thumbnail.
private struct NavigationBookTile: View {
    let book: NavigationShelf.Book
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(verbatim: book.deck.name)
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(Theme.textBody)
                        .lineLimit(3)
                    Group {
                        Text(verbatim: "\(book.deck.lang.flag) \(book.deck.lang.displayName)")
                        Text(verbatim: book.subtitle)
                    }
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                NavigationBookThumbnail(illustration: book.deck.illustration)
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 12))
            .contentShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}

/// Ready stamp artwork shows its emblem stamp alone on the textbook paper; a ready legacy watercolor
/// cover fills the thumbnail; otherwise, or when the art does not decode, the frog paper.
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
            Theme.textbookPaper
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
                        .padding(12)
                }
            } else {
                Image("PhrasebookPaper")
                    .resizable()
                    .frame(width: 340, height: 194)
            }
        }
        .frame(width: 100, height: 114)
        .clipShape(RoundedRectangle(cornerRadius: 4))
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
            // Downsampled decode of the cover's PNG data URL.
            guard case let .ready(image) = art.state, let data = image.pngData,
                  let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 512,
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map(Art.cover)
        case let .stamps(art):
            guard case let .ready(artwork) = art.state else { return nil }
            let emblem = artwork.layout.emblem
            return InkedStamps.render(artwork, color: art.color, only: emblem)?.images[emblem].map(Art.emblem)
        }
    }
}

/// Web `.nav-create-cell`: a tilted textbook-blue tag that opens creation.
private struct NavigationCreateCell: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Create\nphrasebook")
                .font(.system(size: 18))
                .lineSpacing(4)
                .multilineTextAlignment(.center)
                .foregroundStyle(.white)
                .frame(width: 160, height: 120)
                .background(Theme.textbookBlue, in: RoundedRectangle(cornerRadius: 14))
                .rotationEffect(.degrees(-4))
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Create phrasebook")
    }
}

/// Web `renderLanguage`: flag, name, and counts.
private struct NavigationLanguageTile: View {
    let language: NavigationShelf.Language
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: "\(language.lang.flag) \(language.lang.displayName)")
                    .font(.system(size: 21))
                    .foregroundStyle(Theme.textbookBlue)
                Text(verbatim: language.subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
            }
            .frame(width: 150, alignment: .leading)
            .padding(20)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 20))
            .contentShape(RoundedRectangle(cornerRadius: 20))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}
