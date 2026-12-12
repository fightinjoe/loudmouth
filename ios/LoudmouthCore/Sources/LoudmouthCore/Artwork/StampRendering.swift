import Foundation

// Platform-independent stamp rendering rules, shared with the web renderer (`web/app/src/components/stamp-art.ts`):
// OKLCH print-ink colours, sRGB gamut fitting, packed 1× diagonal tile and staggered-rows lattice fallback.

/// Gamma-encoded sRGB components from 0 to 1.
public struct SRGBColor: Hashable, Sendable {
    public var red: Double
    public var green: Double
    public var blue: Double
}

extension OklchColor {
    /// Whether this OKLCH colour sits inside the linear sRGB gamut (matching web `inSrgbGamut`).
    public var isInSrgbGamut: Bool {
        let rad = h * .pi / 180
        let a = c * cos(rad)
        let b = c * sin(rad)
        let lc = pow(l + 0.3963377774 * a + 0.2158037573 * b, 3)
        let mc = pow(l - 0.1055613458 * a - 0.0638541728 * b, 3)
        let sc = pow(l - 0.0894841775 * a - 1.2914855480 * b, 3)
        let r = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc
        let g = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc
        let bl = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc
        return r >= -1e-4 && r <= 1 + 1e-4 && g >= -1e-4 && g <= 1 + 1e-4 && bl >= -1e-4 && bl <= 1 + 1e-4
    }

    /// Lowers chroma by binary search until the colour fits sRGB, keeping lightness and hue intact (`fitSrgbGamut`).
    public var fittedToSrgbGamut: OklchColor {
        if isInSrgbGamut { return self }
        var lo = 0.0
        var hi = c
        for _ in 0..<24 {
            let mid = (lo + hi) / 2
            if OklchColor(l: l, c: mid, h: h).isInSrgbGamut { lo = mid }
            else { hi = mid }
        }
        return OklchColor(l: l, c: lo, h: h)
    }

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

/// Original server tint bounds from `api/src/phrasebook-image/stamps.js`, normalized to `[-1, 1]`.
private let serverTintHueMax: Double = 18
private let serverTintLightnessMax: Double = 0.05

extension ArtworkPaletteEntry {
    /// One stamp's print-ink base OKLCH colour (web `stampBaseOklch`): normalizes the server's seeded
    /// tint to `[-1, 1]`, applies the expanded lightness depth (±0.14) and hue swing (±28.8°) with
    /// inverse ink-density chroma coupling, and fits into sRGB.
    public func base(tint: StampTint) -> OklchColor {
        let normH = min(1, max(-1, tint.hue / serverTintHueMax))
        let normL = min(1, max(-1, tint.lightness / serverTintLightnessMax))
        let dh = normH * stampBaseHueSwingDeg
        let dl = normL * stampBaseLightnessSpread
        let chromaScale = min(1.2, max(0.74, 1 - dl * 0.9))
        let hue = ((base.h + dh).truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
        return OklchColor(
            l: min(0.91, max(0.3, base.l + dl)),
            c: min(0.22, max(0, base.c * chromaScale)),
            h: hue
        ).fittedToSrgbGamut
    }
}

/// Displayed height of the tallest stamp in points; every stamp shares the one scale (`STAMP_DISPLAY_HEIGHT`).
public let stampDisplayHeight: Double = 88

/// Fraction of a lattice cell width that odd rows shift horizontally (`STAMP_ROW_STAGGER`).
public let stampRowStagger: Double = 0.29

/// Deterministic per-cell optical jitter wrapped mod `count` so tile seams match cleanly.
public struct StampCellJitter: Hashable, Sendable {
    public var dx: Double
    public var dy: Double
    public var rot: Double
}

public func stampCellJitter(row: Int, column: Int, count: Int) -> StampCellJitter {
    guard count > 0 else { return StampCellJitter(dx: 0, dy: 0, rot: 0) }
    let mRow = Int32(((row % count) + count) % count)
    let mCol = Int32(((column % count) + count) % count)
    var h: Int32 = ((mRow &+ 37) &* 374_761_393) ^ ((mCol &+ 91) &* 668_265_263)
    h = (h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 13)) &* 1_274_126_177
    let u1 = Double(UInt32(bitPattern: h) % 1000) / 1000.0 * 2.0 - 1.0
    h = (h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 15)) &* Int32(bitPattern: 2_246_822_519)
    let u2 = Double(UInt32(bitPattern: h) % 1000) / 1000.0 * 2.0 - 1.0
    h = (h ^ Int32(bitPattern: UInt32(bitPattern: h) >> 16)) &* Int32(bitPattern: 3_266_489_917)
    let u3 = Double(UInt32(bitPattern: h) % 1000) / 1000.0 * 2.0 - 1.0
    return StampCellJitter(dx: u1 * 0.04, dy: u2 * 0.04, rot: u3 * 4.5)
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
    public func scale(tallest: Double = stampDisplayHeight) -> Double {
        tallest / Double(stamps.map(\.height).max() ?? 1)
    }

    /// Every stamp covering `width × height` from the origin: uses the packed 1× diagonal tile when
    /// present, and falls back to the legacy staggered-rows lattice with subtle optical jitter otherwise.
    public func tile(width: Double, height: Double, scale: Double) -> [StampTileItem] {
        let count = stamps.count
        guard count > 0, scale > 0 else { return [] }
        if let diagonal = self.tile {
            return diagonalTile(diagonal, width: width, height: height, scale: scale)
        }
        let cellWidth = Double(lattice.cellWidth)
        let cellHeight = Double(lattice.cellHeight)
        let maxDiag = stamps.map { hypot(Double($0.width), Double($0.height)) }.max() ?? 0
        let reachX = min(2, Int(ceil(maxDiag / cellWidth)))
        let reachY = min(2, Int(ceil(maxDiag / cellHeight)))
        var items: [StampTileItem] = []
        var row = -reachY
        while Double(row - reachY) * cellHeight * scale < height {
            let rowShift = (row & 1) != 0 ? cellWidth * stampRowStagger : 0
            var column = -reachX - 1
            while Double(column - reachX) * cellWidth * scale < width {
                let index = ((row * 3 + column) % count + count) % count
                let stamp = stamps[index]
                let jitter = stampCellJitter(row: row, column: column, count: count)
                let cx = Double(column) * cellWidth + rowShift + cellWidth / 2 + jitter.dx * cellWidth
                let cy = Double(row) * cellHeight + cellHeight / 2 + jitter.dy * cellHeight
                let rad = abs(jitter.rot) * .pi / 180
                let halfW = (Double(stamp.width) * cos(rad) + Double(stamp.height) * sin(rad)) / 2
                let halfH = (Double(stamp.width) * sin(rad) + Double(stamp.height) * cos(rad)) / 2
                let dispCX = cx * scale
                let dispCY = cy * scale
                let dispHalfW = halfW * scale
                let dispHalfH = halfH * scale
                if dispCX - dispHalfW < width && dispCX + dispHalfW > 0
                    && dispCY - dispHalfH < height && dispCY + dispHalfH > 0 {
                    items.append(StampTileItem(
                        stamp: index,
                        x: (cx - Double(stamp.width) / 2) * scale,
                        y: (cy - Double(stamp.height) / 2) * scale,
                        width: Double(stamp.width) * scale,
                        height: Double(stamp.height) * scale,
                        rotation: jitter.rot
                    ))
                }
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
