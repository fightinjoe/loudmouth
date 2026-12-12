import SwiftUI
import ImageIO
import LoudmouthCore

/// Stamps cut from a stamp sprite and inked (web stamp renderer): each base mask in its tinted base colour,
/// with the accent mask on top in the palette accent. The sprite's alpha is the ink coverage; its colour is
/// ignored. Built once per artwork off the main actor, then drawn as plain images.
struct InkedStamps: @unchecked Sendable {
    let layout: StampLayout
    /// Inked image per stamp at sprite resolution; nil for stamps not requested or not cut.
    let images: [CGImage?]

    /// Decodes the sprite and inks every stamp, or only `only`. Nil when the sprite does not decode.
    static func render(_ artwork: StampArtwork, color: ArtworkColor, only: Int? = nil) -> InkedStamps? {
        guard let palette = artworkPalette[color], let data = artwork.sprite.pngData,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let sprite = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
        let accent = cgColor(palette.accent)
        let images = artwork.layout.stamps.enumerated().map { index, stamp -> CGImage? in
            guard only == nil || only == index else { return nil }
            return ink(sprite, stamp, base: cgColor(palette.base(tint: stamp.tint)), accent: accent)
        }
        return InkedStamps(layout: artwork.layout, images: images)
    }

    private static func cgColor(_ color: OklchColor) -> CGColor {
        let srgb = color.srgb
        return CGColor(srgbRed: srgb.red, green: srgb.green, blue: srgb.blue, alpha: 1)
    }

    private static func ink(_ sprite: CGImage, _ stamp: StampPlacement, base: CGColor, accent: CGColor) -> CGImage? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: nil, width: stamp.width, height: stamp.height, bitsPerComponent: 8, bytesPerRow: 0,
                space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return nil }
        let bounds = CGRect(x: 0, y: 0, width: stamp.width, height: stamp.height)
        func layer(_ slot: SpriteSlot, _ color: CGColor) {
            let rect = CGRect(x: slot.x, y: slot.y, width: stamp.width, height: stamp.height)
            guard let mask = sprite.cropping(to: rect) else { return }
            context.beginTransparencyLayer(auxiliaryInfo: nil)
            context.draw(mask, in: bounds)
            context.saveGState()
            context.setBlendMode(.sourceIn)
            context.setFillColor(color)
            context.fill(bounds)
            context.restoreGState()
            context.endTransparencyLayer()
        }
        layer(stamp.base, base)
        if let slot = stamp.accent { layer(slot, accent) }
        return context.makeImage()
    }
}

/// The tiled stamp pattern filling its frame on a white background, the tallest stamp at
/// `PhrasebookStyle.stampHeight` (88 pt). Uses the packed 1× diagonal tile when present and falls
/// back to the jittered staggered-rows lattice otherwise.
struct StampTile: View {
    let stamps: InkedStamps

    var body: some View {
        Canvas { context, size in
            let layout = stamps.layout
            let resolved = stamps.images.map { image in
                image.map { context.resolve(Image(decorative: $0, scale: 1).interpolation(.high)) }
            }
            for item in layout.tile(width: size.width, height: size.height, scale: layout.scale(tallest: PhrasebookStyle.stampHeight)) {
                guard let image = resolved[item.stamp] else { continue }
                let rect = CGRect(x: item.x, y: item.y, width: item.width, height: item.height)
                if item.rotation != 0 {
                    var rotated = context
                    rotated.translateBy(x: rect.midX, y: rect.midY)
                    rotated.rotate(by: .degrees(item.rotation))
                    rotated.draw(image, in: CGRect(x: -rect.width / 2, y: -rect.height / 2, width: rect.width, height: rect.height))
                } else {
                    context.draw(image, in: rect)
                }
            }
        }
        .background(Theme.bgSurface)
    }
}
