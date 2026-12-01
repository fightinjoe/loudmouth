import SwiftUI
import LoudmouthCore

/// Where a card row sits; each surface mirrors one web `.card-row` treatment.
enum CardRowStyle {
    /// Language browse list (`.deck-view-list`).
    case browse
    /// Chapter-sheet lists and learner conversation lines (`.chapter-page .card-row`).
    case chapter
    /// Key phrases (`.chapter-list--phrases`): white, bordered, accent edge.
    case keyPhrase
    /// One response option inside an exchange turn bubble (`.chapter-turn`).
    case turn
    /// A partner line in the example conversation: white and bordered.
    case partnerLine
}

/// Reports a failed star change to the hosting pane (`null` clears it); web's inline content error.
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

/// One joined library entry (port of web `renderCardRow`). Tapping speaks; holding a Phrase for 500 ms
/// opens its breakdown without also speaking; the star is an independent 44 pt target shown only for
/// entries with a membership in `deckId`.
struct CardRowView: View {
    let entry: LibraryEntry
    let readingDisplay: ReadingDisplay
    /// The active phrasebook, or web's virtual `lang:<code>` id for language browse (no stars there).
    let deckId: String
    var style: CardRowStyle = .browse
    /// Reorder mode: no star, no speech, no breakdown.
    var isEditing: Bool = false

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.cardRowErrorHandler) private var errorHandler
    @State private var isStarPending = false
    @State private var breakdownCount = 0

    private var card: Card { entry.card }
    private var isPhrase: Bool { card.type == .phrase }
    private var isStarred: Bool { entry.isStarred }
    private var canStar: Bool { !isEditing && entry.membership?.deckId == deckId }

    var body: some View {
        term
            .padding(.top, verticalPadding)
            .padding(.bottom, 10)
            .padding(.leading, horizontalPadding)
            .padding(.trailing, horizontalPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background { surface }
            .contentShape(shape)
            .modifier(CardRowGestures(enabled: !isEditing, holdOpensBreakdown: isPhrase, onTap: speak, onHold: openBreakdown))
            .overlay(alignment: .topTrailing) {
                if canStar { starButton }
            }
            .sensoryFeedback(.impact, trigger: breakdownCount)
    }

    // MARK: Content (web `renderCardContent`)

    private var showRomaji: Bool {
        card.lang == .ja && readingDisplay == .romanization && card.romanization != nil
    }

    private var hasRuby: Bool {
        !showRomaji && (card.lang == .ja || readingDisplay == .reading) && card.reading != nil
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
            Text(verbatim: card.translation)
                .font(PhrasebookStyle.body(18))
                .foregroundStyle(Theme.fgCaption)
                .padding(.trailing, style == .browse ? 32 : 0)
            if case .word = card.kind, let definition = card.definition, !definition.isEmpty {
                Text(verbatim: definition)
                    .font(PhrasebookStyle.body(13))
                    .lineSpacing(3)
                    .foregroundStyle(Theme.fgCaption)
                    .padding(.top, 2)
                    .padding(.trailing, style == .browse ? 32 : 0)
            }
        }
        .padding(.trailing, style == .browse ? 0 : 18)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "Play pronunciation: \(card.translation)"))
        .accessibilityHint(isPhrase && !isEditing ? Text("Hold for phrase details") : Text(""))
        .accessibilityAddTraits(isEditing ? [] : .isButton)
        .accessibilityAction { if !isEditing { speak() } }
        .accessibilityActions {
            if isPhrase && !isEditing {
                Button("Phrase details") { openBreakdown() }
            }
        }
    }

    @ViewBuilder private var target: some View {
        if case let .chunk(source, _, _) = card.kind {
            SourceContextView(snapshot: source.snapshot, span: source.span)
        } else if showRomaji, let romanization = card.romanization {
            Text(verbatim: romanization)
        } else if hasRuby, let reading = card.reading {
            RubyFlowText(units: RubyUnit.units(reading))
        } else {
            Text(verbatim: card.text)
        }
    }

    // MARK: Surface

    private var verticalPadding: CGFloat { style == .browse ? 16 : 20 }
    private var horizontalPadding: CGFloat { style == .browse ? 16 : 20 }

    private var cornerRadius: CGFloat {
        switch style {
        case .browse, .keyPhrase: 16
        case .chapter, .partnerLine: 20
        case .turn: 0
        }
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: cornerRadius, style: .continuous) }

    @ViewBuilder private var surface: some View {
        switch style {
        case .browse:
            shape.fill(Theme.bgSubtle)
        case .chapter:
            shape.fill(isStarred ? Theme.phrasebookStarBg : Theme.bgSubtle)
        case .turn:
            Rectangle().fill(isStarred ? Theme.phrasebookStarBg : Color.clear)
        case .partnerLine:
            if isStarred {
                shape.fill(Theme.phrasebookStarBg)
            } else {
                shape.fill(Theme.bgSurface).overlay(shape.strokeBorder(PhrasebookStyle.gray200, lineWidth: 1))
            }
        case .keyPhrase:
            shape.fill(isStarred ? Theme.phrasebookStarBg : Theme.bgSurface)
                .overlay(alignment: .leading) {
                    Rectangle()
                        .fill(isStarred ? Theme.phrasebookAccent : Theme.phrasebookAccentSoft)
                        .frame(width: 4)
                }
                .clipShape(shape)
                .overlay(shape.strokeBorder(isStarred ? Theme.phrasebookStarLine : PhrasebookStyle.gray200, lineWidth: 1))
        }
    }

    // MARK: Star

    private var starButton: some View {
        Button(action: toggleStar) {
            Image(systemName: isStarred ? "star.fill" : "star")
                .font(.system(size: 21))
                .foregroundStyle(isStarred ? Theme.phrasebookAccent : Theme.divider)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isStarPending)
        .accessibilityLabel(Text(verbatim: "\(isStarred ? "Unstar" : "Star"): \(card.translation)"))
        .accessibilityValue(Text(isStarred ? "Starred" : "Not starred"))
        .accessibilityAddTraits(isStarred ? .isSelected : [])
    }

    // MARK: Actions (web `content-pane-actions.ts`)

    private func speak() {
        guard !isEditing else { return }
        if case let .chunk(source, _, _) = card.kind {
            TTSService.shared.speak(source.snapshot.text, lang: card.lang)
        } else {
            TTSService.shared.speak(ttsText(card), lang: card.lang)
        }
    }

    private func openBreakdown() {
        guard isPhrase, !isEditing, router.action == nil, router.details == nil else { return }
        breakdownCount += 1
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

/// Tap speaks; a 500 ms hold that stays within 8 pt opens the breakdown and suppresses the tap.
private struct CardRowGestures: ViewModifier {
    let enabled: Bool
    let holdOpensBreakdown: Bool
    let onTap: () -> Void
    let onHold: () -> Void

    func body(content: Content) -> some View {
        if !enabled {
            content
        } else if holdOpensBreakdown {
            content
                .onTapGesture(perform: onTap)
                .onLongPressGesture(minimumDuration: 0.5, maximumDistance: 8, perform: onHold)
        } else {
            content.onTapGesture(perform: onTap)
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
    var highlight: Color = Theme.phrasebookAccentSoft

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

    /// Annotated tokens stay whole; unannotated text splits so lines can wrap between CJK characters
    /// and after spaces. Empty annotations count as none (web treats them as falsy).
    static func units(_ tokens: [ReadingToken], highlighted: Bool = false) -> [RubyUnit] {
        tokens.flatMap { token -> [RubyUnit] in
            if let annotation = token.annotation, !annotation.isEmpty {
                return [RubyUnit(base: token.base, annotation: annotation, highlighted: highlighted)]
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
        let utf16 = Array(snapshot.text.utf16)
        let length = utf16.count
        let start = min(max(span.start, 0), length)
        let end = min(max(span.end, start), length)
        var tokens: [(start: Int, end: Int, annotation: String?)] = []
        var offset = 0
        for token in reading {
            let tokenStart = offset
            offset += token.base.utf16.count
            tokens.append((tokenStart, offset, token.annotation))
        }
        func range(_ from: Int, _ to: Int, highlighted: Bool) -> [RubyUnit] {
            var units: [RubyUnit] = []
            for token in tokens {
                let lower = max(from, token.start)
                let upper = min(to, token.end, length)
                guard upper > lower else { continue }
                let text = String(decoding: utf16[lower..<upper], as: UTF16.self)
                if lower == token.start, upper == token.end, let annotation = token.annotation, !annotation.isEmpty {
                    units.append(RubyUnit(base: text, annotation: annotation, highlighted: highlighted))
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
/// annotation row so bases share a baseline.
struct RubyFlowText: View {
    let units: [RubyUnit]
    var baseFont: Font = PhrasebookStyle.body(22)
    var rubyFont: Font = PhrasebookStyle.body(11)
    var highlight: Color = Theme.phrasebookAccentSoft

    var body: some View {
        let reservesRuby = units.contains { $0.annotation != nil }
        FlowLayout {
            ForEach(units.indices, id: \.self) { index in
                let unit = units[index]
                VStack(spacing: 0) {
                    if reservesRuby {
                        Text(verbatim: unit.annotation ?? " ")
                            .font(rubyFont)
                            .foregroundStyle(Theme.fgCaption)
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
