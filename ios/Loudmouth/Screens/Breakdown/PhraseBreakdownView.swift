import SwiftUI
import LoudmouthCore

/// The details layer: a bottom modal sheet over a scrim (Figma 1376:37362; port of
/// `web/app/src/panes/details-pane.ts` and `components/phrase-breakdown.ts`).
///
/// Slides up from the bottom with 40 pt top corners on a `#eaecf1` sheet surface, supports
/// swipe-down dismissal when scrolled to the top (80 pt threshold), and floats a **Close** pill
/// bottom-right while the body scrolls. Model text is untrusted and renders verbatim.
struct PhraseBreakdownView: View {
    let selection: BreakdownSelection
    @Environment(LibraryModel.self) private var library

    var body: some View {
        PhraseBreakdownLayer(selection: selection, graph: library.graph)
    }
}

private enum BreakdownMetrics {
    static let maxSurfaceWidth: CGFloat = 480
    static let cornerRadius: CGFloat = 40
    static let dismissDragThreshold: CGFloat = 80
    static let closeClearance: CGFloat = 84
    static let slideDuration: Double = 0.30
}

private struct PhraseBreakdownLayer: View {
    let selection: BreakdownSelection
    @State private var model: PhraseBreakdownModel
    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var presented = false
    @State private var closing = false
    @State private var dragOffset: CGFloat = 0
    @State private var scrollOffset: CGFloat = 0
    @AccessibilityFocusState private var closeFocused: Bool

    init(selection: BreakdownSelection, graph: LibraryGraph) {
        self.selection = selection
        _model = State(initialValue: PhraseBreakdownModel(selection: selection, graph: graph))
    }

    var body: some View {
        GeometryReader { proxy in
            let safeTop = proxy.safeAreaInsets.top
            let topInset = max(safeTop + 12, min(64, proxy.size.height * 0.08))
            let sheetHeight = max(0, proxy.size.height - topInset)
            let sheetWidth = min(BreakdownMetrics.maxSurfaceWidth, proxy.size.width)
            let sheetShape = UnevenRoundedRectangle(
                topLeadingRadius: BreakdownMetrics.cornerRadius,
                topTrailingRadius: BreakdownMetrics.cornerRadius,
                style: .continuous
            )

            ZStack(alignment: .bottom) {
                Theme.textBody.opacity(0.34)
                    .opacity(presented ? 1 : 0)
                    .contentShape(Rectangle())
                    .onTapGesture { close() }
                    .accessibilityHidden(true)

                sheetSurface(bottomInset: proxy.safeAreaInsets.bottom)
                    .frame(width: sheetWidth, height: sheetHeight, alignment: .top)
                    .background(Theme.textbookSheet)
                    .clipShape(sheetShape)
                    .shadow(color: .black.opacity(0.25), radius: 14, x: 0, y: -4)
                    .offset(y: presented ? max(0, dragOffset) : sheetHeight + 40)
                    .simultaneousGesture(dismissDragGesture)
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .bottom)
        }
        .ignoresSafeArea()
        .allowsHitTesting(!closing)
        .onAppear {
            model.open()
            beginOpen()
        }
        .onDisappear {
            model.cancel()
            TTSService.shared.stop()
        }
    }

    // MARK: Sheet Surface

    private func sheetSurface(bottomInset: CGFloat) -> some View {
        ZStack(alignment: .bottomTrailing) {
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 20) {
                    BreakdownSourceCard(model: model)
                    BreakdownBody(model: model)
                }
                .padding(.bottom, BreakdownMetrics.closeClearance + bottomInset)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollIndicators(.hidden)
            .onScrollGeometryChange(for: CGFloat.self) { geo in
                geo.contentOffset.y + geo.contentInsets.top
            } action: { _, offset in
                scrollOffset = offset
            }

            // Floating bottom-right Close pill.
            Button(action: close) {
                Text(verbatim: "Close")
                    .font(PhrasebookStyle.body(14, weight: .semibold))
                    .foregroundStyle(Theme.textbookBlue)
                    .padding(.horizontal, 18)
                    .frame(minWidth: 76, minHeight: 44)
                    .background(Theme.bgSurface, in: Capsule())
                    .shadow(color: .black.opacity(0.22), radius: 6, x: 0, y: 2)
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .keyboardShortcut(.cancelAction)
            .accessibilityFocused($closeFocused)
            .padding(.trailing, 16)
            .padding(.bottom, max(16, bottomInset + 12))
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(verbatim: "Phrase breakdown"))
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { close() }
    }

