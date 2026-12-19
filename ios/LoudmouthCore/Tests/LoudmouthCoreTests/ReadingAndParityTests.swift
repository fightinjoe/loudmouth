import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct ReadingAndParityTests {
    // MARK: Japanese Hepburn romanization

    @Test func japaneseKanaToRomaji() {
        #expect(kanaToRomaji("それを") == "sore o")
        #expect(kanaToRomaji("それを", capitalize: true) == "Sore o")
        #expect(kanaToRomaji("おねがいします。") == "onegaishimasu.")
        #expect(kanaToRomaji("ビーガン") == "bīgan")
        #expect(kanaToRomaji("コーヒー") == "kōhī")
        #expect(kanaToRomaji("パーティー") == "pātī")
        #expect(kanaToRomaji("きっぷ") == "kippu")
        #expect(kanaToRomaji("まっちゃ") == "matcha")
        #expect(kanaToRomaji("きんえん") == "kin'en")
        #expect(kanaToRomaji("しんよう") == "shin'you")
        #expect(kanaToRomaji("はい") == "hai")
        #expect(kanaToRomaji("これは") == "kore wa")
        #expect(kanaToRomaji("えきへ") == "eki e")
        #expect(kanaToRomaji("は") == "wa")
        #expect(kanaToRomaji("へ") == "e")
        // Kanji reading for 母 (はは) stays haha rather than turning final は into wa.
        #expect(japaneseRomanization(text: "母", reading: [ReadingToken("母", "はは")]) == "haha")
    }

    @Test func japaneseRomanizationRangeRespectsKanjiBoundaries() {
        let snapshot = Snapshot(
            text: "肉も魚も食べません。",
            reading: [
                ReadingToken("肉", "にく"),
                ReadingToken("も", nil),
                ReadingToken("魚", "さかな"),
                ReadingToken("も", nil),
                ReadingToken("食", "た"),
                ReadingToken("べません。", nil),
            ],
            romanization: nil,
            lang: .ja,
            translation: "I do not eat meat or fish."
        )
        #expect(japaneseRomanizationRange(snapshot: snapshot, start: 0, end: 2, capitalize: true) == "Nikumo")
        #expect(japaneseRomanizationRange(snapshot: snapshot, start: 2, end: 4) == "sakanamo")
        #expect(japaneseRomanizationRange(snapshot: snapshot, start: 4, end: 9) == "tabemasen")
        #expect(japaneseRomanizationRange(snapshot: snapshot, start: 9, end: 10) == ".")

        // Cutting across a multi-kanji annotated token returns nil.
        let multiKanji = Snapshot(
            text: "東京です",
            reading: [ReadingToken("東京", "とうきょう"), ReadingToken("です", nil)],
            romanization: nil,
            lang: .ja,
            translation: "It is Tokyo."
        )
        #expect(japaneseRomanizationRange(snapshot: multiKanji, start: 0, end: 2) == "toukyou")
        #expect(japaneseRomanizationRange(snapshot: multiKanji, start: 0, end: 1) == nil)
    }

    // MARK: Ukrainian CMU 2010 transliteration

    @Test func ukrainianRomanizationRules() {
        #expect(ukrainianRomanization("Київ") == "Kyiv")
        #expect(ukrainianRomanization("Україна") == "Ukraina")
        #expect(ukrainianRomanization("Згорани") == "Zghorany")
        #expect(ukrainianRomanization("ЗГОРАНИ") == "ZGHORANY")
        #expect(ukrainianRomanization("Ялта") == "Yalta")
        #expect(ukrainianRomanization("моя") == "moia")
        #expect(ukrainianRomanization("Єнакієве") == "Yenakiieve")
        #expect(ukrainianRomanization("Їжакевич") == "Yizhakevych")
        #expect(ukrainianRomanization("Йосипівка") == "Yosypivka")
        #expect(ukrainianRomanization("Юрій") == "Yurii")
        #expect(ukrainianRomanization("Щербук") == "Shcherbuk")
        #expect(ukrainianRomanization("м'ясо") == "miaso")
        #expect(ukrainianRomanization("ЛЬВІВ") == "LVIV")
        #expect(ukrainianRomanization("Hello 123") == nil)
    }

    @Test func ukrainianRomanizationRangePreservesWordContext() {
        let text = "Моя Україна"
        // Slice "я" inside "Моя" is medial -> "ia", not initial "ya"
        #expect(ukrainianRomanizationRange(text, start: 2, end: 3) == "ia")
        #expect(ukrainianRomanizationRange(text, start: 4, end: 11) == "Ukraina")
    }

    // MARK: Script reading, suggestions, languages, readingDisplay commit, headerMotion

    @Test func scriptReadingQuestionsAndSuggestions() {
        #expect(scriptReadingQuestion(for: .ja) == "Can you read Hiragana and Katakana?")
        #expect(scriptReadingQuestion(for: .uk) == "Can you read Cyrillic?")
        #expect(scriptReadingQuestion(for: .fr) == nil)
        #expect(scriptReadingQuestion(for: .esES) == nil)
        #expect(scriptReadingQuestion(for: .es419) == nil)
        #expect(isScriptReadingQuestion("Can you read Cyrillic?"))
        #expect(!isScriptReadingQuestion("What is your language ability?"))

        for lang in Lang.allCases {
            #expect(suggestionsForLanguage(lang).count == 8)
        }
        #expect(suggestionsForLanguage(.fr).first == "Vegan dining in Paris")
        #expect(suggestionsForLanguage(.esES).first == "Vegan dining in Madrid")
        #expect(suggestionsForLanguage(.es419).first == "Vegan dining in Mexico City")
        #expect(!Lang.es.isPickerLanguage)
        #expect(Lang.fr.isPickerLanguage)
        #expect(Lang.esES.isPickerLanguage)
        #expect(Lang.es419.isPickerLanguage)
    }

    @Test func commitPhrasebookPersistsReadingDisplay() throws {
        var library = TestLibrary()
        let group = topic("g1", "Arrival", "Hola", "Hello")
        let deck = try library.commit(CommitPhrasebookInput(
            name: "Madrid",
            lang: .es,
            readingDisplay: .romanization,
            groups: [group],
            selectedIndexes: [0]
        ))
        #expect(deck.readingDisplay == .romanization)
    }

    @Test func headerMotionHysteresisAndCrossfade() {
        let snapY = 348.0
        let rest = headerMotion(y: 0, snapY: snapY, wasCollapsed: false, reducedMotion: false)
        #expect(!rest.collapsed)
        #expect(rest.artOffset == 0)
        #expect(rest.bubbleOpacity == 1)
        #expect(rest.minibarOpacity == 0)

        let collapsed = headerMotion(y: 160, snapY: snapY, wasCollapsed: false, reducedMotion: false)
        #expect(collapsed.collapsed)
        #expect(collapsed.artOffset == 80)

        // Hysteresis keeps collapsed at 120 (> 110) and expands at 100 (< 110).
        #expect(headerMotion(y: 120, snapY: snapY, wasCollapsed: true, reducedMotion: false).collapsed)
        #expect(!headerMotion(y: 100, snapY: snapY, wasCollapsed: true, reducedMotion: false).collapsed)

        let pinned = headerMotion(y: snapY, snapY: snapY, wasCollapsed: true, reducedMotion: false)
        #expect(pinned.bubbleOpacity == 0)
        #expect(pinned.minibarOpacity == 1)

        // Reduce motion disables artwork parallax.
        let reduced = headerMotion(y: 200, snapY: snapY, wasCollapsed: true, reducedMotion: true)
        #expect(reduced.artOffset == 0)
    }
}
