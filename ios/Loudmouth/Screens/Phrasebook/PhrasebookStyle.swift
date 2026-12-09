import SwiftUI
import LoudmouthCore

/// Phrasebook-view metrics, type, and small helpers from `web/app/src/styles/textbook-content.css`,
/// `components.css`, and the content-pane modules. Colors come from `Theme`; the gray primitives
/// `Theme` does not name live here.
enum PhrasebookStyle {
    /// `--gray-200` (#e2e7f0): card group borders, hairlines.
    static let gray200 = Color(.sRGB, red: 0.8862, green: 0.9059, blue: 0.9412, opacity: 1)
    /// `--gray-400`.
    static let gray400 = Theme.textTertiary
    /// `--gray-500 / .3`: the chapter sheet scrim.
    static let scrim = Theme.textSecondary.opacity(0.3)

    /// Header switches from bubble to bar past this offset…
    static let collapseAt: CGFloat = 150
    /// …and back below this one; the gap prevents flicker.
    static let expandAt: CGFloat = 110
    /// Where the white reading surface starts below the illustration (`--phrasebook-content-top`).
    static let contentTop: CGFloat = 360
    /// Display height of the tallest stamp in the header's stamp lattice; one scale for every stamp.
    static let stampHeight: CGFloat = 100

    /// Roboto Condensed labels (system condensed width stands in).
    static func condensed(_ size: CGFloat, weight: Font.Weight = .medium) -> Font {
        .system(size: size, weight: weight).width(.condensed)
    }

    /// Manrope body text (system font stands in).
    static func body(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight)
    }

    /// `plural` from `chapter-card.ts`: "1 word", "3 words".
    static func plural(_ count: Int, _ word: String) -> String {
        "\(count) \(word)\(count == 1 ? "" : "s")"
    }

    /// The message shown for a failed library change (web `errorMessage`).
    static func errorMessage(_ error: Error) -> String {
        if let localized = error as? LocalizedError, let description = localized.errorDescription { return description }
        if let library = error as? LibraryError { return library.description }
        let description = error.localizedDescription
        return description.isEmpty ? "The change could not be saved." : description
    }

    /// Topic and word-family label used by Starred items, e.g. "Ordering drinks · Drinks" (web `entryContextLabel`).
    static func entryContextLabel(_ entry: LibraryEntry, chapters: [DeckChapter]) -> String {
        let groupId = entry.wordPlacement?.groupId ?? entry.occurrence?.groupId
        var topics: [Topic] = []
        for chapter in chapters {
            if case let .category(category) = chapter { topics = category.topics; break }
        }
        guard let topic = topics.first(where: { $0.groupId == groupId }) else {
            return chapters.first { chapter in
                switch chapter {
                case .starred, .category: false
                default: chapter.entries.contains { $0.key == entry.key }
                }
            }?.title ?? ""
        }
        if let placement = entry.wordPlacement,
           let family = topic.words.first(where: { $0.id == placement.familyId })?.title, !family.isEmpty {
            return "\(topic.title) · \(family)"
        }
        return topic.title
    }
}
