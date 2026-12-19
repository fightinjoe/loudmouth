import Foundation

// Official Ukrainian Cyrillic-to-Latin transliteration
// (Cabinet of Ministers of Ukraine Resolution No. 55, 27 January 2010),
// ported from `web/app/src/js/ukrainian-romanization.ts`.

private final class ScriptRegex: @unchecked Sendable {
    let regex: NSRegularExpression
    init(_ pattern: String) {
        self.regex = try! NSRegularExpression(pattern: pattern)
    }
    func matches(_ text: String) -> Bool {
        regex.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil
    }
}

private let cyrillicRegex = ScriptRegex("\\p{Script=Cyrillic}")
private let latinRegex = ScriptRegex("\\p{Script=Latin}")
private let apostrophes: Set<Unicode.Scalar> = ["'", "\u{2019}", "\u{02BC}"]

private let baseMap: [String: String] = [
    "а": "a", "б": "b", "в": "v", "г": "h", "ґ": "g", "д": "d", "е": "e",
    "ж": "zh", "з": "z", "и": "y", "і": "i", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch", "ь": "",
]

private let positionalMap: [String: (initial: String, medial: String)] = [
    "є": ("ye", "ie"),
    "ї": ("yi", "i"),
    "й": ("y", "i"),
    "ю": ("yu", "iu"),
    "я": ("ya", "ia"),
]

private func isCyrillic(_ text: String?) -> Bool {
    guard let text else { return false }
    return cyrillicRegex.matches(text)
}

private func isUpperCyrillic(_ text: String?) -> Bool {
    guard let text, isCyrillic(text) else { return false }
    return text != text.lowercased()
}

private func isLowerCyrillic(_ text: String?) -> Bool {
    guard let text, isCyrillic(text) else { return false }
    return text == text.lowercased()
}

private func formatCase(_ latin: String, isUpper: Bool, allCaps: Bool) -> String {
    guard !latin.isEmpty, isUpper else { return latin }
    if allCaps { return latin.uppercased() }
    return latin.prefix(1).uppercased() + latin.dropFirst()
}

private struct RomanizedSpan {
    let start: Int
    let end: Int
    let text: String
}

private func transliterateSpans(_ text: String) -> [RomanizedSpan] {
    var chars: [(scalar: Unicode.Scalar, str: String, start: Int, end: Int)] = []
    var offset = 0
    for scalar in text.unicodeScalars {
        let end = offset + scalar.utf16.count
        chars.append((scalar, String(scalar), offset, end))
        offset = end
    }

    func peekCyrillic(from startIndex: Int) -> String? {
        guard startIndex < chars.count else { return nil }
        for index in startIndex..<chars.count {
            let entry = chars[index]
            if apostrophes.contains(entry.scalar) { continue }
            return isCyrillic(entry.str) ? entry.str : nil
        }
        return nil
    }

    var spans: [RomanizedSpan] = []
    var inWord = false
    var prevCyrillic: String? = nil

    var index = 0
    while index < chars.count {
        let entry = chars[index]
        if apostrophes.contains(entry.scalar) {
            index += 1
            continue
        }

        if !isCyrillic(entry.str) {
            spans.append(RomanizedSpan(start: entry.start, end: entry.end, text: entry.str))
            inWord = false
            prevCyrillic = nil
            index += 1
            continue
        }

        let lower = entry.str.lowercased()
        let isUpper = entry.str != lower
        let nextEntry = index + 1 < chars.count ? chars[index + 1] : nil

        if lower == "з", let nextEntry, nextEntry.str.lowercased() == "г" {
            let nextIsUpper = nextEntry.str != nextEntry.str.lowercased()
            let allCaps = isUpper && nextIsUpper
            spans.append(RomanizedSpan(
                start: entry.start,
                end: nextEntry.end,
                text: formatCase("zgh", isUpper: isUpper, allCaps: allCaps)
            ))
            inWord = true
            prevCyrillic = nextEntry.str
            index += 2
            continue
        }

        let nextCyrillic = peekCyrillic(from: index + 1)
        let allCaps = isUpper && (
            isUpperCyrillic(nextCyrillic)
            || (!isLowerCyrillic(nextCyrillic) && isUpperCyrillic(prevCyrillic))
        )

        if let positional = positionalMap[lower] {
            spans.append(RomanizedSpan(
                start: entry.start,
                end: entry.end,
                text: formatCase(inWord ? positional.medial : positional.initial, isUpper: isUpper, allCaps: allCaps)
            ))
            inWord = true
            prevCyrillic = entry.str
            index += 1
            continue
        }

        if let mapped = baseMap[lower] {
            if !mapped.isEmpty {
                spans.append(RomanizedSpan(
                    start: entry.start,
                    end: entry.end,
                    text: formatCase(mapped, isUpper: isUpper, allCaps: allCaps)
                ))
            }
            inWord = true
            prevCyrillic = entry.str
            index += 1
            continue
        }

        spans.append(RomanizedSpan(start: entry.start, end: entry.end, text: entry.str))
        inWord = true
        prevCyrillic = entry.str
        index += 1
    }

    return spans
}

/// Transliterates Ukrainian Cyrillic text to Latin script using the 2010 Cabinet of Ministers of
/// Ukraine national system. Returns `nil` if the input contains no Cyrillic characters.
public func ukrainianRomanization(_ text: String) -> String? {
    guard cyrillicRegex.matches(text) else { return nil }
    let result = transliterateSpans(text).map(\.text).joined()
    return latinRegex.matches(result) ? result : nil
}

/// Transliterates a UTF-16 slice `[start, end)` of Ukrainian text using the surrounding text for
/// word-initial, digraph, and casing context.
public func ukrainianRomanizationRange(_ text: String, start: Int, end: Int) -> String {
    if end <= start { return "" }
    let units = Array(text.utf16)
    let clampedStart = min(max(start, 0), units.count)
    let clampedEnd = min(max(end, clampedStart), units.count)
    if !cyrillicRegex.matches(text) {
        return String(decoding: units[clampedStart..<clampedEnd], as: UTF16.self)
    }
    var result = ""
    for span in transliterateSpans(text) where span.start >= clampedStart && span.start < clampedEnd {
        result += span.text
    }
    return result
}

/// Resolves romanization for any card/item across supported languages (`uk`, `ja`, and others).
public func resolveRomanization(
    lang: Lang,
    text: String,
    reading: [ReadingToken]? = nil,
    romanization: String? = nil,
    capitalize: Bool = false
) -> String? {
    switch lang {
    case .uk:
        return romanization ?? ukrainianRomanization(text)
    case .ja:
        return japaneseRomanization(text: text, reading: reading, romanization: romanization, capitalize: capitalize)
    default:
        return romanization
    }
}