    private var dismissDragGesture: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard scrollOffset <= 1, value.translation.height > 0,
                      value.translation.height > abs(value.translation.width) else { return }
                dragOffset = value.translation.height
            }
            .onEnded { value in
                guard dragOffset > 0 else { return }
                if dragOffset >= BreakdownMetrics.dismissDragThreshold || value.predictedEndTranslation.height >= BreakdownMetrics.dismissDragThreshold * 1.5 {
                    close()
                } else {
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                        dragOffset = 0
                    }
                }
            }
    }

    // MARK: Motion

    private func beginOpen() {
        closeFocused = true
        if reduceMotion {
            presented = true
            return
        }
        withAnimation(.timingCurve(0.22, 0.75, 0.2, 1, duration: BreakdownMetrics.slideDuration)) {
            presented = true
        }
    }

    private func close() {
        guard !closing else { return }
        closing = true
        model.cancel()
        TTSService.shared.stop()
        guard !reduceMotion else {
            router.dismissDetails()
            return
        }
        withAnimation(.easeIn(duration: BreakdownMetrics.slideDuration), completionCriteria: .logicallyComplete) {
            presented = false
        } completion: {
            if router.details?.id == selection.id { router.dismissDetails() }
        }
    }
}

// MARK: - Full-bleed Source Card

/// Full-bleed top source card (`.details-source-card`): target phrase first (with selectable chunks,
/// ruby above characters, and optional reading mismatch warning), romanization only in romanization
/// mode, light italic English translation below, and top-right sound control.
private struct BreakdownSourceCard: View {
    let model: PhraseBreakdownModel

    private var showReadings: Bool { model.readingDisplay == .reading }

    private var hasSourceMismatch: Bool {
        let snapshot = model.sourceSnapshot
        guard showReadings else { return false }
        return !readingSyllableMismatches(lang: snapshot.lang, reading: snapshot.reading).isEmpty
    }

    var body: some View {
        let snapshot = model.sourceSnapshot
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                BreakdownPhrase(model: model)
                if model.readingDisplay == .romanization,
                   let romanization = snapshot.romanization, !romanization.isEmpty {
                    Text(verbatim: romanization)
                        .font(PhrasebookStyle.body(16))
                        .foregroundStyle(Theme.fgCaption)
                }
                if hasSourceMismatch {
                    ReadingWarningLabel()
                }
                Text(verbatim: snapshot.translation)
                    .font(PhrasebookStyle.translation(18))
                    .foregroundStyle(Theme.fgCaption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                TTSService.shared.speak(ttsText(model.entry.card), lang: model.entry.card.lang)
            } label: {
                Image(systemName: "speaker.wave.2")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.textbookIcon)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(verbatim: "Play pronunciation: \(snapshot.translation)"))
        }
        .padding(.top, 30)
        .padding(.bottom, 30)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.textbookCard)
    }
}

/// The source phrase; once analysed, each chunk is a selectable part highlighted with `#b8dfff` + `#1e9aff` bottom border.
private struct BreakdownPhrase: View {
    let model: PhraseBreakdownModel

    var body: some View {
        let snapshot = model.sourceSnapshot
        let showReadings = model.readingDisplay == .reading
        if let breakdown = model.breakdown {
            FlowLayout(lineSpacing: 6) {
                ForEach(phraseAtoms(snapshot, breakdown: breakdown, showReadings: showReadings)) { atom in
                    part(atom, chunk: atom.chunk.map { breakdown.chunks[$0] })
                }
            }
        } else {
            FlowLayout(lineSpacing: 6) {
                ForEach(rubyAtoms(readingSegments(snapshot, start: 0, end: snapshot.text.utf16.count, showReadings: showReadings))) { atom in
                    RubyAtomView(atom: atom, baseFont: PhrasebookStyle.body(22), rubyFont: PhrasebookStyle.body(12))
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: snapshot.text))
        }
    }

    @ViewBuilder
    private func part(_ atom: RubyAtom, chunk: BreakdownChunk?) -> some View {
        if let index = atom.chunk, let chunk {
            let selected = model.selectedIndex == index
            RubyAtomView(atom: atom, baseFont: PhrasebookStyle.body(22), rubyFont: PhrasebookStyle.body(12))
                .padding(.leading, atom.opensChunk ? 4 : 0)
                .padding(.trailing, atom.closesChunk ? 4 : 0)
                .background(selected ? Theme.textbookHighlight : Color.clear)
                .overlay(alignment: .bottom) {
                    Rectangle().fill(selected ? Theme.textbookHighlightEdge : Color.clear).frame(height: 2)
                }
                .contentShape(Rectangle())
                .onTapGesture { model.select(index) }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: chunk.text))
                .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                .accessibilityAction { model.select(index) }
                .accessibilityHidden(!atom.opensChunk)
        } else {
            RubyAtomView(atom: atom, baseFont: PhrasebookStyle.body(22), rubyFont: PhrasebookStyle.body(12))
                .accessibilityHidden(true)
        }
    }
}

