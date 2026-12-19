import Foundation

// Modified Hepburn romanization for Japanese (port of `web/app/src/js/japanese-romanization.ts`).

private final class RegexBox: @unchecked Sendable {
    let regex: NSRegularExpression
    init(_ pattern: String) {
        self.regex = try! NSRegularExpression(pattern: pattern)
    }
    func matches(_ text: String) -> Bool {
        regex.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil
    }
}

private let hanRegex = RegexBox("\\p{Script=Han}")

private let macronMap: [Character: String] = [
    "a": "ā", "i": "ī", "u": "ū", "e": "ē", "o": "ō",
]

private let punctuationMap: [Unicode.Scalar: String] = [
    "。": ".", "、": ",", "？": "?", "！": "!",
    "「": "\"", "」": "\"", "『": "\"", "』": "\"",
    "（": "(", "）": ")", "・": " ", "\u{3000}": " ",
]

private let digraphMap: [String: String] = [
    "きゃ": "kya", "きゅ": "kyu", "きょ": "kyo",
    "しゃ": "sha", "しゅ": "shu", "しょ": "sho", "しぇ": "she",
    "ちゃ": "cha", "ちゅ": "chu", "ちょ": "cho", "ちぇ": "che",
    "にゃ": "nya", "にゅ": "nyu", "にょ": "nyo",
    "ひゃ": "hya", "ひゅ": "hyu", "ひょ": "hyo",
    "みゃ": "mya", "みゅ": "myu", "みょ": "myo",
    "りゃ": "rya", "りゅ": "ryu", "りょ": "ryo",
    "ぎゃ": "gya", "ぎゅ": "gyu", "ぎょ": "gyo",
    "じゃ": "ja", "じゅ": "ju", "じょ": "jo", "じぇ": "je",
    "ぢゃ": "ja", "ぢゅ": "ju", "ぢょ": "jo",
    "びゃ": "bya", "びゅ": "byu", "びょ": "byo",
    "ぴゃ": "pya", "ぴゅ": "pyu", "ぴょ": "pyo",
    "ふぁ": "fa", "ふぃ": "fi", "ふぇ": "fe", "ふぉ": "fo", "ふゅ": "fyu",
    "てぃ": "ti", "でぃ": "di", "とぅ": "tu", "どぅ": "du",
    "うぃ": "wi", "うぇ": "we", "うぉ": "wo",
    "ゔぁ": "va", "ゔぃ": "vi", "ゔぇ": "ve", "ゔぉ": "vo", "ゔゅ": "vyu",
    "つぁ": "tsa", "つぃ": "tsi", "つぇ": "tse", "つぉ": "tso",
]

private let singleMap: [Unicode.Scalar: String] = [
    "あ": "a", "い": "i", "う": "u", "え": "e", "お": "o",
    "か": "ka", "き": "ki", "く": "ku", "け": "ke", "こ": "ko",
    "さ": "sa", "し": "shi", "す": "su", "せ": "se", "そ": "so",
    "た": "ta", "ち": "chi", "つ": "tsu", "て": "te", "と": "to",
    "な": "na", "に": "ni", "ぬ": "nu", "ね": "ne", "の": "no",
    "は": "ha", "ひ": "hi", "ふ": "fu", "へ": "he", "ほ": "ho",
    "ま": "ma", "み": "mi", "む": "mu", "め": "me", "も": "mo",
    "や": "ya", "ゆ": "yu", "よ": "yo",
    "ら": "ra", "り": "ri", "る": "ru", "れ": "re", "ろ": "ro",
    "わ": "wa", "ゐ": "i", "ゑ": "e", "を": "o",
    "が": "ga", "ぎ": "gi", "ぐ": "gu", "げ": "ge", "ご": "go",
    "ざ": "za", "じ": "ji", "ず": "zu", "ぜ": "ze", "ぞ": "zo",
    "だ": "da", "ぢ": "ji", "づ": "zu", "で": "de", "ど": "do",
    "ば": "ba", "び": "bi", "ぶ": "bu", "べ": "be", "ぼ": "bo",
    "ぱ": "pa", "ぴ": "pi", "ぷ": "pu", "ぺ": "pe", "ぽ": "po",
    "ゔ": "vu",
    "ぁ": "a", "ぃ": "i", "ぅ": "u", "ぇ": "e", "ぉ": "o",
    "ゃ": "ya", "ゅ": "yu", "ょ": "yo", "ゎ": "wa",
]

