import SwiftUI
import LoudmouthCore

/// Colors and metrics mirror the web app's design tokens: `web/app/src/styles/variables.css`
/// with the textbook overrides from `web/app/src/styles/textbook.css`.
///
/// The web tokens are authored as CSS `hsl()`/`oklch()`/hex values. SwiftUI's
/// `Color(hue:saturation:brightness:)` is HSB/HSV, NOT HSL, so each token is converted
/// to sRGB up front and declared with `Color(.sRGB, ...)`.
enum Theme {
    // MARK: Backgrounds
    static let bgPrimary     = rgb(0.9608, 0.9451, 0.9020) // --bg-primary = --textbook-paper #f5f1e6
    static let bgSecondary   = rgb(0.7750, 0.7750, 0.7250) // --beige-400
    static let bgSurface     = Color.white                 // --white
    static let bgSubtle      = rgb(0.9765, 0.9804, 0.9843) // --gray-50 #f9fafb
    static let bgCanvasEmpty = rgb(0.9765, 0.9804, 0.9843) // --bg-canvas-empty #f9fafb
    static let bgMuted       = rgb(0.9484, 0.9569, 0.9716) // --gray-100

    // MARK: Foreground / text
    static let textBody      = rgb(0.0588, 0.0941, 0.1648) // --fg-body (--gray-900)
    static let textSecondary = rgb(0.3921, 0.4431, 0.5451) // --fg-secondary (--gray-500)
    static let textTertiary  = rgb(0.75, 0.75, 0.75)       // --fg-tertiary (--gray-400)
    static let fgCaption     = rgb(0.3921, 0.4431, 0.5451) // --fg-caption (--gray-500)
    static let fgReading     = rgb(0.5200, 0.7840, 1.0000) // --fg-reading (--blue-300)
    static let fgPlaceholder = rgb(0.7959, 0.8233, 0.8821) // --fg-placeholder (--gray-cool-300)
    static let fgWarning     = rgb(1.0, 0.3107, 0.12)      // --fg-warning (--red-500)

    // MARK: Accent / semantic
    static let accent     = rgb(0.0314, 0.4588, 0.7882) // --accent = --textbook-blue #0875c9
    static let accentTint = rgb(0.8588, 0.9373, 1.0000) // --bg-blue-tint = --textbook-blue-soft #dbefff
    static let danger     = rgb(1.0, 0.3107, 0.12)      // --danger (--red-500)

    /// Figma emphasis family; unlike `accent`, not re-themed by the textbook.
    static let emphasis           = rgb(0.1176, 0.6039, 1.0000) // --fg-emphasis / --bg-emphasis #1e9aff
    static let emphasisTint       = rgb(0.9200, 0.9640, 1.0000) // --bg-emphasis-tint (--blue-100)
    static let borderEmphasisSoft = rgb(0.5216, 0.7843, 1.0000) // --border-emphasis-soft #85c8ff
    static let bgSpeaker          = rgb(0.8588, 0.9372, 1.0000) // --bg-speaker (--blue-200)
    static let bgDisabled         = rgb(0.7959, 0.8233, 0.8821) // --bg-disabled (--gray-cool-300)

    // MARK: Action-button fills
    static let bgBlue   = accent                  // --bg-blue = --textbook-blue
    static let bgRed    = danger                  // --bg-red
    static let bgYellow = rgb(1.0, 0.8973, 0.12)  // --bg-yellow (--yellow-500)

    // MARK: Borders
    static let border        = rgb(0.8510, 0.8745, 0.8314) // --border-default (#d9dfd4)
    static let borderControl = rgb(0.5805, 0.6275, 0.7215) // --border-control (--gray-cool-400)
    static let divider       = rgb(0.88, 0.88, 0.88)       // --gray-300

