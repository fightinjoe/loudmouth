import SwiftUI
import LoudmouthCore

/// The details layer: an expanding phrase breakdown card over a scrim (port of
/// `web/app/src/panes/details-pane.ts` and `components/phrase-breakdown.ts`). The view owns the whole
/// layer: scrim, inset surface, and its open/close motion. Model text is untrusted and renders verbatim.
struct PhraseBreakdownView: View {
    let selection: BreakdownSelection
    @Environment(LibraryModel.self) private var library

    var body: some View {
        PhraseBreakdownLayer(selection: selection, graph: library.graph)
    }
}

private enum Metrics {
    static let maxSurfaceWidth: CGFloat = 456
    static let sideMargin: CGFloat = 12
    static let verticalMargin: CGFloat = 36
    static let contentPadding: CGFloat = 16
    /// Room under the scrolling content for the pinned Close button.
    static let closeClearance: CGFloat = 76
    static let collapsedFallbackHeight: CGFloat = 120
    static let motion = Animation.timingCurve(0.22, 0.75, 0.2, 1, duration: 0.4)
}

private struct PhraseBreakdownLayer: View {
    let selection: BreakdownSelection
    @State private var model: PhraseBreakdownModel
    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var expanded = false
    @State private var revealed = false
    @State private var scrimShown = false
    @State private var closing = false
    @State private var sourceHeight: CGFloat = 0
    @State private var scrollPosition = ScrollPosition(edge: .top)
    @AccessibilityFocusState private var closeFocused: Bool

    init(selection: BreakdownSelection, graph: LibraryGraph) {
        self.selection = selection
        _model = State(initialValue: PhraseBreakdownModel(selection: selection, graph: graph))
    }

    var body: some View {
        GeometryReader { proxy in
            let insets = proxy.safeAreaInsets
            let horizontal = Metrics.sideMargin + max(insets.leading, insets.trailing)
            let top = max(Metrics.verticalMargin, insets.top + 8)
            let bottom = max(Metrics.verticalMargin, insets.bottom + 8)
            let available = max(0, proxy.size.height - top - bottom)
            let width = max(0, min(Metrics.maxSurfaceWidth, proxy.size.width - 2 * horizontal))
            let collapsed = min(
                available,
                sourceHeight > 0 ? sourceHeight + 2 * Metrics.contentPadding : Metrics.collapsedFallbackHeight
            )
            ZStack(alignment: .top) {
                Theme.textBody.opacity(0.34)
                    .opacity(scrimShown ? 1 : 0)
                    .contentShape(Rectangle())
                    .onTapGesture { close() }
                    .accessibilityHidden(true)

                surface
                    .frame(width: width, height: expanded ? available : collapsed, alignment: .top)
                    .background(Theme.bgSurface)
                    .clipShape(RoundedRectangle(cornerRadius: expanded ? 20 : 16, style: .continuous))
                    .shadow(color: Theme.textBody.opacity(0.18), radius: 20, x: 0, y: 12)
                    .padding(.top, top)
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .top)
        }
        .ignoresSafeArea()
        .allowsHitTesting(!closing)
        .onAppear {
            model.open()
            beginOpen()
        }
        .onDisappear { model.cancel() }
    }

    // MARK: Surface

    private var surface: some View {
        ZStack(alignment: .bottomTrailing) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    BreakdownSourceCard(model: model)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { sourceHeight = $0 }
                    BreakdownBody(model: model, deckId: selection.deckId)
                        .reveal(revealed)
                }
                .padding(.horizontal, Metrics.contentPadding)
                .padding(.top, Metrics.contentPadding)
                .padding(.bottom, Metrics.closeClearance)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollPosition($scrollPosition)
            .scrollIndicators(.hidden)