private func toHiragana(_ scalar: Unicode.Scalar) -> Unicode.Scalar {
    if scalar.value >= 0x30A1 && scalar.value <= 0x30F6,
       let converted = Unicode.Scalar(scalar.value - 0x60) {
        return converted
    }
    return scalar
}

private func isKana(_ scalar: Unicode.Scalar) -> Bool {
    (0x3040...0x309F).contains(scalar.value) || (0x30A0...0x30FF).contains(scalar.value)
}

private func isAsciiAlphanumeric(_ scalar: Unicode.Scalar) -> Bool {
    (0x30...0x39).contains(scalar.value)
        || (0x41...0x5A).contains(scalar.value)
        || (0x61...0x7A).contains(scalar.value)
}

private func isAsciiLetter(_ scalar: Unicode.Scalar) -> Bool {
    (0x41...0x5A).contains(scalar.value) || (0x61...0x7A).contains(scalar.value)
}

private func isAsciiConsonant(_ char: Character) -> Bool {
    guard let ascii = char.asciiValue else { return false }
    let lower = ascii | 0x20
    return (0x61...0x7A).contains(lower) && !([0x61, 0x65, 0x69, 0x6F, 0x75] as Set<UInt8>).contains(lower)
}

private func startsWithVowelOrY(_ text: String) -> Bool {
    guard let first = text.first else { return false }
    return "aeiouyāīūēō".contains(first)
}

private func isWordEnd(_ scalar: Unicode.Scalar?) -> Bool {
    guard let scalar else { return true }
    if scalar.properties.isWhitespace { return true }
    if punctuationMap[scalar] != nil { return true }
    switch scalar.value {
    case 0x2E, 0x2C, 0x21, 0x3F, 0x3B, 0x3A, 0x27, 0x22, 0x28, 0x29, 0x5B, 0x5D:
        return true
    default:
        return false
    }
}

private func endsWithSpaceOrOpenQuote(_ text: String) -> Bool {
    guard let last = text.unicodeScalars.last else { return false }
    if last.properties.isWhitespace { return true }
    return last == "\"" || last == "'" || last == "("
}

private struct KanaSegment {
    let text: String
    /// True for unannotated kana tokens where trailing particles (は/へ/を) can occur.
    let allowsParticles: Bool
}

private func capitalizeFirstAscii(_ value: String) -> String {
    var scalars = Array(value.unicodeScalars)
    for index in scalars.indices where isAsciiLetter(scalars[index]) {
        let upper = String(scalars[index]).uppercased()
        if let first = upper.unicodeScalars.first {
            scalars[index] = first
        }
        return String(String.UnicodeScalarView(scalars))
    }
    return value
}