// MARK: - Body & Two Card Stacks

private struct BreakdownBody: View {
    let model: PhraseBreakdownModel

    var body: some View {
        switch model.status {
        case .loading:
            VStack(spacing: 12) {
                ProgressView().tint(Theme.textbookBlue)
                Text(verbatim: "Breaking down this phrase…")
                    .font(PhrasebookStyle.body(14, weight: .semibold))
            }
            .foregroundStyle(Theme.fgCaption)
            .frame(maxWidth: .infinity, minHeight: 180)
            .padding(.horizontal, 20)
            .accessibilityElement(children: .combine)

        case let .failed(message):
            VStack(spacing: 12) {
                Text(verbatim: "The phrase breakdown couldn’t be generated.")
                    .font(PhrasebookStyle.body(15, weight: .semibold))
                Text(verbatim: message)
                    .font(PhrasebookStyle.body(14))
                Button {
                    model.retry()
                } label: {
                    Text("Retry")
                        .font(PhrasebookStyle.body(14, weight: .semibold))
                        .foregroundStyle(model.isRetryHeld ? Theme.fgCaption : Theme.textbookBlue)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 8)
                        .frame(minWidth: 76, minHeight: 40)
                        .overlay(Capsule().stroke(model.isRetryHeld ? Theme.divider : Theme.textbookBlue, lineWidth: 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(model.isRetryHeld)
            }
            .foregroundStyle(Theme.fgCaption)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 180)
            .padding(.horizontal, 20)

        case let .ready(breakdown):
            if breakdown.chunks.indices.contains(model.selectedIndex) {
                BreakdownChunkStacks(
                    model: model,
                    chunk: breakdown.chunks[model.selectedIndex],
                    chunkIndex: model.selectedIndex
                )
                .id(model.selectedIndex)
            }
        }
    }
}

/// Renders the selected chunk as two `.card-stack` blocks (`#f9fafb` cards, 20 pt radius, 3 pt gaps):
/// 1. What it is: primary target (Chunk or equivalent Word) + optional collapsible `Grammar: …` + nested Words.
/// 2. How it is used: optional example sentences, each with its own sound control.
private struct BreakdownChunkStacks: View {
    let model: PhraseBreakdownModel
    let chunk: BreakdownChunk
    let chunkIndex: Int

    @State private var isGrammarExpanded = false

    var body: some View {
        let locations = breakdownCandidates(chunk, chunkIndex: chunkIndex)
        let primary = locations.first(where: \.primary)
        let secondaryWords = locations.filter { $0.kind == .word && !$0.primary }
        let lang = model.sourceSnapshot.lang

        VStack(alignment: .leading, spacing: 24) {
            // Stack 1: Primary target, optional Grammar row, remaining nested Words.
            VStack(spacing: 3) {
                if let primary {
                    BreakdownTargetCard(
                        model: model,
                        location: primary,
                        chunk: chunk,
                        isPrimary: true
                    )
                }

                if let grammar = chunk.grammar {
                    grammarRow(grammar)
                }

                ForEach(secondaryWords, id: \.wordIndex) { location in
                    BreakdownTargetCard(
                        model: model,
                        location: location,
                        chunk: chunk,
                        isPrimary: false
                    )
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))

            // Stack 2: Optional example sentences.
            if let examples = chunk.examples, !examples.isEmpty {
                VStack(spacing: 3) {
                    ForEach(Array(examples.enumerated()), id: \.offset) { _, example in
                        BreakdownExampleCard(
                            example: example,
                            lang: lang,
                            readingDisplay: model.readingDisplay
                        )
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Examples")
            }

            if model.deck == nil {
                Text(verbatim: "Open a phrasebook to star learning items.")
                    .font(PhrasebookStyle.body(13))
                    .foregroundStyle(Theme.fgCaption)
                    .padding(.vertical, 14)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.textbookCard, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            }
        }
        .padding(.horizontal, 10)
    }

    private func grammarRow(_ grammar: BreakdownGrammar) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                isGrammarExpanded.toggle()
            } label: {
                HStack(spacing: 12) {
                    Text(verbatim: "Grammar: \(grammar.name)")
                        .font(PhrasebookStyle.translation(18))
                        .foregroundStyle(Theme.textBody)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.textbookIcon)
                        .rotationEffect(.degrees(isGrammarExpanded ? 90 : 0))
                }
                .padding(.horizontal, 20)
                .frame(minHeight: 60)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isGrammarExpanded {
                Text(verbatim: grammar.note)
                    .font(PhrasebookStyle.definition(14))
                    .lineSpacing(3)
                    .foregroundStyle(Theme.fgCaption)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .background(Theme.textbookCard)
    }
}

/// Primary chunk/word target card or nested dictionary Word card, with star toggle and sound button.
private struct BreakdownTargetCard: View {
    let model: PhraseBreakdownModel
    let location: BreakdownCandidateLocation
    let chunk: BreakdownChunk
    let isPrimary: Bool

