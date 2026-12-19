import SwiftUI
import ImageIO
import LoudmouthCore

/// The shared phrasebook reader frame (Figma 1376:37362; web `content-pane.ts` + `phrasebook-scroll.ts`).
/// Powers both stored phrasebooks and the read-only Language Starred view.
///
/// Single native `ScrollView` with shared `headerMotion`:
/// - `0.5×` artwork parallax on the lead illustration (`412 + safeTop`).
/// - Non-overlapping 120 pt bubble-to-minibar crossfade before the tabs pin under the 64 pt minibar.
/// - 150 / 110 pt collapse hysteresis so the slim bar does not flicker.
/// - Switching tabs while the tabs are pinned jumps to the top of the new tab without pulling the hero back.
struct PhrasebookReaderFrame<Content: View>: View {
    let title: String
    let lang: Lang
    let illustration: DeckIllustration?
    let tabs: [DeckTab]
    let activeTab: TabKey
    var isEditing: Bool = false
    var isSaving: Bool = false
    var initialCollapsed: Bool = false
    var onHeaderCollapsedChange: ((Bool) -> Void)? = nil
    var onSelectTab: (TabKey) -> Void
    var onLibrary: () -> Void
    var onSettings: (() -> Void)? = nil
    var onCancelEdit: (() -> Void)? = nil
    var onDoneEdit: (() -> Void)? = nil
    var scrollToId: String? = nil
    var scrollTrigger: Int = 0
    @ViewBuilder var content: () -> Content