private func convertSegments(_ segments: [KanaSegment], capitalize: Bool) -> String {
    var chars: [(raw: Unicode.Scalar, hira: Unicode.Scalar, allowsParticles: Bool)] = []
    for segment in segments {
        for raw in segment.text.unicodeScalars {
            chars.append((raw, toHiragana(raw), segment.allowsParticles))
        }
    }

    var result = ""
    var pendingSokuon = false

    func emitSyllable(_ syllable: String) {
        if pendingSokuon {
            pendingSokuon = false
            if syllable.hasPrefix("ch") {
                result += "t"
            } else if let first = syllable.first, isAsciiConsonant(first) {
                result.append(first)
            }
        }
        result += syllable
    }

    let nonWordEndCount = chars.reduce(0) { $0 + (isWordEnd($1.raw) ? 0 : 1) }

    var index = 0
    while index < chars.count {
        let entry = chars[index]
        let raw = entry.raw
        let hira = entry.hira
        let allowsParticles = entry.allowsParticles

        if raw == "ー" {
            pendingSokuon = false
            if let last = result.last, let macron = macronMap[last] {
                result.removeLast()
                result += macron
            }
            index += 1
            continue
        }

        if hira == "っ" {
            pendingSokuon = true
            index += 1
            continue
        }

        if hira == "ん" {
            pendingSokuon = false
            var nextRomaji = ""
            if index + 1 < chars.count {
                let next = chars[index + 1]
                let nextPair: String
                if index + 2 < chars.count {
                    nextPair = String(next.hira) + String(chars[index + 2].hira)
                } else {
                    nextPair = String(next.hira)
                }
                nextRomaji = digraphMap[nextPair] ?? singleMap[next.hira] ?? String(next.raw)
            }
            result += startsWithVowelOrY(nextRomaji) ? "n'" : "n"
            index += 1
            continue
        }

        if index + 1 < chars.count {
            let pair = String(hira) + String(chars[index + 1].hira)
            if let digraph = digraphMap[pair] {
                emitSyllable(digraph)
                index += 2
                continue
            }
        }

        let next = index + 1 < chars.count ? chars[index + 1] : nil

        if allowsParticles && hira == "を" {
            pendingSokuon = false
            if !result.isEmpty && !endsWithSpaceOrOpenQuote(result) { result += " " }
            result += "o"
            if let next, !isWordEnd(next.raw) { result += " " }
            index += 1
            continue
        }

        if allowsParticles && (hira == "は" || hira == "へ") && isWordEnd(next?.raw) {
            let prev = index > 0 ? chars[index - 1] : nil
            let precededByKanaOrWord = prev.map { isKana($0.raw) || isAsciiAlphanumeric($0.raw) } ?? false
            let standalone = nonWordEndCount == 1
            if precededByKanaOrWord || standalone {
                pendingSokuon = false
                if !result.isEmpty && !endsWithSpaceOrOpenQuote(result) { result += " " }
                result += hira == "は" ? "wa" : "e"
                index += 1
                continue
            }
        }

        if let single = singleMap[hira] {
            emitSyllable(single)
            index += 1
            continue
        }

        pendingSokuon = false
        if let punct = punctuationMap[raw] {
            result += punct
            index += 1
            continue
        }

        result.unicodeScalars.append(raw)
        index += 1
    }

    return capitalize ? capitalizeFirstAscii(result) : result
}

/// Converts hiragana/katakana text to modified Hepburn romaji.
public func kanaToRomaji(_ kana: String, capitalize: Bool = false) -> String {
    convertSegments([KanaSegment(text: kana, allowsParticles: true)], capitalize: capitalize)
}

/// Converts a UTF-16 slice `[start, end)` of a Japanese snapshot into modified Hepburn romaji using its
/// `reading` tokens. Returns `nil` if the slice cuts across a kanji reading token or contains unannotated kanji.
public func japaneseRomanizationRange(
    snapshot: Snapshot,
    start: Int,
    end: Int,
    capitalize: Bool = false
) -> String? {
    if end <= start { return "" }
    let units = Array(snapshot.text.utf16)
    let clampedStart = min(max(start, 0), units.count)
    let clampedEnd = min(max(end, clampedStart), units.count)
    var segments: [KanaSegment] = []

    if let reading = snapshot.reading {
        var offset = 0
        for token in reading {
            let tokenStart = offset
            let tokenEnd = offset + token.base.utf16.count
            offset = tokenEnd
            let from = max(clampedStart, tokenStart)
            let to = min(clampedEnd, tokenEnd)
            if to <= from { continue }
            if let annotation = token.annotation {
                // Never split an annotated kanji token's reading across a partial slice.
                if from != tokenStart || to != tokenEnd { return nil }
                segments.append(KanaSegment(text: annotation, allowsParticles: false))
            } else {
                let piece = String(decoding: units[from..<to], as: UTF16.self)
                if hanRegex.matches(piece) { return nil }
                segments.append(KanaSegment(text: piece, allowsParticles: true))
            }
        }
    } else {
        let slice = String(decoding: units[clampedStart..<clampedEnd], as: UTF16.self)
        if hanRegex.matches(slice) { return nil }
        segments.append(KanaSegment(text: slice, allowsParticles: true))
    }

    return convertSegments(segments, capitalize: capitalize)
}

/// Resolves romaji for a Japanese item, preferring stored `romanization` and falling back to its
/// `reading` tokens or kana text.
public func japaneseRomanization(
    text: String,
    reading: [ReadingToken]? = nil,
    romanization: String? = nil,
    capitalize: Bool = false
) -> String? {
    if let romanization { return romanization }
    let snapshot = Snapshot(text: text, reading: reading, romanization: nil, lang: .ja, translation: "")
    return japaneseRomanizationRange(snapshot: snapshot, start: 0, end: text.utf16.count, capitalize: capitalize)
}
