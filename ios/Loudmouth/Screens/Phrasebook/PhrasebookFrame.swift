import SwiftUI
import ImageIO
import LoudmouthCore

/// The phrasebook reading frame (web `renderDeckBody` + `renderPhrasebookTitle`): a fixed title layer
/// over a scroller whose illustration and target-language pill scroll with the white reading surface,
/// then an optional footer (error line, Review tray). Language browse uses the same frame.
struct PhrasebookFrame<Surface: View, Footer: View>: View {
    let title: String
    let lang: Lang
    let illustration: DeckIllustration?
    /// Shows the Settings button when set (stored phrasebooks only).
    var onSettings: (() -> Void)?
    /// The chapter sheet is open: the landing, title layer, and footer ignore input and VoiceOver.
    var isInert: Bool = false
    @ViewBuilder var surface: () -> Surface
    @ViewBuilder var footer: () -> Footer

    @Environment(PaneRouter.self) private var router
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isCollapsed = false
    /// Top content inset the scroll view applies on its own (0 until measured); the lead shrinks by it
    /// so the reading surface starts at the same screen position either way.
    @State private var scrollInsetTop: CGFloat = 0

    var body: some View {
        GeometryReader { proxy in
            let safeTop = proxy.safeAreaInsets.top
            let width = proxy.size.width
            ZStack(alignment: .top) {
                VStack(spacing: 0) {
                    reader(safeTop: safeTop, width: width, height: proxy.size.height)
                    footer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .ignoresSafeArea(.container, edges: .top)
                PhrasebookTitleLayer(
                    title: title,
                    safeTop: safeTop,
                    width: width,
                    isCollapsed: isCollapsed,
                    onLibrary: { router.revealNavigation() },
                    onSettings: onSettings
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .ignoresSafeArea(.container, edges: .top)
            }
            .allowsHitTesting(!isInert)
            .accessibilityHidden(isInert)
        }
        .ignoresSafeArea(.container, edges: .top)
        .background(Theme.bgSurface)
    }

    private func reader(safeTop: CGFloat, width: CGFloat, height: CGFloat) -> some View {
        let leadTop = max(0, safeTop - scrollInsetTop)
        let leadHeight = PhrasebookStyle.contentTop + leadTop
        return ScrollView(.vertical) {
            VStack(spacing: 0) {
                ZStack(alignment: .topTrailing) {
                    PhrasebookIllustration(illustration: illustration)
                        .frame(width: width, height: leadHeight + 28)
                        .mask(HeaderMaskShape())
                        .accessibilityHidden(true)
                    Text(verbatim: "\(lang.displayName) \(lang.flag)")
                        .textCase(.uppercase)
                        .font(PhrasebookStyle.condensed(14))
                        .foregroundStyle(Theme.phrasebookAccent)
                        .padding(.vertical, 4)
                        .padding(.horizontal, 12)
                        .background(Theme.phrasebookAccentSoft, in: Capsule())
                        .overlay(Capsule().strokeBorder(Theme.bgSurface, lineWidth: 2))
                        .padding(.top, leadTop + 195)
                        .padding(.trailing, 24)
                }
                .frame(width: width, height: leadHeight, alignment: .top)

                surface()
                    .frame(maxWidth: .infinity, alignment: .top)
                    .padding(.top, 7)
                    .padding(.bottom, 36)
                    .frame(minHeight: max(0, height - PhrasebookStyle.contentTop), alignment: .top)
                    .background(Theme.bgSurface)
            }
        }
        .scrollIndicators(.hidden)
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentInsets.top
        } action: { _, inset in
            scrollInsetTop = inset
        }
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top
        } action: { _, offset in
            let next = isCollapsed ? offset >= PhrasebookStyle.expandAt : offset > PhrasebookStyle.collapseAt
            guard next != isCollapsed else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { isCollapsed = next }
        }
    }
}

// MARK: - Title layer

/// Bubble title with Library and Settings; past the collapse threshold a slim single-line bar replaces it.
private struct PhrasebookTitleLayer: View {
    let title: String
    let safeTop: CGFloat
    let width: CGFloat
    let isCollapsed: Bool
    let onLibrary: () -> Void
    let onSettings: (() -> Void)?

