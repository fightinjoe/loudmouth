import Foundation
import Observation
import LoudmouthCore

/// Standing notice shown under the situation on every creation step (`CREATION_NOTICE`).
let creationNotice = "HatchPhrase can make mistakes."

/// The client-owned ability question (`ABILITY_QUESTION` in `web/app/src/js/ability.ts`).
let abilityQuestion = "What is your language ability?"
let checklistQuestion = "Which topics should be included?"
let situationPrompt = "What are you preparing for?"

/// Guided phrasebook creation (port of `web/app/src/components/creation-panel.ts`).
///
/// Linear flow:
/// `topic (language dropdown, suggestions) → generating (/context) → questions (ability first when unknown)
///  → choosingTopics (/topics) → checklist (speculative /phrasebook runs) → generating (building) → phrasebook`
@MainActor @Observable final class CreationModel {
    enum Step: Equatable {
        case topic, questions, choosingTopics, checklist, generating, error
    }

    enum ResumeStep: Equatable {
        case topic, topics, checklist
    }

    struct Question: Hashable {
        let label: String
        let options: [String]
    }

    struct TopicItem: Hashable {
        let label: String
        var checked: Bool
    }

    /// Confirmation shows the building state at least this long (`PHRASEBOOK_MIN_LOADING_MS`).
    private static let minimumLoading: Duration = .milliseconds(1000)

    /// Picker order: active languages alphabetically by display name (excludes legacy `es`).
    static let pickerLanguages: [Lang] = Lang.activePickerLanguages.sorted {
        $0.displayName.localizedCompare($1.displayName) == .orderedAscending
    }

    private(set) var step: Step
    private(set) var resumeStep: ResumeStep = .topic
    /// `nil` on first run (no remembered preference and no saved phrasebooks).
    private(set) var language: Lang?
    /// The language picker is expanded; only meaningful on the topic step.
    var isLanguagePickerOpen: Bool
    private(set) var topic: String
    private(set) var questions: [Question] = []
    private(set) var questionIndex = 0
    private(set) var otherQuestions: Set<Int> = []
    /// Raw text of each question's Other field; the answer itself is the trimmed text.
    private(set) var otherText: [Int: String] = [:]
    private(set) var checklist: [TopicItem] = []
    private(set) var answers: [String: String] = [:]
    private(set) var errorMessage: String?
    /// True while a server-requested `Retry-After` wait is active (disables "Try again").
    private(set) var isRetryHeld = false

    @ObservationIgnored private let library: LibraryModel
    @ObservationIgnored private let onCreated: (Deck) -> Void
    @ObservationIgnored private let onClose: () -> Void
    @ObservationIgnored private var rememberedAbility: Ability?
    @ObservationIgnored private var rememberedReadingDisplay: ReadingDisplay?
    @ObservationIgnored private var contextSeed: String?
    @ObservationIgnored private var draftTopics: [ChecklistItem] = []
    @ObservationIgnored private var topicsCacheKey: String?
    @ObservationIgnored private var contextRequest: ContextRequest?
    @ObservationIgnored private var topicsRequest: TopicsRequestTask?
    @ObservationIgnored private var titleRequest: TitleRequest?
    @ObservationIgnored private var frozenTitle: String?
    @ObservationIgnored private var phrasebookRequest: PhrasebookRequest?
    @ObservationIgnored private var commitTask: Task<Void, Never>?
    @ObservationIgnored private var retryHoldTask: Task<Void, Never>?
    @ObservationIgnored private var illustrationTask: IllustrationTask?
    @ObservationIgnored private var dismissed = false
    @ObservationIgnored private var completed = false
    @ObservationIgnored private var committingText = false

    init(entry: CreationEntry, library: LibraryModel, onCreated: @escaping (Deck) -> Void, onClose: @escaping () -> Void) {
        self.library = library
        self.onCreated = onCreated
        self.onClose = onClose
        topic = entry.seed ?? ""
        step = .topic
        let explicitLanguage = entry.language.flatMap { $0.isPickerLanguage ? $0 : nil }
        let needsLanguagePick = entry.language != nil && explicitLanguage == nil
        let initialLanguage: Lang?
        if needsLanguagePick {
            initialLanguage = nil
        } else if let lang = explicitLanguage ?? Preferences.creationLanguage {
            initialLanguage = lang
        } else {
            let newest = library.graph.decks().reduce(nil as Deck?) { latest, deck in
                guard let latest else { return deck }
                return deck.createdAt > latest.createdAt ? deck : latest
            }
            initialLanguage = newest.flatMap { $0.lang.isPickerLanguage ? $0.lang : nil }
        }
        language = initialLanguage
        // First run or legacy non-picker language: open picker unselected.
        isLanguagePickerOpen = initialLanguage == nil
        rememberedAbility = initialLanguage.flatMap { Preferences.ability(for: $0) }
        rememberedReadingDisplay = initialLanguage.flatMap { Preferences.readingDisplay(for: $0) }
    }