            Button(action: close) {
                Text(verbatim: "Close")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.accent)
                    .padding(.horizontal, 4)
                    .frame(minWidth: 64, minHeight: 44)
                    .background(Theme.bgSurface)
                    .shadow(color: Theme.bgSurface, radius: 9)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .keyboardShortcut(.cancelAction)
            .accessibilityFocused($closeFocused)
            .padding(.trailing, 12)
            .padding(.bottom, 8)
            .reveal(revealed)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: "Phrase breakdown"))
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { close() }
    }

    // MARK: Motion

    private func beginOpen() {
        closeFocused = true
        if reduceMotion {
            expanded = true
            revealed = true
            scrimShown = true
            return
        }
        withAnimation(Metrics.motion) { expanded = true }
        withAnimation(.easeOut(duration: 0.2).delay(0.14)) { revealed = true }
        withAnimation(.easeInOut(duration: 0.18)) { scrimShown = true }
    }

    /// Close and the scrim reverse the growth, then release the details layer. Other dismissals
    /// (opening an action pane, navigating) clear `router.details` directly and close immediately.
    private func close() {
        guard !closing else { return }
        closing = true
        model.cancel()
        guard !reduceMotion else {
            router.dismissDetails()
            return
        }
        withAnimation(.easeOut(duration: 0.1)) { revealed = false }
        withAnimation(.easeInOut(duration: 0.18)) { scrimShown = false }
        withAnimation(Metrics.motion, completionCriteria: .logicallyComplete) {
            scrollPosition.scrollTo(edge: .top)
            expanded = false
        } completion: {
            if router.details?.id == selection.id { router.dismissDetails() }
        }
    }
}

private extension View {
    /// The details body and Close fade and rise in after the card starts growing.
    func reveal(_ shown: Bool) -> some View {
        opacity(shown ? 1 : 0).offset(y: shown ? 0 : 6)
    }
}

// MARK: - Source

/// English before the source phrase; ruby above the characters in reading mode; the romanization line only
/// in romanization mode (so Japanese reading mode never also shows romaji).
private struct BreakdownSourceCard: View {
    let model: PhraseBreakdownModel

    var body: some View {
        let snapshot = model.sourceSnapshot
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: snapshot.translation)
                .font(.system(size: 18))
                .foregroundStyle(Theme.textSecondary)
                .padding(.trailing, 32)
            BreakdownPhrase(model: model)
                .padding(.trailing, 32)
            if model.readingDisplay == .romanization, let romanization = snapshot.romanization, !romanization.isEmpty {
                Text(verbatim: romanization)
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.fgCaption)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottomTrailing) {
            Button {
                TTSService.shared.speak(ttsText(model.entry.card), lang: model.entry.card.lang)
            } label: {
                Image(systemName: "speaker.wave.2")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .offset(x: 4, y: 4)
            .accessibilityLabel(Text(verbatim: "Play pronunciation: \(snapshot.translation)"))
        }
    }
}

/// The source phrase; once analysed, each chunk is a selectable part.
private struct BreakdownPhrase: View {
    let model: PhraseBreakdownModel

    var body: some View {
        let snapshot = model.sourceSnapshot
        let showReadings = model.readingDisplay == .reading
        if let breakdown = model.breakdown {
            FlowLayout {
                ForEach(phraseAtoms(snapshot, breakdown: breakdown, showReadings: showReadings)) { atom in
                    part(atom, chunk: atom.chunk.map { breakdown.chunks[$0] })
                }
            }
        } else {
            FlowLayout {
                ForEach(rubyAtoms(readingSegments(snapshot, start: 0, end: snapshot.text.utf16.count, showReadings: showReadings))) { atom in
                    RubyAtomView(atom: atom, baseFont: .system(size: 22), rubyFont: .system(size: 12), color: Theme.textBody, rubyColor: Theme.fgCaption)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: snapshot.text))
        }
    }

