import Foundation
import LoudmouthCore

/// Persisted reading state for the active phrasebook (mirrors `ReadingSessionState` in `web/app/src/js/preferences.ts`).
struct ReadingSessionState: Codable, Equatable, Sendable {
    var deckId: String
    var tab: TabKey
    var headerCollapsed: Bool?
    var groupStates: [String: String]?

    init(deckId: String, tab: TabKey, headerCollapsed: Bool? = nil, groupStates: [String: String]? = nil) {
        self.deckId = deckId
        self.tab = tab
        self.headerCollapsed = headerCollapsed
        self.groupStates = groupStates
    }

    private enum CodingKeys: String, CodingKey {
        case deckId, tab, headerCollapsed, groupStates
    }

    /// Migrates legacy persisted `"starred"` tab values to `.phrases`.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        deckId = try container.decode(String.self, forKey: .deckId)
        let rawTab = try container.decode(String.self, forKey: .tab)
        if rawTab == "starred" {
            tab = .phrases
        } else if let decoded = TabKey(rawValue: rawTab) {
            tab = decoded
        } else {
            throw DecodingError.dataCorruptedError(forKey: .tab, in: container, debugDescription: "Unknown tab \(rawTab)")
        }
        headerCollapsed = try container.decodeIfPresent(Bool.self, forKey: .headerCollapsed)
        groupStates = try container.decodeIfPresent([String: String].self, forKey: .groupStates)
    }
}

/// Persisted UI session state across launches (mirrors `AppSessionState` in `web/app/src/js/preferences.ts`).
struct AppSessionState: Codable, Equatable, Sendable {
    var shell: String?
    var navTab: String?
    var reading: ReadingSessionState?
}

/// Durable UI preferences (port of `web/app/src/js/preferences.ts`); keys match the web localStorage keys.
enum Preferences {
    private static let prefix = "loudmouth-topic-v4."
    private static let lastDeckKey = "\(prefix)lastDeckId"
    private static let creationLanguageKey = "\(prefix)creationLanguage"
    private static let languageAbilityPrefix = "\(prefix)languageAbility."
    private static let languageReadingDisplayPrefix = "\(prefix)languageReadingDisplay."
    private static let sessionStateKey = "\(prefix)sessionState"

    private static var defaults: UserDefaults { .standard }

    /// The phrasebook reopened at launch.
    static var lastDeckId: String? {
        get { defaults.string(forKey: lastDeckKey) }
        set {
            if let newValue, !newValue.isEmpty {
                defaults.set(newValue, forKey: lastDeckKey)
            } else {
                defaults.removeObject(forKey: lastDeckKey)
            }
        }
    }

    static var creationLanguage: Lang? {
        get {
            guard let lang = defaults.string(forKey: creationLanguageKey).flatMap(Lang.init(rawValue:)),
                  lang.isPickerLanguage else { return nil }
            return lang
        }
        set {
            if let newValue, newValue.isPickerLanguage {
                defaults.set(newValue.rawValue, forKey: creationLanguageKey)
            } else {
                defaults.removeObject(forKey: creationLanguageKey)
            }
        }
    }

    static func ability(for lang: Lang) -> Ability? {
        defaults.string(forKey: languageAbilityPrefix + lang.rawValue).flatMap(Ability.init(rawValue:))
    }

    static func setAbility(_ ability: Ability, for lang: Lang) {
        defaults.set(ability.rawValue, forKey: languageAbilityPrefix + lang.rawValue)
    }

    static func readingDisplay(for lang: Lang) -> ReadingDisplay? {
        defaults.string(forKey: languageReadingDisplayPrefix + lang.rawValue).flatMap(ReadingDisplay.init(rawValue:))
    }

    static func setReadingDisplay(_ display: ReadingDisplay, for lang: Lang) {
        defaults.set(display.rawValue, forKey: languageReadingDisplayPrefix + lang.rawValue)
    }

    static var sessionState: AppSessionState? {
        get {
            guard let data = defaults.data(forKey: sessionStateKey) else { return nil }
            return try? JSONDecoder().decode(AppSessionState.self, from: data)
        }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) {
                defaults.set(data, forKey: sessionStateKey)
            } else {
                defaults.removeObject(forKey: sessionStateKey)
            }
        }
    }

    static func updateSessionState(_ mutate: (inout AppSessionState) -> Void) {
        var current = sessionState ?? AppSessionState()
        mutate(&current)
        sessionState = current
    }
}
