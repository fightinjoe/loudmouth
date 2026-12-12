import SwiftUI
import LoudmouthCore

/// One styled piece of review text: plain or ruby-annotated base text, optionally highlighted or flagged.
struct ReviewRun: Hashable {
    var text: String
    var annotation: String?
    var isMarked: Bool
    var isMismatched: Bool = false
}

extension ReviewRun {
    /// Constant blank that replaces a masked Chunk span (web `renderSourceContext` mask).
    static let maskPlaceholder = "____"

    /// A whole card target: ruby tokens when the card has a reading, otherwise its text (web `renderTarget`).
    static func target(_ card: Card) -> [ReviewRun] {
        guard let reading = card.reading else { return [ReviewRun(text: card.text, annotation: nil, isMarked: false)] }
        let mismatches = Set(readingSyllableMismatches(lang: card.lang, reading: reading))
        return reading.enumerated().map { index, token in
            let annotation = nonEmpty(token.annotation)
            return ReviewRun(
                text: token.base,
                annotation: annotation,
                isMarked: false,
                isMismatched: annotation != nil && mismatches.contains(index)
            )
        }
    }

    /// The full snapshot with only the UTF-16 `span` highlighted (web `renderSourceContext`).
    /// Reading tokens cut by a span boundary render as plain text; masking replaces the span with a constant
    /// blank and carries no annotation.
    static func sourceContext(_ snapshot: Snapshot, span: Span, mask: Bool) -> [ReviewRun] {
        let units = Array(snapshot.text.utf16)
        let tokens = readingRanges(snapshot)
        var runs = range(units, 0, span.start, tokens, marked: false)
        if mask {
            runs.append(ReviewRun(text: maskPlaceholder, annotation: nil, isMarked: true))
        } else {
            runs += range(units, span.start, span.end, tokens, marked: true)
        }
        runs += range(units, span.end, units.count, tokens, marked: false)
        return runs
    }

    private struct TokenRange {
        let start: Int
        let end: Int
        let annotation: String?
        let isMismatched: Bool
    }

    /// UTF-16 offsets of each reading token within the snapshot text (web `readingTokens`).
    private static func readingRanges(_ snapshot: Snapshot) -> [TokenRange]? {
        guard let reading = snapshot.reading else { return nil }
        let mismatches = Set(readingSyllableMismatches(lang: snapshot.lang, reading: reading))
        var offset = 0
        return reading.enumerated().map { index, token in
            let start = offset
            offset += token.base.utf16.count
            return TokenRange(
                start: start,
                end: offset,
                annotation: token.annotation,
                isMismatched: mismatches.contains(index)
            )
        }
    }

    /// Web `renderRange`: ruby only for tokens wholly inside `[start, end)`.
    private static func range(_ units: [UInt16], _ start: Int, _ end: Int, _ tokens: [TokenRange]?, marked: Bool) -> [ReviewRun] {
        guard let tokens else {
            let text = slice(units, start, end)
            return text.isEmpty ? [] : [ReviewRun(text: text, annotation: nil, isMarked: marked)]
        }
        return tokens.compactMap { token in
            let from = max(start, token.start)
            let to = min(end, token.end)
            guard to > from else { return nil }
            let whole = from == token.start && to == token.end
            let annotation = whole ? nonEmpty(token.annotation) : nil
            return ReviewRun(
                text: slice(units, from, to),
                annotation: annotation,
                isMarked: marked,
                isMismatched: whole && annotation != nil && token.isMismatched
            )
        }
    }

    /// `String.prototype.slice` over UTF-16 code units (clamped like JS).
    private static func slice(_ units: [UInt16], _ start: Int, _ end: Int) -> String {
        let lower = min(max(start, 0), units.count)
        let upper = min(max(end, lower), units.count)
        return String(decoding: units[lower..<upper], as: UTF16.self)
    }

    private static func nonEmpty(_ annotation: String?) -> String? {
        guard let annotation, !annotation.isEmpty else { return nil }
        return annotation
    }
}

/// Renders review runs. Text without annotations wraps natively; annotated text wraps unit by unit with ruby
/// above each annotated token. Highlighted runs use the accent color with an underline; mismatched Chinese
/// readings use warning red with a dotted underline.
struct ReviewRichText: View {
    let runs: [ReviewRun]
    var size: CGFloat
    var color: Color
    var centered: Bool
    var tracking: CGFloat = 0

    var body: some View {
        if runs.contains(where: { $0.annotation != nil }) {
            FlowLayout(lineSpacing: 4, centered: centered) {
                ForEach(units.indices, id: \.self) { index in
                    unitView(units[index])
                }
            }
        } else {
            runs.reduce(Text(verbatim: "")) { text, run in
                text + styled(Text(verbatim: run.text), marked: run.isMarked)
            }
            .font(.system(size: size))
            .tracking(tracking)
            .foregroundStyle(color)
            .multilineTextAlignment(centered ? .center : .leading)
        }
    }

    /// Annotated runs stay whole; plain runs split into characters so they can wrap anywhere (CJK text).
    private var units: [ReviewRun] {
        runs.flatMap { run -> [ReviewRun] in
            guard run.annotation == nil else { return [run] }
            return run.text.map { ReviewRun(text: String($0), annotation: nil, isMarked: run.isMarked) }
        }
    }

    private func styled(_ text: Text, marked: Bool) -> Text {
        guard marked else { return text }
        return text.foregroundStyle(Theme.accent).underline(true, color: Theme.accent)
    }

    private func unitView(_ unit: ReviewRun) -> some View {
        VStack(spacing: 0) {
            if let annotation = unit.annotation {
                Text(verbatim: annotation)
                    .font(.system(size: size * 0.55))
                    .foregroundStyle(unit.isMismatched ? Theme.fgWarning : Theme.fgCaption)
                    .underline(unit.isMismatched, pattern: .dot, color: Theme.fgWarning)
            }
            Text(verbatim: unit.text)
                .font(.system(size: size))
                .tracking(tracking)
                .foregroundStyle(unit.isMarked ? Theme.accent : color)
                .overlay(alignment: .bottom) {
                    if unit.isMarked {
                        Rectangle()
                            .fill(Theme.accent)
                            .frame(height: 2)
                            .offset(y: 2)
                    }
                }
        }
        .fixedSize()
    }
}