    // MARK: Derived state

    var currentQuestion: Question? {
        questions.indices.contains(questionIndex) ? questions[questionIndex] : nil
    }

    var currentAnswer: String? {
        currentQuestion.flatMap { answers[$0.label] }
    }

    var isCurrentQuestionOther: Bool {
        otherQuestions.contains(questionIndex)
    }

    var canAdvanceQuestion: Bool {
        currentQuestion.map(canAnswer) ?? false
    }

    // MARK: Situation

    func selectLanguage(_ selected: Lang) {
        guard !dismissed, selected.isPickerLanguage else { return }
        if selected != language {
            resetContext()
            abortTitleRequest()
            frozenTitle = nil
            language = selected
            rememberedAbility = Preferences.ability(for: selected)
            rememberedReadingDisplay = Preferences.readingDisplay(for: selected)
        }
        Preferences.creationLanguage = selected
        isLanguagePickerOpen = false
    }

    /// Field edits; leaving the previous seed invalidates speculative generation.
    func updateTopic(_ nextTopic: String) {
        if let contextSeed, nextTopic.trimmingCharacters(in: .whitespacesAndNewlines) != contextSeed {
            invalidateTopicsAndPhrasebook()
        }
        topic = nextTopic
    }

    func clearTopic() {
        if contextSeed != nil { invalidateTopicsAndPhrasebook() }
        topic = ""
    }

    func chooseSuggestion(_ seed: String) {
        topic = seed
        submitTopic(seed)
    }

    func submitTopic(_ rawTopic: String) {
        let topic = rawTopic.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !topic.isEmpty, !dismissed else { return }
        self.topic = topic

        guard let language else {
            // First run before a language is picked: keep the typed/suggested situation and open picker.
            isLanguagePickerOpen = true
            return
        }

        Preferences.creationLanguage = language
        isLanguagePickerOpen = false
        ensureTitleRequest(seed: topic)
        resumeStep = .topic
        clearError()
        if topic == contextSeed {
            questionIndex = 0
            showQuestionsOrChooseTopics()
            return
        }

        resetContext()
        step = .generating

        let request = ContextRequest()
        contextRequest = request
        let ability = rememberedAbility
        request.task = Task {
            do {
                let context = try await PhrasebookAPI.context(seed: topic, language: language, ability: ability)
                guard !self.dismissed, self.contextRequest === request else { return }
                self.illustrationTask = IllustrationTask(artwork: context.artwork, library: self.library)
                // Ability and script-reading questions are client-owned; model-provided options are never used.
                var questions = context.questions
                    .filter { $0.label != abilityQuestion && !isScriptReadingQuestion($0.label) }
                    .map { Question(label: $0.label, options: $0.options) }
                if let scriptQuestion = scriptReadingQuestion(for: language), self.rememberedReadingDisplay == nil {
                    questions.insert(Question(label: scriptQuestion, options: scriptReadingOptions), at: 0)
                }
                if self.rememberedAbility == nil {
                    questions.insert(Question(label: abilityQuestion, options: Ability.allCases.map(\.label)), at: 0)
                }
                self.questions = questions
                self.draftTopics = context.checklist
                self.checklist = Self.normalizeChecklist(context.checklist)
                self.topicsCacheKey = nil
                self.contextSeed = topic
                self.contextRequest = nil
                self.showQuestionsOrChooseTopics()
            } catch {
                guard !self.dismissed, self.contextRequest === request else { return }
                self.contextRequest = nil
                self.contextSeed = nil
                self.showError(error, resume: .topic)
            }
        }
    }

    // MARK: Questions

    func selectOption(_ option: String) {
        otherQuestions.remove(questionIndex)
        setAnswer(option)
    }

