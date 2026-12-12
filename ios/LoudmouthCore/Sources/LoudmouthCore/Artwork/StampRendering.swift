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

/// One stamp of a tile: its index in `StampLayout.stamps`, its unrotated frame in display units, and
/// any additional clockwise rotation around its centre in degrees.
public struct StampTileItem: Hashable, Sendable {
    public var stamp: Int
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double
    public var rotation: Double

    public init(stamp: Int, x: Double, y: Double, width: Double, height: Double, rotation: Double = 0) {
        self.stamp = stamp
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.rotation = rotation
    }
}

extension StampLayout {
    /// Display units per sprite pixel that show the tallest stamp at `tallest` units; one scale for the
    /// whole tile.
    public func scale(tallest: Double) -> Double {
        tallest / Double(stamps.map(\.height).max() ?? 1)
    }

    /// Every stamp covering `width × height` from the origin: uses the packed 1× diagonal tile when
    /// present, and falls back to the legacy staggered-rows lattice otherwise.
    public func tile(width: Double, height: Double, scale: Double) -> [StampTileItem] {
        let count = stamps.count
        guard count > 0, scale > 0 else { return [] }
        if let diagonal = self.tile {
            return diagonalTile(diagonal, width: width, height: height, scale: scale)
        }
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

    private func diagonalTile(_ diagonal: StampDiagonalTile, width: Double, height: Double, scale: Double) -> [StampTileItem] {
        let tw = diagonal.width * scale
        let th = diagonal.height * scale
        guard tw > 0, th > 0 else { return [] }
        let angleRad = diagonal.angle * .pi / 180
        let cosA = cos(angleRad)
        let sinA = sin(angleRad)
        let corners = [(0.0, 0.0), (width, 0.0), (0.0, height), (width, height)]
        var minU = Double.infinity
        var maxU = -Double.infinity
        var minV = Double.infinity
        var maxV = -Double.infinity
        for (x, y) in corners {
            let u = x * cosA + y * sinA
            let v = -x * sinA + y * cosA
            minU = min(minU, u)
            maxU = max(maxU, u)
            minV = min(minV, v)
            maxV = max(maxV, v)
        }
        let pad = (stamps.map { hypot(Double($0.width), Double($0.height)) }.max() ?? 0) * scale / 2
        let colMin = Int(floor((minU - pad) / tw))
        let colMax = Int(floor((maxU + pad) / tw))
        let rowMin = Int(floor((minV - pad) / th))
        let rowMax = Int(floor((maxV + pad) / th))
        var items: [StampTileItem] = []
        for row in rowMin...rowMax {
            for col in colMin...colMax {
                for placement in diagonal.placements {
                    guard placement.stamp >= 0, placement.stamp < stamps.count else { continue }
                    let stamp = stamps[placement.stamp]
                    let u = (Double(col) * diagonal.width + placement.x) * scale
                    let v = (Double(row) * diagonal.height + placement.y) * scale
                    let cx = u * cosA - v * sinA
                    let cy = u * sinA + v * cosA
                    let sw = Double(stamp.width) * scale
                    let sh = Double(stamp.height) * scale
                    let totalRot = placement.rotation + diagonal.angle
                    let rad = abs(totalRot) * .pi / 180
                    let hx = (sw * cos(rad) + sh * sin(rad)) / 2
                    let hy = (sw * sin(rad) + sh * cos(rad)) / 2
                    if cx + hx > 0 && cx - hx < width && cy + hy > 0 && cy - hy < height {
                        items.append(StampTileItem(
                            stamp: placement.stamp,
                            x: cx - sw / 2,
                            y: cy - sh / 2,
                            width: sw,
                            height: sh,
                            rotation: totalRot
                        ))
                    }
                }
            }
        }
        return items
    }
}