    @Environment(LibraryModel.self) private var library

    private var card: Card { location.candidate.card }
    private var showReadings: Bool { model.readingDisplay == .reading }

    private var isStarred: Bool {
        model.deck.map { library.graph.breakdownTarget(identity: location.identity, deckId: $0.id).starredAt != nil } ?? false
    }

    private var hasMismatch: Bool {
        guard showReadings else { return false }
        if location.kind == .chunk {
            return readingSegments(model.sourceSnapshot, start: chunk.start, end: chunk.end, showReadings: true)
                .contains(where: \.isMismatched)
        }
        return !readingSyllableMismatches(lang: card.lang, reading: card.reading).isEmpty
    }

    var body: some View {
        HStack(alignment: .top, spacing: 4) {
            VStack(alignment: .leading, spacing: 6) {
                targetHeading

                if model.readingDisplay == .romanization,
                   let romanization = card.romanization, !romanization.isEmpty {
                    Text(verbatim: romanization)
                        .font(PhrasebookStyle.body(15))
                        .foregroundStyle(Theme.fgCaption)
                }

                if hasMismatch {
                    ReadingWarningLabel()
                }

                Text(verbatim: meaningLine)
                    .font(PhrasebookStyle.translation(18))
                    .foregroundStyle(Theme.fgCaption)

                if isPrimary {
                    Text(verbatim: "\(chunk.role) — \(chunk.explanation)")
                        .font(PhrasebookStyle.definition(14))
                        .lineSpacing(3)
                        .foregroundStyle(Theme.fgCaption)
                        .padding(.top, 2)
                }

                if let error = model.targetError(location.identity) {
                    Text(verbatim: error)
                        .font(PhrasebookStyle.body(12))
                        .foregroundStyle(Theme.danger)
                        .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            HStack(spacing: 0) {
                if model.deck != nil {
                    let pending = model.isPending(location.identity)
                    Button {
                        Task { await model.toggleStar(location, library: library) }
                    } label: {
                        Image(systemName: isStarred ? "star.fill" : "star")
                            .font(.system(size: 19))
                            .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                            .frame(width: 40, height: 40)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(pending)
                    .opacity(pending ? 0.55 : 1)
                    .accessibilityLabel(Text(verbatim: "\(isStarred ? "Unstar" : "Star"): \(card.translation)"))
                    .accessibilityAddTraits(isStarred ? .isSelected : [])
                }

                Button(action: speak) {
                    Image(systemName: "speaker.wave.2")
                        .font(.system(size: 18))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: "Play pronunciation: \(card.translation)"))
            }
        }
        .padding(.top, 18)
        .padding(.bottom, 14)
        .padding(.leading, 20)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isStarred ? Theme.textbookBlueSoft : Theme.textbookCard)
    }

    private var meaningLine: String {
        if case let .word(partOfSpeech, _) = card.kind {
            return "\(card.translation) (\(partOfSpeech.rawValue))"
        }
        return chunk.gloss
    }

    @ViewBuilder
    private var targetHeading: some View {
        if location.kind == .chunk {
            let segments = readingSegments(model.sourceSnapshot, start: chunk.start, end: chunk.end, showReadings: showReadings)
            FlowLayout(lineSpacing: 4) {
                ForEach(rubyAtoms(segments)) { atom in
                    RubyAtomView(atom: atom, baseFont: PhrasebookStyle.body(22), rubyFont: PhrasebookStyle.body(11))
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: chunk.text))
        } else if showReadings, let reading = card.reading {
            RubyFlowText(units: RubyUnit.units(reading, lang: card.lang), baseFont: PhrasebookStyle.body(20), rubyFont: PhrasebookStyle.body(11))
        } else if model.readingDisplay == .romanization, card.lang == .ja, let romaji = card.romanization {
            Text(verbatim: romaji)
                .font(PhrasebookStyle.body(20))
                .foregroundStyle(Theme.textBody)
        } else {
            Text(verbatim: card.text)
                .font(PhrasebookStyle.body(20))
                .foregroundStyle(Theme.textBody)
        }
    }

    private func speak() {
        if location.kind == .chunk {
            let segments = readingSegments(model.sourceSnapshot, start: chunk.start, end: chunk.end, showReadings: true)
            let spoken = card.lang == .ja
                ? segments.map { $0.annotation ?? $0.text }.joined()
                : chunk.text
            TTSService.shared.speak(spoken, lang: card.lang)
        } else {
            TTSService.shared.speak(ttsText(card), lang: card.lang)
        }
    }
}

/// One optional example sentence in Stack 2, with its own ruby, mismatch warning, translation, and sound button.
private struct BreakdownExampleCard: View {
    let example: BreakdownExample
    let lang: Lang
    let readingDisplay: ReadingDisplay

