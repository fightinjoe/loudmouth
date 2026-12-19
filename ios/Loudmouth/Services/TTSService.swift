import AVFoundation
import LoudmouthCore

/// Speech for card text (port of `web/app/src/js/tts.ts`).
@MainActor final class TTSService {
    static let shared = TTSService()
    private let synthesizer = AVSpeechSynthesizer()

    private init() {}

    /// Speaks `text`, replacing any utterance in progress.
    func speak(_ text: String, lang: Lang) {
        stop()
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = AVSpeechSynthesisVoice(language: Self.voiceLanguage(lang))
        synthesizer.speak(utterance)
    }

    /// Speaks each phrase in order, replacing any utterance in progress.
    func speakAll(_ texts: [String], lang: Lang) {
        stop()
        let voice = AVSpeechSynthesisVoice(language: Self.voiceLanguage(lang))
        for text in texts where !text.isEmpty {
            let utterance = AVSpeechUtterance(string: text)
            utterance.voice = voice
            synthesizer.speak(utterance)
        }
    }

    func stop() {
        synthesizer.stopSpeaking(at: .immediate)
    }

    /// `AVSpeechSynthesisVoice` selects voices by language-region code.
    private static func voiceLanguage(_ lang: Lang) -> String {
        switch lang {
        case .zh: "zh-CN"
        case .ja: "ja-JP"
        case .uk: "uk-UA"
        case .es, .esES: "es-ES"
        case .es419: "es-MX"
        case .cs: "cs-CZ"
        case .fr: "fr-FR"
        }
    }
}

/// The text to speak for any target form: Japanese speaks its reading annotations (base text where a token
/// has none); every other language speaks its text.
func ttsText(lang: Lang, text: String, reading: [ReadingToken]?) -> String {
    if lang == .ja, let reading {
        return reading.map { token in
            if let annotation = token.annotation, !annotation.isEmpty { return annotation }
            return token.base
        }.joined()
    }
    return text
}

func ttsText(_ card: Card) -> String {
    ttsText(lang: card.lang, text: card.text, reading: card.reading)
}

func ttsText(_ example: BreakdownExample, lang: Lang) -> String {
    ttsText(lang: lang, text: example.text, reading: example.reading)
}
