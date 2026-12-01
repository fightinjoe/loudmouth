import SwiftUI

/// Colors and metrics mirror the web app's design tokens: `web/app/src/styles/variables.css`
/// with the textbook overrides from `web/app/src/styles/textbook.css` (the v4 theme the web
/// app actually renders).
///
/// The web tokens are authored as CSS `hsl()`/hex values. SwiftUI's
/// `Color(hue:saturation:brightness:)` is HSB/HSV, NOT HSL, so each token is converted
/// to sRGB up front and declared with `Color(red:green:blue:)`. `color-mix(in oklab, …)`
/// tints are precomputed the same way.
enum Theme {
    // MARK: Backgrounds
    static let bgPrimary    = rgb(0.9608, 0.9451, 0.9020) // --bg-primary = --textbook-paper #f5f1e6
    static let bgSecondary  = rgb(0.7750, 0.7750, 0.7250) // --beige-400
    static let bgSurface    = Color.white                 // --white
    static let bgSubtle     = rgb(0.9765, 0.9804, 0.9843) // --gray-50
    static let bgMuted      = rgb(0.9484, 0.9569, 0.9716) // --gray-100

    // MARK: Foreground / text
    static let textBody      = rgb(0.0588, 0.0941, 0.1648) // --fg-body (--gray-900)
    static let textSecondary = rgb(0.3921, 0.4431, 0.5451) // --fg-secondary (--gray-500)
    static let textTertiary  = rgb(0.75, 0.75, 0.75)       // --fg-tertiary (--gray-400)
    static let fgCaption     = rgb(0.3921, 0.4431, 0.5451) // --fg-caption (--gray-500)
    static let fgReading     = rgb(0.5200, 0.7840, 1.0000) // --fg-reading (--blue-300)
    static let fgPlaceholder = rgb(0.7959, 0.8233, 0.8821) // --fg-placeholder (--gray-cool-300)

    // MARK: Accent / semantic
    static let accent     = rgb(0.0314, 0.4588, 0.7882) // --accent = --textbook-blue #0875c9
    static let accentTint = rgb(0.8588, 0.9373, 1.0000) // --bg-blue-tint = --textbook-blue-soft #dbefff
    static let danger     = rgb(1.0, 0.3107, 0.12)      // --danger (--red-500)

    /// Figma emphasis family; unlike `accent`, not re-themed by the textbook.
    static let emphasis     = rgb(0.1176, 0.6039, 1.0000) // --fg-emphasis / --bg-emphasis (--blue-500)
    static let emphasisTint = rgb(0.9200, 0.9640, 1.0000) // --bg-emphasis-tint (--blue-100)
    static let bgSpeaker    = rgb(0.8588, 0.9372, 1.0000) // --bg-speaker (--blue-200)
    static let bgDisabled   = rgb(0.7959, 0.8233, 0.8821) // --bg-disabled (--gray-cool-300)

    // MARK: Action-button fills
    static let bgBlue   = accent                        // --bg-blue = --textbook-blue
    static let bgRed    = danger                        // --bg-red
    static let bgYellow = rgb(1.0, 0.8973, 0.12)        // --bg-yellow (--yellow-500)

    // MARK: Borders
    static let border        = rgb(0.8510, 0.8745, 0.8314) // --border-default (textbook #d9dfd4)
    static let borderControl = rgb(0.5805, 0.6275, 0.7215) // --border-control (--gray-cool-400)
    static let divider       = rgb(0.88, 0.88, 0.88)       // --gray-300 (unselected star, hairlines)

    // MARK: Textbook (textbook.css)
    static let textbookPaper     = bgPrimary                        // --textbook-paper
    static let textbookBlue      = accent                           // --textbook-blue
    static let textbookBlueSoft  = accentTint                       // --textbook-blue-soft
    static let textbookGreen     = rgb(0.2353, 0.4667, 0.2510)      // --textbook-green #3c7740
    static let textbookGreenSoft = rgb(0.8275, 0.8824, 0.7961)      // --textbook-green-soft #d3e1cb

    // MARK: Phrasebook view — one accent; every tint derives from it (oklab mixes with white)
    static let phrasebookAccent       = textbookGreen                 // --phrasebook-accent
    static let phrasebookAccent2      = rgb(0.3876, 0.5698, 0.3936)   // --phrasebook-accent-2 (80%)
    static let phrasebookAccentSoft   = rgb(0.8110, 0.8680, 0.8107)   // --phrasebook-accent-soft (24%)
    static let phrasebookAccentWash   = rgb(0.9364, 0.9557, 0.9362)   // --phrasebook-accent-wash (8%)
    static let phrasebookStarBg       = rgb(0.9127, 0.9392, 0.9125)   // --phrasebook-star-bg (11%)
    static let phrasebookStarLine     = rgb(0.8265, 0.8789, 0.8263)   // --phrasebook-star-line (22%)
    static let phrasebookBubbleTop    = phrasebookAccentWash          // --phrasebook-bubble-top (8%)
    static let phrasebookBubbleBottom = phrasebookAccentSoft          // --phrasebook-bubble-bottom (24%)

    // MARK: Metrics
    static let radius: CGFloat = 24      // --radius: sheets, cards, full-width primary buttons
    static let radiusSm: CGFloat = 12    // --radius-sm: selects, small surfaces
    static let radiusPill: CGFloat = 999 // --radius-pill: pill buttons, badges, chips

    /// `--shadow-float: 0 8px 24px hsl(var(--gray-900) / 0.14)`.
    static let shadowFloat = textBody.opacity(0.14)

    /// Textbook headings (`--textbook-heading`: "Hepta Slab", Georgia, serif). The web face is not
    /// bundled; the system serif design stands in.
    static func headingFont(size: CGFloat, weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }

    private static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color {
        Color(.sRGB, red: r, green: g, blue: b, opacity: 1)
    }
}