    @ViewBuilder
    private func part(_ atom: RubyAtom, chunk: BreakdownChunk?) -> some View {
        if let index = atom.chunk, let chunk {
            let selected = model.showsAll || model.selectedIndex == index
            RubyAtomView(
                atom: atom, baseFont: .system(size: 22), rubyFont: .system(size: 12),
                color: selected ? Theme.accent : Theme.textBody, rubyColor: selected ? Theme.accent : Theme.fgCaption
            )
            .padding(.leading, atom.opensChunk ? 4 : 0)
            .padding(.trailing, atom.closesChunk ? 4 : 0)
            .background(selected ? Theme.bgSpeaker : Color.clear)
            .overlay(alignment: .bottom) {
                Rectangle().fill(selected ? Theme.accent : Color.clear).frame(height: 2)
            }
            .contentShape(Rectangle())
            .onTapGesture { model.select(index) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: chunk.text))
            .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
            .accessibilityAction { model.select(index) }
            .accessibilityHidden(!atom.opensChunk)
        } else {
            RubyAtomView(atom: atom, baseFont: .system(size: 22), rubyFont: .system(size: 12), color: Theme.textBody, rubyColor: Theme.fgCaption)
                .accessibilityHidden(true)
        }
    }
}

// MARK: - Body

private struct BreakdownBody: View {
    let model: PhraseBreakdownModel
    let deckId: String
    @Environment(LibraryModel.self) private var library

    var body: some View {
        switch model.status {
        case .loading:
            VStack(spacing: 12) {
                ProgressView().tint(Theme.accent)
                Text(verbatim: "Breaking down this phrase…")
                    .font(.system(size: 14, weight: .bold))
            }
            .foregroundStyle(Theme.textSecondary)
            .frame(maxWidth: .infinity, minHeight: 180)
            .padding(.horizontal, 16)
            .accessibilityElement(children: .combine)
        case let .failed(message):
            VStack(spacing: 12) {
                Text(verbatim: "The phrase breakdown couldn’t be generated.")
                    .font(.system(size: 14, weight: .bold))
                Text(verbatim: message)
                    .font(.system(size: 14))
                PillButton(title: "Retry", fontSize: 14, minWidth: 76, minHeight: 40, color: Theme.accent) { model.retry() }
            }
            .foregroundStyle(Theme.textSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 180)
            .padding(.horizontal, 16)
        case let .ready(breakdown):
            ready(breakdown)
        }
    }

    @ViewBuilder
    private func ready(_ breakdown: BreakdownResponse) -> some View {
        let count = breakdown.chunks.count
        let shown = model.showsAll ? Array(breakdown.chunks.indices) : [model.selectedIndex]
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(shown, id: \.self) { index in
                    BreakdownExplanation(model: model, chunk: breakdown.chunks[index], chunkIndex: index)
                }
            }
            if model.deck == nil {
                Text(verbatim: "Open a phrasebook to star learning items.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.vertical, 10)
                    .padding(.horizontal, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.accentTint, in: RoundedRectangle(cornerRadius: Theme.radiusSm))
                    .padding(.top, 12)
                    .padding(.bottom, 4)
            }
            HStack(spacing: 12) {
                Text(verbatim: model.showsAll ? "All \(count) parts" : "Part \(model.selectedIndex + 1) of \(count)")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textSecondary)
                Spacer(minLength: 0)
                HStack(spacing: 0) {
                    if count > 1 {
                        toolButton(model.showsAll ? "SHOW SELECTED" : "SHOW ALL") { model.toggleShowsAll() }
                            .accessibilityAddTraits(model.showsAll ? .isSelected : [])
                    }
                    toolButton(model.regenerating ? "REGENERATING…" : "REGENERATE") { model.regenerate() }
                        .disabled(model.regenerating)
                }
            }
            .frame(minHeight: 44)
            .padding(.top, 4)
            .padding(.bottom, 16)
            if let error = model.regenerateError {
                HStack(spacing: 12) {
                    Text(verbatim: error)
                        .font(.system(size: 12))
                    Spacer(minLength: 0)
                    PillButton(title: "Retry", fontSize: 12, minWidth: 0, minHeight: 36, color: Theme.danger) { model.retry() }
                }
                .foregroundStyle(Theme.danger)
                .padding(.top, -10)
                .padding(.bottom, 16)
            }
        }
    }

    private func toolButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(verbatim: title)
                .font(.system(size: 11, weight: .medium))
                .kerning(0.55)
                .foregroundStyle(Theme.accent)
                .padding(.leading, 12)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// One chunk's contextual meaning, exact source fragment, role, explanation, primary target and Words.