    var body: some View {
        ZStack(alignment: .top) {
            bubble
                .opacity(isCollapsed ? 0 : 1)
                .offset(y: isCollapsed ? -24 : 0)
                .allowsHitTesting(!isCollapsed)
            minibar
                .opacity(isCollapsed ? 1 : 0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            controls
        }
        .frame(width: width, height: 248 + safeTop, alignment: .top)
        .clipped()
    }

    private var bubble: some View {
        ZStack(alignment: .top) {
            BubbleShape()
                .fill(LinearGradient(
                    stops: [
                        .init(color: Theme.phrasebookBubbleTop, location: 73.5 / 265.446),
                        .init(color: Theme.phrasebookBubbleBottom, location: 248.87 / 265.446),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                ))
                .overlay(BubbleShape().stroke(Color.white, lineWidth: 8).clipShape(BubbleShape()))
                .compositingGroup()
                .shadow(color: .black.opacity(0.25), radius: 5, x: 0, y: 4)
                .frame(width: width * 1.06, height: 248)
                .offset(y: safeTop - 8)

            Text(verbatim: title)
                .font(Theme.headingFont(size: min(max(22, width * 0.07), 32)))
                .lineSpacing(4)
                .foregroundStyle(Theme.phrasebookAccent)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .frame(width: max(0, width - 64))
                .rotationEffect(.degrees(-4))
                .padding(.top, safeTop + 60)
                .accessibilityAddTraits(.isHeader)
        }
        .frame(width: width, alignment: .top)
    }

    private var minibar: some View {
        Text(verbatim: title)
            .font(Theme.headingFont(size: 18))
            .foregroundStyle(Theme.phrasebookAccent)
            .multilineTextAlignment(.center)
            .lineLimit(1)
            .padding(.horizontal, 64)
            .padding(.bottom, 18)
            .frame(width: width, height: safeTop + 64, alignment: .bottom)
            .background(Theme.bgSurface.opacity(0.96))
            .overlay(alignment: .bottom) {
                Rectangle().fill(PhrasebookStyle.gray200).frame(height: 1).offset(y: 1)
            }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            iconButton("line.3.horizontal", label: "Library", action: onLibrary)
            Spacer(minLength: 0)
            if let onSettings {
                iconButton("gearshape", label: "Phrasebook settings", action: onSettings)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, safeTop + 8)
    }

    private func iconButton(_ systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(Theme.phrasebookAccent)
                .frame(width: 44, height: 44)
                .background(Theme.bgSurface, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(label))
    }
}

/// Speech-bubble outline from Figma v04 (`BUBBLE_PATH`, viewBox 426 × 265.446), stretched to its frame.
private struct BubbleShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 426
        let sy = rect.height / 265.446
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
        var path = Path()
        path.move(to: p(414, 141.097))
        path.addCurve(to: p(376.681, 181.007), control1: p(414, 162.147), control2: p(397.684, 179.596))
        path.addLine(to: p(132.838, 197.384))
        path.addCurve(to: p(138.102, 248.87), control1: p(127.91, 203.921), control2: p(114.137, 226.458))
        path.addCurve(to: p(81.4648, 200.834), control1: p(97.3941, 244.815), control2: p(83.9774, 208.898))
        path.addLine(to: p(54.6807, 202.634))
        path.addCurve(to: p(12, 162.724), control1: p(31.5864, 204.185), control2: p(12.0002, 185.87))
        path.addLine(to: p(12, 8))
        path.addLine(to: p(414, 8))
        path.closeSubpath()
        return path
    }
}

/// `header-mask.svg` (833.795 × 321.066) at `calc(50% + 33px) 100%`, unscaled and not repeated:
/// the illustration shows only inside it, ending in a torn lower edge.
private struct HeaderMaskShape: Shape {
    func path(in rect: CGRect) -> Path {
        let left = rect.minX + (rect.width - 833.795) / 2 + 33
        let top = rect.maxY - 321.066
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: left + x, y: top + y) }
        var path = Path()
        path.move(to: p(0, 321.066))
        path.addLine(to: p(151.344, 321.066))
        path.addLine(to: p(194.5, 285.5))
        path.addLine(to: p(244.5, 273))
        path.addLine(to: p(286.5, 300.5))
        path.addLine(to: p(343, 283))
        path.addLine(to: p(376, 308))
        path.addLine(to: p(435.5, 290.5))
        path.addLine(to: p(490.5, 290.5))
        path.addLine(to: p(728.5, 269.5))
        path.addLine(to: p(833.795, 0))
        path.addLine(to: p(0, 0))
        path.closeSubpath()
        return path
    }
}

// MARK: - Illustration

/// Ready stamp artwork tiles the header as the stamp lattice; a ready legacy watercolor cover fills it without
/// repeating; missing, pending, failed, or undecodable artwork shows the repeating static frog paper. The
/// artwork is decoded once per request off the main actor.
struct PhrasebookIllustration: View {
    let illustration: DeckIllustration?
    @State private var decoded: DecodedArt?

    private enum Art {
        case watercolor(CGImage)
        case stamps(InkedStamps)
    }

    private struct DecodedArt {
        let requestId: String
        let art: Art
    }

    private var readyKey: String? {
        guard let illustration, illustration.isReady else { return nil }
        return illustration.requestId
    }

    var body: some View {
        ZStack {
            if let decoded, decoded.requestId == readyKey {
                switch decoded.art {
                case let .watercolor(image):
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .scaledToFill()
                case let .stamps(stamps):
                    StampTile(stamps: stamps)
                }
            } else {
                PaperPattern()
            }
        }
        .clipped()
        .task(id: readyKey) {
            guard let key = readyKey, let illustration else { return }
            if decoded?.requestId == key { return }
            let art = await Task.detached(priority: .userInitiated) { Self.decode(illustration) }.value
            if let art, !Task.isCancelled { decoded = DecodedArt(requestId: key, art: art) }
        }
    }

    nonisolated private static func decode(_ illustration: DeckIllustration) -> Art? {
        switch illustration {
        case let .watercolor(art):
            guard case let .ready(image) = art.state, let data = image.pngData,
                  let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let cover = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
            return .watercolor(cover)
        case let .stamps(art):
            guard case let .ready(artwork) = art.state else { return nil }
            return InkedStamps.render(artwork, color: art.color).map(Art.stamps)
        }
    }
}

/// The frog paper tiled 746 pt wide from the top center (web `.textbook-pattern`).
struct PaperPattern: View {
    var body: some View {
        Canvas { context, size in
            let image = context.resolve(Image("PhrasebookPaper"))
            let natural = image.size
            guard natural.width > 0, natural.height > 0 else { return }
            let tileWidth: CGFloat = 746
            let tileHeight = tileWidth * natural.height / natural.width
            var startX = (size.width - tileWidth) / 2
            while startX > 0 { startX -= tileWidth }
            var y: CGFloat = 0
            while y < size.height {
                var x = startX
                while x < size.width {
                    context.draw(image, in: CGRect(x: x, y: y, width: tileWidth, height: tileHeight))
                    x += tileWidth
                }
                y += tileHeight
            }
        }
    }
}
