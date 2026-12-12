import SwiftUI
import ImageIO
import LoudmouthCore

/// The shared phrasebook reader frame (Figma 1376:37362; web `content-pane.ts` + `phrasebook-detent.ts`).
/// Powers both stored phrasebooks and the read-only Language Starred view.
///
/// Two-state detent architecture:
/// - Fixed illustration lead (`412 + safeTop`) behind a translating sheet (category tabs + dedicated
///   card scroller).
/// - Pulling up against the expanded hero applies asymptotic rubber-band resistance (`give: 0.34`);
///   releasing below `56 pt` rebounds (`130 ms`), while crossing `56 pt` (or a brisk flick) pops
///   mid-gesture (`170 ms`) straight into the collapsed state with `0.5×` artwork parallax and
///   non-overlapping bubble-to-minibar crossfade.
/// - Once collapsed, the card `ScrollView` unlocks for native 1:1 scrolling; pulling down from the top
///   (past `56 pt` overscroll, or dragging down on the tab bar/minibar) pops back to expanded.
/// - Switching tabs while collapsed resets the card scroller to top without pulling the hero back.
struct PhrasebookReaderFrame<Content: View>: View {
    let title: String
    let lang: Lang
    let illustration: DeckIllustration?
    let tabs: [DeckTab]
    let activeTab: TabKey
    let starredCount: Int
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
    @State private var collapsePx: CGFloat
    @State private var gesturePopped = false
    @State private var cardScrollTop: CGFloat = 0
    @State private var cardScrollPosition = ScrollPosition(y: 0)

    private static var snapY: CGFloat { PhrasebookStyle.contentTop - PhrasebookStyle.titleBarHeight } // 348
    private static var popAnimation: Animation { .timingCurve(0.22, 1, 0.36, 1, duration: PhrasebookStyle.detentPopDuration) }
    private static var reboundAnimation: Animation { .timingCurve(0.22, 1, 0.36, 1, duration: PhrasebookStyle.detentReboundDuration) }

    init(
        title: String,
        lang: Lang,
        illustration: DeckIllustration?,
        tabs: [DeckTab],
        activeTab: TabKey,
        starredCount: Int,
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
        self.starredCount = starredCount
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
        _collapsePx = State(initialValue: initialCollapsed ? Self.snapY : 0)
    }

    /// Effective visual collapse offset including subtle pull-down feedback when overscrolling at top.
    private var effectiveCollapsePx: CGFloat {
        if isCollapsed && cardScrollTop < 0 {
            return max(0, collapsePx - PhrasebookStyle.rubberBand(-cardScrollTop))
        }
        return collapsePx
    }

    private var progress: CGFloat {
        guard Self.snapY > 0 else { return 0 }
        return min(1, max(0, effectiveCollapsePx / Self.snapY))
    }

    /// Non-overlapping crossfade: bubble finishes fading out at 0.55; minibar starts fading in at 0.58.
    private var bubbleOpacity: Double {
        let t = min(1, max(0, (progress - 0.15) / 0.40))
        return Double(1 - t)
    }

    private var minibarOpacity: Double {
        let t = min(1, max(0, (progress - 0.58) / 0.34))
        return Double(t)
    }

    private var pillOpacity: Double {
        let t = min(1, max(0, (progress - 0.35) / 0.35))
        return Double(1 - t)
    }