private struct BreakdownExplanation: View {
    let model: PhraseBreakdownModel
    let chunk: BreakdownChunk
    let chunkIndex: Int

    var body: some View {
        let locations = breakdownCandidates(chunk, chunkIndex: chunkIndex)
        let snapshot = model.sourceSnapshot
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: chunk.gloss)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Theme.textBody)
                .padding(.bottom, 8)
            FlowLayout {
                ForEach(rubyAtoms(readingSegments(snapshot, start: chunk.start, end: chunk.end, showReadings: model.readingDisplay == .reading))) { atom in
                    RubyAtomView(atom: atom, baseFont: .system(size: 22), rubyFont: .system(size: 12), color: Theme.accent, rubyColor: Theme.accent)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: chunk.text))
            .padding(.top, 4)
            .padding(.bottom, 10)
            Text(verbatim: chunk.role)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.accent)
                .padding(.bottom, 6)
            Text(verbatim: chunk.explanation)
                .font(.system(size: 14))
                .foregroundStyle(Theme.textBody)
            if let target = locations.first(where: { $0.kind == .chunk }) {
                TargetRow(model: model, location: target) {
                    Text(verbatim: "LEARNING CHUNK")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.textSecondary)
                    Text(verbatim: target.candidate.card.translation)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.textBody)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.top, 14)
            }
            let words = locations.filter { $0.kind == .word }
            if !words.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: "Words")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.bottom, 4)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(words, id: \.wordIndex) { location in
                        TargetRow(model: model, location: location, verticalPadding: 10) {
                            WordCopy(card: location.candidate.card, readingDisplay: model.readingDisplay)
                        }
                    }
                }
                .padding(.top, 14)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.bgSpeaker, in: RoundedRectangle(cornerRadius: Theme.radiusSm))
    }
}

private struct WordCopy: View {
    let card: Card
    let readingDisplay: ReadingDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: card.translation)
                .font(.system(size: 12))
                .foregroundStyle(Theme.textSecondary)
            if readingDisplay == .reading, let reading = card.reading {
                RubyTextView(reading, baseFont: .system(size: 18), rubyFont: .system(size: 10))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: card.text))
            } else {
                Text(verbatim: card.text)
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.textBody)
            }
            if readingDisplay == .romanization, let romanization = card.romanization, !romanization.isEmpty {
                Text(verbatim: romanization)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.textSecondary)
            }
            if case let .word(partOfSpeech, _) = card.kind {
                Text(verbatim: partOfSpeech.rawValue.prefix(1).uppercased() + partOfSpeech.rawValue.dropFirst())
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.textSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A learning item row with its independent star. Star state comes from the library graph: the card with
/// the candidate's identity and its membership in the open phrasebook.
private struct TargetRow<Content: View>: View {
    let model: PhraseBreakdownModel
    let location: BreakdownCandidateLocation
    var verticalPadding: CGFloat = 0
    @ViewBuilder let content: Content
    @Environment(LibraryModel.self) private var library

    var body: some View {
        let starred = model.deck.map { library.graph.breakdownTarget(identity: location.identity, deckId: $0.id).starredAt != nil } ?? false
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading)
            if model.deck != nil {
                star(starred: starred)
            }
        }
        .padding(.top, location.kind == .chunk ? 12 : verticalPadding)
        .padding(.bottom, verticalPadding)
        .background(starred ? Theme.accentTint : Color.clear)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.border).frame(height: 1)
        }
    }

    private func star(starred: Bool) -> some View {
        let pending = model.isPending(location.identity)
        return VStack(alignment: .trailing, spacing: 4) {
            Button {
                Task { await model.toggleStar(location, library: library) }
            } label: {
                Image(systemName: starred ? "star.fill" : "star")
                    .font(.system(size: 20))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .disabled(pending)
            .opacity(pending ? 0.55 : 1)
            .accessibilityLabel(Text(verbatim: "\(starred ? "Unstar" : "Star"): \(location.candidate.card.translation)"))
            .accessibilityAddTraits(starred ? .isSelected : [])
            if let error = model.targetError(location.identity) {
                Text(verbatim: error)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.danger)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 180, alignment: .trailing)
            }
        }
    }
}

