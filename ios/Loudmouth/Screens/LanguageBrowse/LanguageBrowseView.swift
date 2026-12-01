import SwiftUI
import LoudmouthCore

/// Every saved card in one language (web virtual `lang:<code>` deck, `renderBrowseCardsHTML`): the
/// phrasebook frame with paper art, then Translations, Words, and Chunks lists. There is no active
/// phrasebook, so rows have no star; taps speak and holding a Phrase opens its breakdown.
struct LanguageBrowseView: View {
    let lang: Lang

    @Environment(LibraryModel.self) private var library

    /// Web's virtual deck id; the breakdown finds no stored phrasebook for it.
    private var virtualDeckId: String { "lang:\(lang.rawValue)" }

    private static let sections: [(type: CardType, title: String)] = [
        (.phrase, "Translations"),
        (.word, "Words"),
        (.chunk, "Chunks"),
    ]

    var body: some View {
        let entries = library.graph.entries(lang: lang)
        let sections = Self.sections
            .map { section in (title: section.title, entries: entries.filter { $0.card.type == section.type }) }
            .filter { !$0.entries.isEmpty }

        PhrasebookFrame(
            title: "All \(lang.displayName) Cards",
            lang: lang,
            illustration: nil
        ) {
            VStack(alignment: .leading, spacing: 0) {
                if sections.isEmpty {
                    Text("No cards in this library.")
                        .foregroundStyle(Theme.textSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(20)
                } else {
                    ForEach(sections, id: \.title) { section in
                        Text(verbatim: section.title)
                            .textCase(.uppercase)
                            .font(.system(size: 14, weight: .semibold))
                            .tracking(0.56)
                            .foregroundStyle(Theme.textSecondary)
                            .padding(.horizontal, 20)
                            .padding(.top, 16)
                            .padding(.bottom, 6)
                            .accessibilityAddTraits(.isHeader)
                        VStack(spacing: 8) {
                            ForEach(section.entries) { entry in
                                CardRowView(entry: entry, readingDisplay: .reading, deckId: virtualDeckId, style: .browse)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 16)
            .padding(.bottom, 48)
        } footer: {
            EmptyView()
        }
    }
}