    private var showRomaji: Bool {
        lang == .ja && readingDisplay == .romanization && example.romanization != nil
    }

    private var hasRuby: Bool {
        !showRomaji && (lang == .ja || readingDisplay == .reading) && example.reading != nil
    }

    private var hasMismatch: Bool {
        guard hasRuby else { return false }
        return !readingSyllableMismatches(lang: lang, reading: example.reading).isEmpty
    }

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                if showRomaji, let romaji = example.romanization {
                    Text(verbatim: romaji)
                        .font(PhrasebookStyle.body(20))
                        .foregroundStyle(Theme.textBody)
                } else if hasRuby, let reading = example.reading {
                    RubyFlowText(units: RubyUnit.units(reading, lang: lang), baseFont: PhrasebookStyle.body(20), rubyFont: PhrasebookStyle.body(11))
                } else {
                    Text(verbatim: example.text)
                        .font(PhrasebookStyle.body(20))
                        .foregroundStyle(Theme.textBody)
                }

                if lang != .ja, !hasRuby, readingDisplay == .romanization,
                   let romanization = example.romanization, !romanization.isEmpty {
                    Text(verbatim: romanization)
                        .font(PhrasebookStyle.body(15))
                        .foregroundStyle(Theme.fgCaption)
                }

                if hasMismatch {
                    ReadingWarningLabel()
                }

                Text(verbatim: example.translation)
                    .font(PhrasebookStyle.translation(18))
                    .foregroundStyle(Theme.fgCaption)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                TTSService.shared.speak(ttsText(example, lang: lang), lang: lang)
            } label: {
                Image(systemName: "speaker.wave.2")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.textbookIcon)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(verbatim: "Play example: \(example.translation)"))
        }
        .padding(.top, 18)
        .padding(.bottom, 14)
        .padding(.leading, 20)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.textbookCard)
    }
}

// MARK: - Ruby text that wraps

private struct RubyAtom: Identifiable {
    let id: Int
    let text: String
    let annotation: String?
    let isMismatched: Bool
    var chunk: Int? = nil
    var opensChunk = false
    var closesChunk = false
}

private func rubyAtoms(_ segments: [ReadingSegment], startingAt firstId: Int = 0) -> [RubyAtom] {
    var atoms: [RubyAtom] = []
    for segment in segments {
        if let annotation = segment.annotation {
            atoms.append(RubyAtom(id: firstId + atoms.count, text: segment.text, annotation: annotation, isMismatched: segment.isMismatched))
            continue
        }
        for piece in breakablePieces(segment.text) {
            atoms.append(RubyAtom(id: firstId + atoms.count, text: piece, annotation: nil, isMismatched: false))
        }
    }
    return atoms
}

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

    var body: some View {
        VStack(spacing: 0) {
            if let annotation = atom.annotation {
                Text(verbatim: annotation)
                    .font(rubyFont)
                    .foregroundStyle(atom.isMismatched ? Theme.fgWarning : Theme.fgCaption)
                    .underline(atom.isMismatched, pattern: .dot, color: Theme.fgWarning)
                    .lineLimit(1)
                    .fixedSize()
            }
            Text(verbatim: atom.text)
                .font(baseFont)
                .foregroundStyle(Theme.textBody)
        }
    }
}