private struct PillButton: View {
    let title: String
    let fontSize: CGFloat
    let minWidth: CGFloat
    let minHeight: CGFloat
    let color: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(verbatim: title)
                .font(.system(size: fontSize, weight: .semibold))
                .foregroundStyle(color)
                .padding(.horizontal, fontSize == 12 ? 12 : 16)
                .padding(.vertical, fontSize == 12 ? 6 : 8)
                .frame(minWidth: minWidth, minHeight: minHeight)
                .overlay(Capsule().stroke(color, lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Ruby text that wraps

/// One unbreakable piece of source text: a whole annotated reading token, or a word (or single CJK
/// character) of plain text.
private struct RubyAtom: Identifiable {
    let id: Int
    let text: String
    let annotation: String?
    /// The chunk this piece belongs to in the analysed phrase.
    var chunk: Int? = nil
    var opensChunk = false
    var closesChunk = false
}

private func rubyAtoms(_ segments: [ReadingSegment], startingAt firstId: Int = 0) -> [RubyAtom] {
    var atoms: [RubyAtom] = []
    for segment in segments {
        if let annotation = segment.annotation {
            atoms.append(RubyAtom(id: firstId + atoms.count, text: segment.text, annotation: annotation))
            continue
        }
        for piece in breakablePieces(segment.text) {
            atoms.append(RubyAtom(id: firstId + atoms.count, text: piece, annotation: nil))
        }
    }
    return atoms
}

/// The phrase with gaps between chunks kept as plain text and chunk pieces tagged with their chunk.
private func phraseAtoms(_ snapshot: Snapshot, breakdown: BreakdownResponse, showReadings: Bool) -> [RubyAtom] {
    var atoms: [RubyAtom] = []
    var offset = 0
    for (index, chunk) in breakdown.chunks.enumerated() {
        atoms += rubyAtoms(readingSegments(snapshot, start: offset, end: chunk.start, showReadings: showReadings), startingAt: atoms.count)
        var parts = rubyAtoms(readingSegments(snapshot, start: chunk.start, end: chunk.end, showReadings: showReadings), startingAt: atoms.count)
        for position in parts.indices {
            parts[position].chunk = index
            parts[position].opensChunk = position == parts.startIndex
            parts[position].closesChunk = position == parts.index(before: parts.endIndex)
        }
        atoms += parts
        offset = chunk.end
    }
    atoms += rubyAtoms(readingSegments(snapshot, start: offset, end: snapshot.text.utf16.count, showReadings: showReadings), startingAt: atoms.count)
    return atoms
}

/// Line-break opportunities: after whitespace, and around each CJK (or later-block) character.
private func breakablePieces(_ text: String) -> [String] {
    var pieces: [String] = []
    var current = ""
    for character in text {
        let wide = (character.unicodeScalars.first?.value ?? 0) >= 0x2E80
        if wide, !current.isEmpty {
            pieces.append(current)
            current = ""
        }
        current.append(character)
        if wide || character.isWhitespace {
            pieces.append(current)
            current = ""
        }
    }
    if !current.isEmpty { pieces.append(current) }
    return pieces
}

private struct RubyAtomView: View {
    let atom: RubyAtom
    let baseFont: Font
    let rubyFont: Font
    let color: Color
    let rubyColor: Color

    var body: some View {
        VStack(spacing: 0) {
            if let annotation = atom.annotation {
                Text(verbatim: annotation)
                    .font(rubyFont)
                    .foregroundStyle(rubyColor)
                    .lineLimit(1)
                    .fixedSize()
            }
            Text(verbatim: atom.text)
                .font(baseFont)
                .foregroundStyle(color)
        }
    }
}
