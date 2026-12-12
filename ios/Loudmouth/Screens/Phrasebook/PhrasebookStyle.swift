import SwiftUI
import LoudmouthCore

/// Phrasebook-view metrics, type, and small helpers from `web/app/src/styles/textbook-content.css`,
/// `components.css`, and the content-pane modules.
enum PhrasebookStyle {
    /// `--gray-200` (#e2e7f0): card group borders, hairlines.
    static let gray200 = Theme.textbookRule
    /// `--gray-400`.
    static let gray400 = Theme.textTertiary
    /// `--gray-500 / .3`: modal scrim.
    static let scrim = Theme.textSecondary.opacity(0.3)

    /// Where the reading surface starts below the illustration (`--phrasebook-content-top`).
    static let contentTop: CGFloat = 412
    /// Slim collapsed title bar height excluding top safe area (`--phrasebook-titlebar-height`).
    static let titleBarHeight: CGFloat = 64
    /// Sticky category tabs height (`--phrasebook-tabs-height`).
    static let tabsHeight: CGFloat = 41
    /// Swipe-to-star tray width (`--card-tray-width`).
    static let cardTrayWidth: CGFloat = 64
    /// Display height of the tallest stamp in the header's stamp tile (`STAMP_DISPLAY_HEIGHT`, 88 pt).
    static let stampHeight: CGFloat = CGFloat(stampDisplayHeight)

    /// Number of cards visible in a section's initial `peek` state (`PEEK_CARD_LIMIT`).
    static let peekCardLimit: Int = 2

    /// Raw pull distance required to break through the header detent (`DETENT_PX`).
    static let detentThreshold: CGFloat = 56
    /// Immediate rubber-band resistance multiplier before breakaway (`RESISTANCE_GIVE`).
    static let detentResistanceGive: CGFloat = 0.34
    /// Overpull rubber-band multiplier (`OVERPULL_GIVE`).
    static let detentOverpullGive: CGFloat = 0.16
    /// Crisp pop duration once the detent breaks (`POP_MS`).
    static let detentPopDuration: Double = 0.17
    /// Crisp snap-back duration when released below the detent (`REBOUND_MS`).
    static let detentReboundDuration: Double = 0.13
    /// Illustration parallax factor during header collapse (`PARALLAX_FACTOR`).
    static let detentParallaxFactor: CGFloat = 0.5
    /// Asymptotic rubber-band curve matching `web/app/src/panes/phrasebook-detent.ts`.
    static func rubberBand(_ raw: CGFloat, threshold: CGFloat = detentThreshold, give: CGFloat = detentResistanceGive) -> CGFloat {
        guard raw > 0 else { return 0 }
        let cap = threshold * give * 1.45
        return (cap * raw * give) / (cap + raw * give)
    }

    /// Roboto Condensed labels (system condensed width stands in).
    static func condensed(_ size: CGFloat, weight: Font.Weight = .medium) -> Font {
        .system(size: size, weight: weight).width(.condensed)
    }

    /// Manrope body text (system font stands in).
    static func body(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight)
    }

    /// Inter 300 italic English translations (`.card-term-english`).
    static func translation(_ size: CGFloat = 18) -> Font {
        .system(size: size, weight: .light).italic()
    }

    /// Inter 300 Word definitions and grammar notes (`.card-term-definition`).
    static func definition(_ size: CGFloat = 14) -> Font {
        .system(size: size, weight: .light)
    }

    /// `"1 word"`, `"3 words"`.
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
}