    /// Selecting the Other row, focusing its field, or typing in it selects Other with the trimmed text.
    func selectOther() {
        otherQuestions.insert(questionIndex)
        setAnswer((otherText[questionIndex] ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
    }

    func updateOtherText(_ text: String) {
        otherText[questionIndex] = text
        selectOther()
    }

    func nextQuestion() {
        guard let question = currentQuestion, canAnswer(question) else { return }
        if questionIndex < questions.count - 1 {
            moveToQuestion(questionIndex + 1)
        } else {
            chooseTopics()
        }
    }

    // MARK: /topics step

    private func chooseTopics() {
        guard !dismissed, let language else { return }
        let nonAbilityAnswers = answers.filter { $0.key != abilityQuestion && !isScriptReadingQuestion($0.key) }
        guard let ability = resolvedAbility else {
            showError(MissingAbilityError(), resume: .topics)
            return
        }
        let topicsPayload = TopicsRequest(
            seed: topic,
            language: language,
            ability: ability,
            answers: nonAbilityAnswers,
            draftTopics: draftTopics
        )
        let key = Self.topicsKey(for: topicsPayload)
        if key == topicsCacheKey, !checklist.isEmpty {
            step = .checklist
            startSpeculativeGeneration()
            return
        }

        abortTopicsRequest()
        invalidatePhrasebook()
        resumeStep = .topics
        clearError()
        step = .choosingTopics

        let request = TopicsRequestTask()
        topicsRequest = request
        request.task = Task {
            do {
                let response = try await PhrasebookAPI.topics(topicsPayload)
                guard !self.dismissed, self.topicsRequest === request else { return }
                self.topicsRequest = nil
                self.checklist = Self.normalizeChecklist(response.checklist)
                self.topicsCacheKey = key
                self.step = .checklist
                self.startSpeculativeGeneration()
            } catch {
                guard !self.dismissed, self.topicsRequest === request else { return }
                self.topicsRequest = nil
                self.showError(error, resume: .topics)
            }
        }
    }

    // MARK: Checklist

    var checkedCount: Int {
        checklist.filter(\.checked).count
    }

    /// Keeps at least one and at most `phrasebookMaxTopics` (6) topics selected; never sends a request.
    func toggleChecklistItem(at index: Int) {
        guard checklist.indices.contains(index) else { return }
        let item = checklist[index]
        if (item.checked && checkedCount == 1) || (!item.checked && checkedCount == phrasebookMaxTopics) { return }
        checklist[index].checked.toggle()
    }

    /// **Create**: reuses pending or ready generation and commits after the minimum loading time.
    func create() {
        guard !dismissed, commitTask == nil else { return }
        let request: PhrasebookRequest
        do {
            request = try ensurePhrasebookRequest()
        } catch {
            showError(error, resume: .checklist)
            return
        }
        if case let .failed(error) = request.outcome {
            showError(error, resume: .checklist)
            return
        }

        let selectedIndexes = checklist.indices.filter { checklist[$0].checked }
        if frozenTitle == nil { frozenTitle = titleRequest?.title ?? topic }
        let title = frozenTitle ?? topic
        let readingDisplay = resolvedReadingDisplay(for: request.language)
        abortTitleRequest()

        resumeStep = .checklist
        clearError()
        step = .generating

        commitTask = Task {
            await self.commitGeneratedPhrasebook(
                request,
                selectedIndexes: selectedIndexes,
                title: title,
                readingDisplay: readingDisplay
            )
            self.commitTask = nil
            if self.dismissed && !self.completed { self.illustrationTask?.cancel() }
        }
    }

    // MARK: Navigation

    /// Back walks checklist → choosingTopics → individual questions in reverse → situation;
    /// Back while `/context` is pending returns to the situation; otherwise Back closes creation.
    func goBack() {
        switch step {
        case .checklist:
            moveToQuestion(max(0, questions.count - 1))
            step = questions.isEmpty ? .topic : .questions
        case .choosingTopics:
            abortTopicsRequest()
            moveToQuestion(max(0, questions.count - 1))
            step = questions.isEmpty ? .topic : .questions
        case .questions:
            if questionIndex > 0 {
                moveToQuestion(questionIndex - 1)
            } else {
                step = .topic
            }
        case .generating where resumeStep == .topic:
            abortContextRequest()
            step = .topic
        case .error where resumeStep == .topics:
            clearError()
            moveToQuestion(max(0, questions.count - 1))
            step = questions.isEmpty ? .topic : .questions
        default:
            onClose()
        }
    }

    func retry() {
        guard !isRetryHeld else { return }
        clearError()
        switch resumeStep {
        case .topic:
            step = .topic
        case .topics:
            chooseTopics()
        case .checklist:
            if questions.isEmpty && checklist.isEmpty {
                step = .topic
            } else {
                step = .checklist
                invalidatePhrasebook()
                startSpeculativeGeneration()
            }
        }
    }

    func cancel() {
        onClose()
    }

    /// The pane went away: abort outstanding requests and discard uncommitted results.
    func dismiss() {
        if dismissed || completed { return }
        dismissed = true
        abortContextRequest()
        abortTopicsRequest()
        abortTitleRequest()
        invalidatePhrasebook()
        retryHoldTask?.cancel()
        retryHoldTask = nil
        commitTask?.cancel()
        if !committingText { illustrationTask?.cancel() }
    }

    // MARK: Requests

    private final class ContextRequest {
        var task: Task<Void, Never>?
    }

    private final class TopicsRequestTask {
        var task: Task<Void, Never>?
    }

    private final class TitleRequest {
        let seed: String
        var title: String?
        var task: Task<Void, Never>?

        init(seed: String) {
            self.seed = seed
        }
    }

    private enum PhrasebookOutcome {
        case pending
        case ready(PhrasebookResponse)
        case failed(Error)
    }

    private final class PhrasebookRequest {
        let language: Lang
        let generation: Generation
        var outcome: PhrasebookOutcome = .pending
        var task: Task<Void, Never>?

        init(language: Lang, generation: Generation) {
            self.language = language
            self.generation = generation
        }
    }

    private struct MissingAbilityError: LocalizedError {
        var errorDescription: String? { "Choose your language ability before continuing." }
    }

    private var resolvedAbility: Ability? {
        rememberedAbility ?? Ability.allCases.first(where: { $0.label == answers[abilityQuestion] })
    }

    private func resolvedReadingDisplay(for language: Lang) -> ReadingDisplay {
        if let rememberedReadingDisplay { return rememberedReadingDisplay }
        if let scriptQuestion = scriptReadingQuestion(for: language), answers[scriptQuestion] == "No" {
            return .romanization
        }
        return .reading
    }

    private func ensureTitleRequest(seed: String) {
        if titleRequest?.seed == seed { return }
        abortTitleRequest()
        frozenTitle = nil
        let request = TitleRequest(seed: seed)
        titleRequest = request
        request.task = Task {
            guard let title = try? await PhrasebookAPI.title(seed: seed) else { return }
            guard !self.dismissed, !self.completed, self.titleRequest === request, self.frozenTitle == nil else { return }
            let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { request.title = trimmed }
        }
    }

    private func abortContextRequest() {
        let request = contextRequest
        contextRequest = nil
        request?.task?.cancel()
    }

    private func abortTopicsRequest() {
        let request = topicsRequest
        topicsRequest = nil
        request?.task?.cancel()
    }

    private func abortTitleRequest() {
        let request = titleRequest
        titleRequest = nil
        request?.task?.cancel()
    }

    private func invalidatePhrasebook() {
        let request = phrasebookRequest
        phrasebookRequest = nil
        request?.task?.cancel()
    }

    private func invalidateTopicsAndPhrasebook() {
        abortTopicsRequest()
        topicsCacheKey = nil
        invalidatePhrasebook()
    }

    private func resetContext() {
        abortContextRequest()
        invalidateTopicsAndPhrasebook()
        illustrationTask?.cancel()
        illustrationTask = nil
        contextSeed = nil
        draftTopics = []
        questions = []
        questionIndex = 0
        otherQuestions = []
        otherText = [:]
        checklist = []
        answers = [:]
    }

    /// Starts `/phrasebook` with every revised topic; the request is reused until invalidated.
    private func ensurePhrasebookRequest() throws -> PhrasebookRequest {
        if let phrasebookRequest { return phrasebookRequest }
        guard let language else { throw APIClientError(message: "Choose a language before continuing.") }

        let answers = self.answers.filter { $0.key != abilityQuestion && !isScriptReadingQuestion($0.key) }
        guard let ability = resolvedAbility else { throw MissingAbilityError() }

        let generation = Generation(seed: topic, ability: ability, answers: answers)
        let checklist = self.checklist.map(\.label)
        let request = PhrasebookRequest(language: language, generation: generation)
        phrasebookRequest = request
        request.task = Task {
            let outcome: PhrasebookOutcome
            do {
                outcome = .ready(try await PhrasebookAPI.phrasebook(
                    seed: generation.seed, language: request.language, ability: generation.ability,
                    answers: generation.answers, checklist: checklist
                ))
            } catch {
                outcome = .failed(error)
            }
            if !self.dismissed, self.phrasebookRequest === request { request.outcome = outcome }
        }
        return request
    }

    private func startSpeculativeGeneration() {
        do {
            _ = try ensurePhrasebookRequest()
        } catch {
            showError(error, resume: .checklist)
        }
    }

    private func commitGeneratedPhrasebook(
        _ request: PhrasebookRequest,
        selectedIndexes: [Int],
        title: String,
        readingDisplay: ReadingDisplay
    ) async {
        let deadline = ContinuousClock.now + Self.minimumLoading
        await request.task?.value
        try? await Task.sleep(until: deadline, clock: .continuous)
        guard !dismissed, phrasebookRequest === request else { return }
        let result: PhrasebookResponse
        switch request.outcome {
        case let .ready(response):
            result = response
        case let .failed(error):
            showError(error, resume: .checklist)
            return
        case .pending:
            showError(nil, resume: .checklist)
            return
        }
        if Task.isCancelled { return }

        let deck: Deck
        committingText = true
        do {
            deck = try await library.commitPhrasebook(CommitPhrasebookInput(
                name: title,
                lang: request.language,
                readingDisplay: readingDisplay,
                generation: request.generation,
                illustration: illustrationTask?.snapshot(),
                groups: result.groups,
                selectedIndexes: selectedIndexes
            ))
        } catch {
            committingText = false
            if !dismissed { showError(error, resume: .checklist) }
            return
        }
        committingText = false
        try? await illustrationTask?.bind(deckId: deck.id)

        Preferences.setAbility(request.generation.ability, for: request.language)
        if scriptReadingQuestion(for: request.language) != nil {
            Preferences.setReadingDisplay(readingDisplay, for: request.language)
        }
        completed = true
        if dismissed { return }
        onCreated(deck)
    }

    private func showError(_ error: Error?, resume: ResumeStep) {
        resumeStep = resume
        errorMessage = Self.message(for: error)
        step = .error
        applyRetryHold(for: error)
    }

    private func clearError() {
        errorMessage = nil
        retryHoldTask?.cancel()
        retryHoldTask = nil
        isRetryHeld = false
    }

    private func applyRetryHold(for error: Error?) {
        retryHoldTask?.cancel()
        retryHoldTask = nil
        guard let apiError = error as? APIClientError, let seconds = apiError.retryAfterSeconds, seconds > 0 else {
            isRetryHeld = false
            return
        }
        isRetryHeld = true
        retryHoldTask = Task {
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, !self.dismissed else { return }
            self.isRetryHeld = false
        }
    }

    private func showQuestionsOrChooseTopics() {
        if questions.isEmpty {
            chooseTopics()
        } else {
            step = .questions
        }
    }

    private func setAnswer(_ value: String) {
        guard let question = currentQuestion else { return }
        if answers[question.label] != value {
            answers[question.label] = value
            if !isScriptReadingQuestion(question.label) {
                invalidateTopicsAndPhrasebook()
            }
        }
    }

    private func canAnswer(_ question: Question) -> Bool {
        !(answers[question.label]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
    }

    private func moveToQuestion(_ index: Int) {
        if !otherQuestions.contains(questionIndex) { otherText[questionIndex] = nil }
        questionIndex = index
    }

    private static func topicsKey(for request: TopicsRequest) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return (try? String(decoding: encoder.encode(request), as: UTF8.self)) ?? ""
    }

    private static func normalizeChecklist(_ checklist: [ChecklistItem]) -> [TopicItem] {
        checklist.enumerated().map { index, item in
            TopicItem(label: item.label, checked: index == 0)
        }
    }

    private static func message(for error: Error?) -> String {
        if let description = (error as? LocalizedError)?.errorDescription, !description.isEmpty {
            return description
        }
        if let error = error as? LibraryError { return error.description }
        return "Something went wrong. Please try again."
    }
}