    // MARK: Textbook (textbook.css + Figma refinements)
    static let textbookPaper         = bgPrimary                   // --textbook-paper #f5f1e6
    static let textbookBlue          = accent                      // --textbook-blue #0875c9
    static let textbookBlueSoft      = accentTint                  // --textbook-blue-soft #dbefff
    static let textbookGreen         = rgb(0.2353, 0.4667, 0.2510) // --textbook-green #3c7740
    static let textbookGreenSoft     = rgb(0.8275, 0.8824, 0.7961) // --textbook-green-soft #d3e1cb
    static let textbookCard          = rgb(0.9765, 0.9804, 0.9843) // --textbook-card #f9fafb
    static let textbookSheet         = rgb(0.9176, 0.9255, 0.9451) // --textbook-sheet #eaecf1
    static let textbookRule          = rgb(0.8863, 0.9059, 0.9412) // --textbook-rule #e2e7f0
    static let textbookSpeakerEdge   = rgb(0.6745, 0.7137, 0.7843) // --textbook-speaker-edge #acb6c8
    static let textbookIcon          = rgb(0.4353, 0.4980, 0.6235) // --textbook-icon #6f7f9f
    static let textbookHighlight     = rgb(0.7216, 0.8745, 1.0000) // --textbook-highlight #b8dfff
    static let textbookHighlightEdge = emphasis                    // --textbook-highlight-edge #1e9aff

    // MARK: Speech bubble (home / library yellow fill)
    static let homeBubbleTop    = rgb(0.9882, 0.9804, 0.9098) // #FCFAE8
    static let homeBubbleBottom = rgb(0.9765, 0.9608, 0.8235) // #F9F5D2

    // MARK: Default green phrasebook palette (fallback when no stamp artwork color exists)
    static let defaultPhrasebookPalette = PhrasebookPalette(color: .green)

    // MARK: Metrics
    static let radius: CGFloat = 24      // --radius: sheets, cards, full-width primary buttons
    static let radiusSm: CGFloat = 12    // --radius-sm: selects, small surfaces
    static let radiusPill: CGFloat = 999 // --radius-pill: pill buttons, badges, chips

    /// `--shadow-float: 0 8px 24px hsl(var(--gray-900) / 0.14)`.
    static let shadowFloat = textBody.opacity(0.14)

    /// Textbook headings (`--textbook-heading`: "Hepta Slab", Georgia, serif).
    static func headingFont(size: CGFloat, weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }

    static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color {
        Color(.sRGB, red: r, green: g, blue: b, opacity: 1)
    }

    static func color(from oklch: OklchColor) -> Color {
        let srgb = oklch.srgb
        return rgb(srgb.red, srgb.green, srgb.blue)
    }

    /// Exact CSS `color-mix(in oklab, base (weight*100)%, white)`: white in OKLab is (L=1, a=0, b=0),
    /// so mixing linearly scales chroma by `weight` and interpolates lightness toward 1.0.
    static func oklabMixWithWhite(_ base: OklchColor, weight: Double) -> Color {
        color(from: OklchColor(
            l: base.l * weight + (1.0 - weight),
            c: base.c * weight,
            h: base.h
        ))
    }
}

/// Per-phrasebook `--phrasebook-*` tokens derived from `ARTWORK_PALETTE[color].ui` (`textbook.css`).
struct PhrasebookPalette: Equatable, Sendable {
    let color: ArtworkColor
    let accent: Color
    let accent2: Color
    let accentSoft: Color
    let accentWash: Color
    let starBg: Color
    let starLine: Color
    let bubbleTop: Color
    let bubbleBottom: Color

    init(color: ArtworkColor) {
        self.color = color
        let ui = artworkPalette[color]?.ui ?? artworkPalette[.green]!.ui
        accent = Theme.color(from: ui)
        accent2 = Theme.oklabMixWithWhite(ui, weight: 0.80)
        accentSoft = Theme.oklabMixWithWhite(ui, weight: 0.16)
        accentWash = Theme.oklabMixWithWhite(ui, weight: 0.07)
        starBg = Theme.oklabMixWithWhite(ui, weight: 0.09)
        starLine = Theme.oklabMixWithWhite(ui, weight: 0.20)
        bubbleTop = Theme.bgSurface
        bubbleBottom = Theme.oklabMixWithWhite(ui, weight: 0.11)
    }

    static func forIllustration(_ illustration: DeckIllustration?) -> PhrasebookPalette {
        if case let .stamps(art) = illustration {
            return PhrasebookPalette(color: art.color)
        }
        return Theme.defaultPhrasebookPalette
    }
}

private struct PhrasebookPaletteKey: EnvironmentKey {
    static let defaultValue = Theme.defaultPhrasebookPalette
}

extension EnvironmentValues {
    var phrasebookPalette: PhrasebookPalette {
        get { self[PhrasebookPaletteKey.self] }
        set { self[PhrasebookPaletteKey.self] = newValue }
    }
}
