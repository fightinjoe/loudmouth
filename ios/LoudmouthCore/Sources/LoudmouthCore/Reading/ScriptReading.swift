import Foundation

// Client-owned script-reading questions for guided creation (port of `web/app/src/js/script-reading.ts`).

public let scriptReadingOptions: [String] = ["Yes", "No"]

private let scriptReadingQuestions: [Lang: String] = [
    .ja: "Can you read Hiragana and Katakana?",
    .uk: "Can you read Cyrillic?",
]

private let scriptReadingLabels: Set<String> = Set(scriptReadingQuestions.values)

public func scriptReadingQuestion(for lang: Lang) -> String? {
    scriptReadingQuestions[lang]
}

public func isScriptReadingQuestion(_ label: String) -> Bool {
    scriptReadingLabels.contains(label)
}
