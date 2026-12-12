import SwiftUI
import LoudmouthCore

/// Reports a failed star change to the hosting pane (`nil` clears it); web's inline content error.
struct CardRowErrorHandler {
    let report: (String?) -> Void
}

private struct CardRowErrorHandlerKey: EnvironmentKey {
    static let defaultValue = CardRowErrorHandler { _ in }
}

extension EnvironmentValues {
    var cardRowErrorHandler: CardRowErrorHandler {
        get { self[CardRowErrorHandlerKey.self] }
        set { self[CardRowErrorHandlerKey.self] = newValue }
    }
}

/// Warning shown beneath target/reading when a Chinese reading has mismatched pinyin syllables.
struct ReadingWarningLabel: View {
    var body: some View {
        Text("Pronunciation may be incomplete")
            .font(PhrasebookStyle.body(13))
            .foregroundStyle(Theme.fgWarning)
    }
}

/// One joined library entry (port of web `renderCardRow` in `web/app/src/components/card.ts`).
///
/// - Every card ends in a trailing sound button that speaks it.
/// - Tapping a Phrase row opens its breakdown; tapping a Word or Chunk speaks it. There is no long press.
/// - Swiping a row left reveals its 64 pt star tray (only when `entry.membership?.deckId == deckId`);
///   tapping the row while the tray is open closes the tray instead of activating the row.
/// - Exchanges and conversations indicate speakers solely by a 3 pt edge bar (`partner` left, `you` right).
struct CardRowView: View {
    let entry: LibraryEntry
    let readingDisplay: ReadingDisplay
    /// The active phrasebook, or web's virtual `lang:<code>` id for read-only language views.
    let deckId: String
    /// Optional speaker edge (`partner` = leading 3 pt bar, `you` = trailing 3 pt bar).
    var speaker: Speaker? = nil
    /// Inside the Starred tab, rows keep the quiet card surface rather than blue starred fill.
    var suppressStarTint: Bool = false
    /// Reorder mode: hides sound button and star tray; disables tap/swipe.
    var isEditing: Bool = false
    /// Brief "In context ›" accent ring highlight.
    var isHighlighted: Bool = false
    /// Whether this row is read-only (hides star tray even if a membership exists, e.g. Language Starred).
    var readOnly: Bool = false

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.phrasebookPalette) private var palette
    @Environment(\.cardRowErrorHandler) private var errorHandler
    @State private var isStarPending = false
    @State private var trayOffset: CGFloat = 0
    @State private var isTrayOpen = false

    private static let trayWidth = PhrasebookStyle.cardTrayWidth
    private static let revealThreshold: CGFloat = 40

    private var card: Card { entry.card }
    private var isPhrase: Bool { card.type == .phrase }
    private var isStarred: Bool { entry.isStarred }
    private var canStar: Bool { !readOnly && !isEditing && entry.membership?.deckId == deckId }

    var body: some View {
        ZStack(alignment: .trailing) {
            if canStar {
                starTray
            }
            rowSurface
                .offset(x: canStar ? trayOffset : 0)
                .highPriorityGesture(canStar ? swipeGesture : nil)
        }
        .clipped()
        .onChange(of: isEditing) { _, editing in
            if editing { closeTray(animated: false) }
        }
    }

    // MARK: Main row surface

    private var rowSurface: some View {
        HStack(alignment: .top, spacing: 8) {
            term
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture(perform: handleRowTap)

            if !isEditing {
                soundButton
            }
        }
        .padding(.top, 20)
        .padding(.bottom, 10)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(rowFill)
        .overlay(alignment: .leading) {
            if speaker == .partner {
                Rectangle().fill(Theme.textbookSpeakerEdge).frame(width: 3)
            }
        }
        .overlay(alignment: .trailing) {
            if speaker == .you {
                Rectangle().fill(Theme.textbookSpeakerEdge).frame(width: 3)
            }
        }
        .overlay {
            if isHighlighted {
                Rectangle()
                    .strokeBorder(palette.accent, lineWidth: 3)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: accessibilityRowLabel))
        .accessibilityHint(Text(accessibilityRowHint))
        .accessibilityAddTraits(isEditing ? [] : .isButton)
        .accessibilityAction { handleRowTap() }
        .accessibilityActions {
            if !isEditing {
                Button("Speak") { speak() }
                if isPhrase {
                    Button("Phrase details") { openBreakdown() }
                }
                if canStar {
                    Button(isStarred ? "Unstar" : "Star") { toggleStar() }
                }
            }
        }
    }

    private var rowFill: Color {
        if !readOnly && isStarred && !suppressStarTint {
            return Theme.textbookBlueSoft
        }
        return Theme.textbookCard
    }

    private var accessibilityRowLabel: String {
        let base = "\(card.text), \(card.translation)"
        if canStar && isStarred { return "\(base), starred" }
        return base
    }

    private var accessibilityRowHint: String {
        if isEditing { return "" }
        return isPhrase ? "Double-tap for phrase breakdown" : "Double-tap to play pronunciation"
    }

    // MARK: Swipe-left star tray

    private var starTray: some View {
        Button(action: {
            toggleStar()
            closeTray(animated: true)
        }) {
            Image(systemName: isStarred ? "star.fill" : "star")
                .font(.system(size: 21))
                .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                .frame(width: Self.trayWidth)
                .frame(maxHeight: .infinity)
                .background(Theme.textbookBlueSoft)
        }
        .buttonStyle(.plain)
        .disabled(isStarPending)
        .accessibilityLabel(Text(verbatim: "\(isStarred ? "Unstar" : "Star"): \(card.translation)"))
    }

    private var swipeGesture: some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .local)
            .onChanged { value in
                // Only engage horizontal drags so vertical scrolling remains effortless.
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                let base: CGFloat = isTrayOpen ? -Self.trayWidth : 0
                let proposed = base + value.translation.width
                trayOffset = min(0, max(-Self.trayWidth, proposed))
            }
            .onEnded { value in
                let base: CGFloat = isTrayOpen ? -Self.trayWidth : 0
                let final = base + value.translation.width
                let shouldOpen = isTrayOpen
                    ? final < -(Self.trayWidth - Self.revealThreshold)
                    : final < -Self.revealThreshold
                withAnimation(.easeOut(duration: 0.2)) {
                    isTrayOpen = shouldOpen
                    trayOffset = shouldOpen ? -Self.trayWidth : 0
                }
            }
    }

    private func closeTray(animated: Bool) {
        guard isTrayOpen || trayOffset != 0 else { return }
        if animated {
            withAnimation(.easeOut(duration: 0.2)) {
                isTrayOpen = false
                trayOffset = 0
            }
        } else {
            isTrayOpen = false
            trayOffset = 0
        }
    }

    // MARK: Sound button

    private var soundButton: some View {
        Button(action: {
            if isTrayOpen {
                closeTray(animated: true)
            } else {
                speak()
            }
        }) {
            Image(systemName: "speaker.wave.2")
                .font(.system(size: 18))
                .foregroundStyle(Theme.textbookIcon)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: "Play pronunciation: \(card.translation)"))
    }

    // MARK: Content (web `renderCardContent`)

    private var showRomaji: Bool {
        card.lang == .ja && readingDisplay == .romanization && card.romanization != nil
    }

    private var hasRuby: Bool {
        !showRomaji && (card.lang == .ja || readingDisplay == .reading) && card.reading != nil
    }

    private var hasReadingMismatch: Bool {
        if case let .chunk(source, _, _) = card.kind {
            return !readingSyllableMismatches(lang: source.snapshot.lang, reading: source.snapshot.reading).isEmpty
        }
        guard hasRuby else { return false }
        return !readingSyllableMismatches(lang: card.lang, reading: card.reading).isEmpty
    }

    /// Romanization on its own line: non-Japanese cards in romanization mode without ruby.
    private var separateReading: String? {
        guard card.lang != .ja, !hasRuby, readingDisplay == .romanization,
              let romanization = card.romanization, !romanization.isEmpty else { return nil }
        return romanization
    }

    private var term: some View {
        VStack(alignment: .leading, spacing: 6) {
            target
                .font(PhrasebookStyle.body(22))
                .foregroundStyle(Theme.textBody)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let separateReading {
                Text(verbatim: separateReading)
                    .font(PhrasebookStyle.body(16))
                    .foregroundStyle(Theme.fgCaption)
            }
            if hasReadingMismatch {
                ReadingWarningLabel()
            }
            Text(verbatim: card.translation)
                .font(PhrasebookStyle.translation(18))
                .foregroundStyle(Theme.fgCaption)
            if case .word = card.kind, let definition = card.definition, !definition.isEmpty {
                Text(verbatim: definition)
                    .font(PhrasebookStyle.definition(14))
                    .lineSpacing(3)
                    .foregroundStyle(Theme.fgCaption)
                    .padding(.top, 2)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var target: some View {
        if case let .chunk(source, _, _) = card.kind {
            SourceContextView(snapshot: source.snapshot, span: source.span)
        } else if showRomaji, let romanization = card.romanization {
            Text(verbatim: romanization)
        } else if hasRuby, let reading = card.reading {
            RubyFlowText(units: RubyUnit.units(reading, lang: card.lang))
        } else {
            Text(verbatim: card.text)
        }
    }

    // MARK: Actions

    private func handleRowTap() {
        guard !isEditing else { return }
        if isTrayOpen {
            closeTray(animated: true)
            return
        }
        if isPhrase {
            openBreakdown()
        } else {
            speak()
        }
    }

    private func speak() {
        guard !isEditing else { return }
        if case let .chunk(source, _, _) = card.kind {
            TTSService.shared.speak(
                ttsText(lang: source.snapshot.lang, text: source.snapshot.text, reading: source.snapshot.reading),
                lang: card.lang
            )
        } else {
            TTSService.shared.speak(ttsText(card), lang: card.lang)
        }
    }

    private func openBreakdown() {
        guard isPhrase, !isEditing, router.action == nil, router.details == nil else { return }
        router.showBreakdown(BreakdownSelection(deckId: deckId, entry: entry))
    }

    private func toggleStar() {
        guard canStar, !isStarPending else { return }
        isStarPending = true
        errorHandler.report(nil)
        let deckId = deckId
        let cardId = entry.cardId
        Task {
            do {
                _ = try await library.toggleStar(deckId: deckId, target: .cardId(cardId))
                let count = library.graph.reviewEntries(deckId: deckId).count
                AccessibilityNotification.Announcement("\(count) cards starred in this phrasebook.").post()
            } catch {
                errorHandler.report(PhrasebookStyle.errorMessage(error))
            }
            isStarPending = false
        }
    }
}

// MARK: - Source context (web `source-context.ts`)

/// A preserved source snapshot with its saved span highlighted. Spans and reading offsets are UTF-16;
/// a reading token cut by the span keeps its text but loses its ruby.
struct SourceContextView: View {
    let snapshot: Snapshot
    let span: Span
    var showReadings: Bool = true
    var highlight: Color = Theme.textbookHighlight

    var body: some View {
        if let units = RubyUnit.sourceUnits(snapshot: snapshot, span: span, showReadings: showReadings) {
            RubyFlowText(units: units, highlight: highlight)
        } else {
            Text(attributed)
        }
    }

    private var attributed: AttributedString {
        let (before, selected, after) = RubyUnit.sourceSlices(snapshot.text, span: span)
        var marked = AttributedString(selected)
        marked.backgroundColor = highlight
        return AttributedString(before) + marked + AttributedString(after)
    }
}

// MARK: - Ruby flow

/// One line-breakable piece of ruby text: an annotated token, or a run of unannotated text.
struct RubyUnit: Hashable {
    var base: String
    var annotation: String?
    var highlighted: Bool = false
    var isMismatched: Bool = false

    /// Annotated tokens stay whole; unannotated text splits so lines can wrap between CJK characters
    /// and after spaces. Empty annotations count as none (web treats them as falsy).
    static func units(_ tokens: [ReadingToken], lang: Lang = .ja, highlighted: Bool = false) -> [RubyUnit] {
        let mismatches = Set(readingSyllableMismatches(lang: lang, reading: tokens))
        return tokens.enumerated().flatMap { index, token -> [RubyUnit] in
            if let annotation = token.annotation, !annotation.isEmpty {
                return [RubyUnit(
                    base: token.base,
                    annotation: annotation,
                    highlighted: highlighted,
                    isMismatched: mismatches.contains(index)
                )]
            }
            return breakableRuns(token.base).map { RubyUnit(base: $0, annotation: nil, highlighted: highlighted) }
        }
    }

    /// `[before, span, after]` slices of `text` at UTF-16 offsets, clamped to the text.
    static func sourceSlices(_ text: String, span: Span) -> (String, String, String) {
        let utf16 = Array(text.utf16)
        let start = min(max(span.start, 0), utf16.count)
        let end = min(max(span.end, start), utf16.count)
        return (
            String(decoding: utf16[0..<start], as: UTF16.self),
            String(decoding: utf16[start..<end], as: UTF16.self),
            String(decoding: utf16[end...], as: UTF16.self)
        )
    }

    /// Units for a snapshot with readings (web `renderRange` over before/span/after), or nil without them.
    static func sourceUnits(snapshot: Snapshot, span: Span, showReadings: Bool) -> [RubyUnit]? {
        guard showReadings, let reading = snapshot.reading else { return nil }
        let mismatches = Set(readingSyllableMismatches(lang: snapshot.lang, reading: reading))
        let utf16 = Array(snapshot.text.utf16)
        let length = utf16.count
        let start = min(max(span.start, 0), length)
        let end = min(max(span.end, start), length)
        var tokens: [(index: Int, start: Int, end: Int, annotation: String?)] = []
        var offset = 0
        for (index, token) in reading.enumerated() {
            let tokenStart = offset
            offset += token.base.utf16.count
            tokens.append((index, tokenStart, offset, token.annotation))
        }
        func range(_ from: Int, _ to: Int, highlighted: Bool) -> [RubyUnit] {
            var units: [RubyUnit] = []
            for token in tokens {
                let lower = max(from, token.start)
                let upper = min(to, token.end, length)
                guard upper > lower else { continue }
                let text = String(decoding: utf16[lower..<upper], as: UTF16.self)
                if lower == token.start, upper == token.end, let annotation = token.annotation, !annotation.isEmpty {
                    units.append(RubyUnit(
                        base: text,
                        annotation: annotation,
                        highlighted: highlighted,
                        isMismatched: mismatches.contains(token.index)
                    ))
                } else {
                    units += breakableRuns(text).map { RubyUnit(base: $0, annotation: nil, highlighted: highlighted) }
                }
            }
            return units
        }
        return range(0, start, highlighted: false) + range(start, end, highlighted: true) + range(end, length, highlighted: false)
    }

    /// Splits text into runs that may start a new line: each CJK character alone, other text by word
    /// with trailing spaces attached.
    static func breakableRuns(_ text: String) -> [String] {
        var runs: [String] = []
        var current = ""
        for character in text {
            if character.isWhitespace {
                current.append(character)
                runs.append(current)
                current = ""
            } else if character.unicodeScalars.contains(where: isCJK) {
                if !current.isEmpty { runs.append(current) }
                current = ""
                runs.append(String(character))
            } else {
                current.append(character)
            }
        }
        if !current.isEmpty { runs.append(current) }
        return runs
    }

    private static func isCJK(_ scalar: Unicode.Scalar) -> Bool {
        if scalar.properties.isIdeographic { return true }
        switch scalar.value {
        case 0x3000...0x30FF, 0x31F0...0x31FF, 0xFF00...0xFFEF: return true
        default: return false
        }
    }
}

/// Wrapping ruby text: annotations sit above their base; every unit on a ruby line reserves the
/// annotation row so bases share a baseline. Mismatched Chinese readings render in warning red with a dotted underline.
struct RubyFlowText: View {
    let units: [RubyUnit]
    var baseFont: Font = PhrasebookStyle.body(22)
    var rubyFont: Font = PhrasebookStyle.body(11)
    var highlight: Color = Theme.textbookHighlight

    var body: some View {
        let reservesRuby = units.contains { $0.annotation != nil }
        FlowLayout {
            ForEach(units.indices, id: \.self) { index in
                let unit = units[index]
                VStack(spacing: 0) {
                    if reservesRuby {
                        Text(verbatim: unit.annotation ?? " ")
                            .font(rubyFont)
                            .foregroundStyle(unit.isMismatched ? Theme.fgWarning : Theme.fgCaption)
                            .underline(unit.isMismatched, pattern: .dot, color: Theme.fgWarning)
                            .lineLimit(1)
                            .opacity(unit.annotation == nil ? 0 : 1)
                    }
                    Text(verbatim: unit.base)
                        .font(baseFont)
                        .foregroundStyle(Theme.textBody)
                }
                .fixedSize()
                .background {
                    if unit.highlighted {
                        RoundedRectangle(cornerRadius: 3).fill(highlight)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: units.map(\.base).joined()))
    }
}