    var body: some View {
        GeometryReader { proxy in
            let safeTop = proxy.safeAreaInsets.top
            let width = proxy.size.width
            let sheetHeight = max(0, proxy.size.height - (safeTop + PhrasebookStyle.titleBarHeight))
            let sheetY = safeTop + PhrasebookStyle.contentTop - collapsePx

            ZStack(alignment: .top) {
                // Layer 1: fixed illustration lead behind the translating sheet.
                hero(safeTop: safeTop, width: width)

                // Layer 2: translating sheet (pinned category tabs + dedicated card scroller).
                VStack(spacing: 0) {
                    tabBar(width: width)
                        .gesture(isCollapsed && !isEditing ? collapsedPullDownGesture : nil)

                    ScrollViewReader { scrollProxy in
                        ScrollView(.vertical) {
                            content()
                                .frame(maxWidth: .infinity, alignment: .topLeading)
                                .background(Theme.bgSurface)
                        }
                        .scrollPosition($cardScrollPosition)
                        .scrollDisabled(!isCollapsed && !isEditing)
                        .scrollIndicators(.hidden)
                        .background(Theme.bgSurface)
                        .onScrollGeometryChange(for: CGFloat.self) { geo in
                            geo.contentOffset.y + geo.contentInsets.top
                        } action: { _, offset in
                            cardScrollTop = offset
                            if isCollapsed && !isEditing && offset <= -PhrasebookStyle.detentThreshold {
                                popToExpanded()
                            }
                        }
                        .onChange(of: scrollTrigger) { _, _ in
                            guard let scrollToId else { return }
                            collapseInstant()
                            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
                                scrollProxy.scrollTo(scrollToId, anchor: .center)
                            }
                        }
                        .onChange(of: activeTab) { _, _ in
                            if isCollapsed {
                                cardScrollPosition.scrollTo(y: 0)
                            }
                        }
                    }
                }
                .frame(width: width, height: sheetHeight, alignment: .top)
                .background(Theme.bgSurface)
                .offset(y: sheetY)

                // Layer 3: slim single-line collapsed title bar (tapping expands header).
                minibar(safeTop: safeTop, width: width)
                    .opacity(minibarOpacity)
                    .allowsHitTesting(isCollapsed && !isEditing)
                    .onTapGesture {
                        if isCollapsed && !isEditing { popToExpanded() }
                    }
                    .gesture(isCollapsed && !isEditing ? collapsedPullDownGesture : nil)
                    .accessibilityHidden(!isCollapsed)

                // Layer 4: fixed topbar controls (Library left; Settings or Cancel/Done right).
                topbarControls(safeTop: safeTop)
            }
            .frame(width: width, height: proxy.size.height, alignment: .top)
            .clipped()
            .background(Theme.bgSurface)
            .simultaneousGesture(!isCollapsed && !isEditing ? expandedPullUpGesture : nil)
        }
        .ignoresSafeArea(.container, edges: .top)
        .onChange(of: isEditing) { _, editing in
            if editing { collapseInstant() }
        }
    }

    // MARK: Detent Gestures & Transitions

    /// Pull up anywhere while expanded to pop into collapsed state (with rubber-band resistance).
    private var expandedPullUpGesture: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .local)
            .onChanged { value in
                guard !isCollapsed, !gesturePopped else { return }
                let dx = value.translation.width
                let dy = value.translation.height
                guard abs(dy) > abs(dx) * 1.15 else { return }
                if dy < 0 {
                    let raw = -dy
                    if raw >= PhrasebookStyle.detentThreshold {
                        gesturePopped = true
                        popToCollapsed()
                    } else {
                        collapsePx = PhrasebookStyle.rubberBand(raw)
                    }
                } else {
                    collapsePx = -PhrasebookStyle.rubberBand(dy, give: PhrasebookStyle.detentOverpullGive)
                }
            }
            .onEnded { value in
                let wasPopped = gesturePopped
                gesturePopped = false
                guard !wasPopped, !isCollapsed else { return }
                let dy = value.translation.height
                let predictedDy = value.predictedEndTranslation.height
                if -dy >= PhrasebookStyle.detentThreshold || -predictedDy >= PhrasebookStyle.detentThreshold * 1.6 {
                    popToCollapsed()
                } else {
                    reboundToExpanded()
                }
            }
    }

    /// Pull down on the collapsed tab bar or minibar to pop back into expanded state.
    private var collapsedPullDownGesture: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .local)
            .onChanged { value in
                guard isCollapsed, !gesturePopped else { return }
                let dx = value.translation.width
                let dy = value.translation.height
                guard dy > 0, abs(dy) > abs(dx) * 1.15 else { return }
                if dy >= PhrasebookStyle.detentThreshold {
                    gesturePopped = true
                    popToExpanded()
                } else {
                    collapsePx = Self.snapY - PhrasebookStyle.rubberBand(dy)
                }
            }
            .onEnded { value in
                let wasPopped = gesturePopped
                gesturePopped = false
                guard !wasPopped, isCollapsed else { return }
                let dy = value.translation.height
                let predictedDy = value.predictedEndTranslation.height
                if dy >= PhrasebookStyle.detentThreshold || predictedDy >= PhrasebookStyle.detentThreshold * 1.6 {
                    popToExpanded()
                } else {
                    reboundToCollapsed()
                }
            }
    }

    private func popToCollapsed() {
        isCollapsed = true
        if reduceMotion {
            collapsePx = Self.snapY
        } else {
            withAnimation(Self.popAnimation) {
                collapsePx = Self.snapY
            }
        }
        onHeaderCollapsedChange?(true)
    }

    private func popToExpanded() {
        isCollapsed = false
        cardScrollPosition.scrollTo(y: 0)
        if reduceMotion {
            collapsePx = 0
        } else {
            withAnimation(Self.popAnimation) {
                collapsePx = 0
            }
        }
        onHeaderCollapsedChange?(false)
    }

    private func reboundToExpanded() {
        if reduceMotion {
            collapsePx = 0
        } else {
            withAnimation(Self.reboundAnimation) {
                collapsePx = 0
            }
        }
    }

    private func reboundToCollapsed() {
        if reduceMotion {
            collapsePx = Self.snapY
        } else {
            withAnimation(Self.reboundAnimation) {
                collapsePx = Self.snapY
            }
        }
    }

    private func collapseInstant() {
        isCollapsed = true
        collapsePx = Self.snapY
        onHeaderCollapsedChange?(true)
    }

    // MARK: Hero

    private func hero(safeTop: CGFloat, width: CGFloat) -> some View {
        let totalHeight = PhrasebookStyle.contentTop + safeTop
        let parallax = reduceMotion ? 0 : -effectiveCollapsePx * PhrasebookStyle.detentParallaxFactor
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
            .offset(y: -effectiveCollapsePx)
            .opacity(bubbleOpacity)
            .allowsHitTesting(false)

            HStack {
                Spacer()
                Text(verbatim: "\(lang.displayName) \(lang.flag)")
                    .textCase(.uppercase)
                    .font(PhrasebookStyle.condensed(14, weight: .medium))
                    .foregroundStyle(palette.accent)
                    .padding(.vertical, 4)
                    .padding(.horizontal, 12)
                    .background(palette.accentSoft, in: Capsule())
                    .overlay(Capsule().strokeBorder(Theme.bgSurface, lineWidth: 2))
            }
            .padding(.top, safeTop + 314)
            .padding(.trailing, 20)
            .offset(y: -effectiveCollapsePx)
            .opacity(pillOpacity)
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
                        Group {
                            if tab.key == .starred {
                                Image(systemName: "star.fill")
                                    .font(.system(size: 16))
                                    .foregroundStyle(selected ? palette.accent : Theme.textbookIcon)
                                    .padding(.horizontal, 14)
                            } else {
                                Text(tab.title.uppercased())
                                    .font(PhrasebookStyle.condensed(14, weight: .semibold))
                                    .tracking(0.5)
                                    .foregroundStyle(selected ? palette.accent : Theme.fgCaption)
                                    .padding(.horizontal, 12)
                            }
                        }
                        .frame(minWidth: tab.key == .starred ? 44 : 74)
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
                    .accessibilityLabel(tab.key == .starred
                        ? "Starred, \(PhrasebookStyle.plural(starredCount, "card"))"
                        : tab.title)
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
