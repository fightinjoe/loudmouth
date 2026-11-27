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

    func stop() {
        synthesizer.stopSpeaking(at: .immediate)
    }

    /// `AVSpeechSynthesisVoice` selects voices by language-region code.
    private static func voiceLanguage(_ lang: Lang) -> String {
        switch lang {
        case .zh: "zh-CN"
        case .ja: "ja-JP"
        case .uk: "uk-UA"
        case .es: "es-ES"
        case .cs: "cs-CZ"
        }
    }
}

/// The text to speak for a validated card: Japanese speaks its reading annotations (base text where a
/// token has none); every other card speaks its text.
func ttsText(_ card: Card) -> String {
    if card.lang == .ja, let reading = card.reading {
        return reading.map { token in
            if let annotation = token.annotation, !annotation.isEmpty { return annotation }
            return token.base
        }.joined()
    }
    return card.text
}
