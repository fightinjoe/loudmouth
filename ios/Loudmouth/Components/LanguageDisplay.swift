import LoudmouthCore

/// Names and flags from `web/app/src/js/lang.ts` (content languages only).
extension Lang {
    var displayName: String {
        switch self {
        case .zh: "Chinese"
        case .ja: "Japanese"
        case .es: "Spanish"
        case .cs: "Czech"
        case .uk: "Ukrainian"
        }
    }

    var flag: String {
        switch self {
        case .zh: "🇨🇳"
        case .ja: "🇯🇵"
        case .es: "🇪🇸"
        case .cs: "🇨🇿"
        case .uk: "🇺🇦"
        }
    }
}

/// Labels from `web/app/src/js/ability.ts`.
extension Ability {
    var label: String {
        switch self {
        case .none: "None"
        case .basics: "Basic"
        case .conversational: "Conversational"
        }
    }
}