    @Environment(\.phrasebookPalette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var isCollapsed: Bool
    @State private var scrollOffset: CGFloat
    @State private var scrollPosition: ScrollPosition
    @State private var didRestoreInitialScroll = false

    private static var snapY: CGFloat { PhrasebookStyle.contentTop - PhrasebookStyle.titleBarHeight } // 348

    init(
        title: String,
        lang: Lang,
        illustration: DeckIllustration?,
        tabs: [DeckTab],
        activeTab: TabKey,
        isEditing: Bool = false,
        isSaving: Bool = false,
        initialCollapsed: Bool = false,
        onHeaderCollapsedChange: ((Bool) -> Void)? = nil,
        onSelectTab: @escaping (TabKey) -> Void,
        onLibrary: @escaping () -> Void,
        onSettings: (() -> Void)? = nil,
        onCancelEdit: (() -> Void)? = nil,
        onDoneEdit: (() -> Void)? = nil,
        scrollToId: String? = nil,
        scrollTrigger: Int = 0,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.title = title
        self.lang = lang
        self.illustration = illustration
        self.tabs = tabs
        self.activeTab = activeTab
        self.isEditing = isEditing
        self.isSaving = isSaving
        self.initialCollapsed = initialCollapsed
        self.onHeaderCollapsedChange = onHeaderCollapsedChange
        self.onSelectTab = onSelectTab
        self.onLibrary = onLibrary
        self.onSettings = onSettings
        self.onCancelEdit = onCancelEdit
        self.onDoneEdit = onDoneEdit
        self.scrollToId = scrollToId
        self.scrollTrigger = scrollTrigger
        self.content = content
        _isCollapsed = State(initialValue: initialCollapsed)
        _scrollOffset = State(initialValue: initialCollapsed ? Self.snapY : 0)
        _scrollPosition = State(initialValue: ScrollPosition(y: initialCollapsed ? Self.snapY : 0))
    }

    private var motion: HeaderMotion {
        headerMotion(
            y: Double(scrollOffset),
            snapY: Double(Self.snapY),
            wasCollapsed: isCollapsed,
            reducedMotion: reduceMotion
        )
    }

    private var tabsPinned: Bool {
        scrollOffset >= Self.snapY
    }

    var body: some View {
        GeometryReader { proxy in
            let safeTop = proxy.safeAreaInsets.top
            let width = proxy.size.width
            let totalHeight = proxy.size.height + safeTop + proxy.safeAreaInsets.bottom
            let minPageHeight = max(0, totalHeight - (safeTop + PhrasebookStyle.titleBarHeight + PhrasebookStyle.tabsHeight))

            ZStack(alignment: .top) {
                // Layer 1: Single native reader scroller (hero + tabs + active category content).
                ScrollViewReader { scrollProxy in
                    ScrollView(.vertical) {
                        VStack(spacing: 0) {
                            hero(safeTop: safeTop, width: width)

                            tabBar(width: width)
                                .opacity(tabsPinned ? 0 : 1)
                                .allowsHitTesting(!tabsPinned)

                            content()
                                .frame(width: width, alignment: .topLeading)
                                .frame(minHeight: minPageHeight, alignment: .topLeading)
                                .background(Theme.bgSurface)
                        }
                    }
                    .scrollPosition($scrollPosition)
                    .scrollIndicators(.hidden)
                    .background(Theme.bgSurface)
                    .ignoresSafeArea(.container, edges: .top)
                    .onScrollGeometryChange(for: CGFloat.self) { geo in
                        geo.contentOffset.y + geo.contentInsets.top
                    } action: { _, offset in
                        scrollOffset = offset
                        let nextCollapsed = headerMotion(
                            y: Double(offset),
                            snapY: Double(Self.snapY),
                            wasCollapsed: isCollapsed,
                            reducedMotion: reduceMotion
                        ).collapsed
                        if nextCollapsed != isCollapsed {
                            isCollapsed = nextCollapsed
                            onHeaderCollapsedChange?(nextCollapsed)
                        }
                    }
                    .task {
                        guard !didRestoreInitialScroll else { return }
                        didRestoreInitialScroll = true
                        if initialCollapsed {
                            await Task.yield()
                            scrollPosition.scrollTo(y: Self.snapY)
                        }
                    }
                    .onChange(of: activeTab) { _, _ in
                        if scrollOffset >= Self.snapY {
                            scrollPosition.scrollTo(y: Self.snapY)
                        }
                    }
                    .onChange(of: isEditing) { _, editing in
                        if editing && scrollOffset < Self.snapY {
                            scrollPosition.scrollTo(y: Self.snapY)
                        }
                    }
                    .onChange(of: scrollTrigger) { _, _ in
                        guard let scrollToId else { return }
                        if scrollOffset < Self.snapY {
                            scrollPosition.scrollTo(y: Self.snapY)
                        }
                        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
                            scrollProxy.scrollTo(scrollToId, anchor: .center)
                        }
                    }
                }

                // Layer 2: Slim single-line collapsed title bar (tapping scrolls back to top).
                minibar(safeTop: safeTop, width: width)
                    .opacity(motion.minibarOpacity)
                    .allowsHitTesting(motion.minibarOpacity > 0.5 && !isEditing)
                    .onTapGesture {
                        guard !isEditing else { return }
                        if reduceMotion {
                            scrollPosition.scrollTo(y: 0)
                        } else {
                            withAnimation(.easeOut(duration: 0.25)) {
                                scrollPosition.scrollTo(y: 0)
                            }
                        }
                    }
                    .accessibilityHidden(motion.minibarOpacity <= 0.5)

                // Layer 3: Pinned category tabs flush beneath the slim title bar once scrolled past snapY.
                if tabsPinned {
                    tabBar(width: width)
                        .padding(.top, safeTop + PhrasebookStyle.titleBarHeight)
                }

                // Layer 4: Fixed topbar controls (Library left; Settings or Cancel/Done right).
                topbarControls(safeTop: safeTop)
            }
            .frame(width: width, height: totalHeight, alignment: .top)
            .clipped()
            .background(Theme.bgSurface)
            .ignoresSafeArea(.container, edges: [.top, .bottom])
        }
    }

    // MARK: Hero

    private func hero(safeTop: CGFloat, width: CGFloat) -> some View {
        let totalHeight = PhrasebookStyle.contentTop + safeTop
        let parallax = CGFloat(motion.artOffset)
        let bubbleWidth = min(396, max(280, width - 8))
        let titleFontSize = min(max(20, width * 0.062), 28)

        return ZStack(alignment: .top) {
            PhrasebookIllustration(illustration: illustration)
                .frame(width: width, height: totalHeight + 180)
                .offset(y: parallax)
                .frame(width: width, height: totalHeight, alignment: .top)
                .clipped()
                .accessibilityHidden(true)

            SpeechBubbleView(
                topColor: palette.bubbleTop,
                bottomColor: palette.bubbleBottom,
                width: bubbleWidth,
                height: 244
            ) {
                Text(verbatim: title)
                    .font(Theme.headingFont(size: titleFontSize, weight: .semibold))
                    .lineSpacing(3)
                    .foregroundStyle(palette.accent)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .accessibilityAddTraits(.isHeader)
            }
            .padding(.top, safeTop + 84)
            .opacity(motion.bubbleOpacity)
            .allowsHitTesting(false)

            HStack {
                Spacer()
                HStack(spacing: 4) {
                    Text(verbatim: lang.displayName)
                        .textCase(.uppercase)
                        .font(PhrasebookStyle.condensed(14, weight: .medium))
                        .foregroundStyle(palette.accent)
                    Text(verbatim: lang.flag)
                        .font(.system(size: 14))
                }
                .padding(.vertical, 4)
                .padding(.horizontal, 12)
                .background(palette.accentSoft, in: Capsule())
                .overlay(Capsule().strokeBorder(Theme.bgSurface, lineWidth: 2))
            }
            .padding(.top, safeTop + 314)
            .padding(.trailing, 20)
            .allowsHitTesting(false)
        }
        .frame(width: width, height: totalHeight, alignment: .top)
        .clipped()
    }

