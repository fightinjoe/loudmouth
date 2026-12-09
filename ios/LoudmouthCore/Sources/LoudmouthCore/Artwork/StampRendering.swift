import Foundation

// Platform-independent stamp rendering rules, shared with the web renderer (reference implementation
// `api/evals/scripts/stamp-preview.js`): OKLCH colours and the staggered-rows lattice.

/// Gamma-encoded sRGB components from 0 to 1.
public struct SRGBColor: Hashable, Sendable {
    public var red: Double
    public var green: Double
    public var blue: Double
}

extension OklchColor {
    /// OKLCH → sRGB with the reference `oklchToLinear` and `linearToSrgb`; out-of-gamut channels clip.
    /// Lightness is clamped to 0–1, as CSS `oklch()` does.
    public var srgb: SRGBColor {
        let lightness = min(1, max(0, l))
        let radians = h * .pi / 180
        let a = c * cos(radians)
        let b = c * sin(radians)
        let lc = pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
        let mc = pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
        let sc = pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3)
        func encode(_ linear: Double) -> Double {
            let value = min(1, max(0, linear))
            return value <= 0.0031308 ? 12.92 * value : 1.055 * pow(value, 1 / 2.4) - 0.055
        }
        return SRGBColor(
            red: encode(4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc),
            green: encode(-1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc),
            blue: encode(-0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc)
        )
    }
}

extension ArtworkPaletteEntry {
    /// A stamp's base colour: the palette base shifted by the stamp's tint.
    public func base(tint: StampTint) -> OklchColor {
        OklchColor(l: base.l + tint.lightness, c: base.c, h: base.h + tint.hue)
    }
}

/// One stamp of a tile: its index in `StampLayout.stamps` and its frame in display units.
public struct StampTileItem: Hashable, Sendable {
    public var stamp: Int
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double
}

extension StampLayout {
    /// Display units per sprite pixel that show the tallest stamp at `tallest` units; one scale for the
    /// whole tile.
    public func scale(tallest: Double) -> Double {
        tallest / Double(stamps.map(\.height).max() ?? 1)
    }

    /// Every stamp covering `width × height` from the origin: rows of `cellWidth × cellHeight` cells, odd
    /// rows shifted right by half a cell, row `r` column `c` holding stamp `((r * 3 + c) mod n + n) mod n`,
    /// centred in its cell. The pattern repeats exactly.
    public func tile(width: Double, height: Double, scale: Double) -> [StampTileItem] {
        let count = stamps.count
        guard count > 0, scale > 0 else { return [] }
        let cellWidth = Double(lattice.cellWidth)
        let cellHeight = Double(lattice.cellHeight)
        var items: [StampTileItem] = []
        var row = -1
        while Double(row) * cellHeight * scale < height {
            var column = -1
            while Double(column) * cellWidth * scale < width + cellWidth * scale {
                let index = ((row * 3 + column) % count + count) % count
                let stamp = stamps[index]
                let shift = row % 2 != 0 ? cellWidth / 2 : 0
                items.append(StampTileItem(
                    stamp: index,
                    x: (Double(column) * cellWidth + shift + (cellWidth - Double(stamp.width)) / 2) * scale,
                    y: (Double(row) * cellHeight + (cellHeight - Double(stamp.height)) / 2) * scale,
                    width: Double(stamp.width) * scale,
                    height: Double(stamp.height) * scale
                ))
                column += 1
            }
            row += 1
        }
        return items
    }
}