    // MARK: Collapsed Minibar & Topbar Controls

    private func minibar(safeTop: CGFloat, width: CGFloat) -> some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: safeTop)
            Text(verbatim: title)
                .font(PhrasebookStyle.condensed(22, weight: .medium))
                .foregroundStyle(Theme.textBody)
                .lineLimit(1)
                .padding(.horizontal, isEditing ? 120 : 72)
                .frame(width: width, height: PhrasebookStyle.titleBarHeight)
        }
        .background(Theme.bgSurface.ignoresSafeArea(edges: .top))
    }

    private func topbarControls(safeTop: CGFloat) -> some View {
        let shadowOpacity: Double = isCollapsed ? 0 : 0.22
        return HStack(spacing: 8) {
            if !isEditing {
                Button(action: onLibrary) {
                    Image(systemName: "line.3.horizontal")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 44, height: 44)
                        .background(Theme.bgSurface, in: Circle())
                        .shadow(color: .black.opacity(shadowOpacity), radius: 5)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Library")
            }

            Spacer(minLength: 0)

            if isEditing {
                if let onCancelEdit {
                    Button("Cancel", action: onCancelEdit)
                        .font(PhrasebookStyle.condensed(16, weight: .medium))
                        .foregroundStyle(Theme.fgCaption)
                        .padding(.horizontal, 14)
                        .frame(height: 38)
                        .background(Theme.bgSurface, in: Capsule())
                        .shadow(color: .black.opacity(shadowOpacity), radius: 5)
                        .buttonStyle(.plain)
                        .disabled(isSaving)
                }
                if let onDoneEdit {
                    Button(action: onDoneEdit) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 44, height: 44)
                            .background(palette.accent, in: Circle())
                            .shadow(color: .black.opacity(shadowOpacity), radius: 5)
                    }
                    .buttonStyle(.plain)
                    .disabled(isSaving)
                    .accessibilityLabel("Done reordering")
                }
            } else if let onSettings {
                Button(action: onSettings) {
                    Image(systemName: "gearshape")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 44, height: 44)
                        .background(Theme.bgSurface, in: Circle())
                        .shadow(color: .black.opacity(shadowOpacity), radius: 5)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Phrasebook settings")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, safeTop + 12)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: isCollapsed)
    }

    // MARK: Pinned Category Tabs

    private func tabBar(width: CGFloat) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                ForEach(tabs) { tab in
                    let selected = tab.key == activeTab
                    Button {
                        guard !isEditing else { return }
                        onSelectTab(tab.key)
                    } label: {
                        Text(tab.title.uppercased())
                            .font(PhrasebookStyle.condensed(14, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(selected ? palette.accent : Theme.fgCaption)
                            .padding(.horizontal, 12)
                            .frame(minWidth: 74)
                            .frame(height: PhrasebookStyle.tabsHeight)
                            .overlay(alignment: .bottom) {
                                if selected {
                                    Rectangle().fill(palette.accent).frame(height: 2)
                                }
                            }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(isEditing)
                    .accessibilityLabel(tab.title)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .frame(minWidth: width)
        }
        .background(Theme.bgSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.textbookRule).frame(height: 1)
        }
    }
}

// MARK: - Illustration

/// Ready stamp artwork tiles the header as the stamp tile; a ready legacy watercolor cover fills it without
/// repeating; missing, pending, failed, or undecodable artwork shows the repeating static frog paper.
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
