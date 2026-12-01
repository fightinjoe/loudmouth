import Foundation
import Observation
import LoudmouthCore

/// Example situations offered under the situation field (`CREATION_SUGGESTIONS` in
/// `web/app/src/components/creation-panel.ts`). Choosing one submits it immediately.
let creationSuggestions = [
    "Vegan dining in Tokyo",
    "Salsa dancing in Austin",
    "Help with medical issue",
    "Arguing with fascist uncle",
    "Surf vacation in Costa Rica",
]

/// The client-owned ability question (`ABILITY_QUESTION` in `web/app/src/js/ability.ts`).
let abilityQuestion = "What is your language ability?"
let checklistQuestion = "Which topics should be included?"
let situationPrompt = "What are you preparing for?"

/// Guided phrasebook creation (port of `web/app/src/components/creation-panel.ts`). Generation is
/// speculative, but the selected generated groups become durable only through one atomic
/// `commitPhrasebook` after the learner confirms the checklist. Swift `Task` cancellation replaces the
/// web `AbortController`s; request-identity checks ignore stale results.
@MainActor @Observable final class CreationModel {
    enum Step: Equatable {
        case topic, questions, checklist, generating, error
    }

    enum ResumeStep: Equatable {
        case topic, checklist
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
    /// First-run language when neither a preference nor a saved phrasebook exists.
    private static let defaultLanguage: Lang = .ja

    /// Picker order: content languages alphabetically by display name.
    static let pickerLanguages: [Lang] = Lang.allCases.sorted {
        $0.displayName.localizedCompare($1.displayName) == .orderedAscending
    }

    private(set) var step: Step
    private(set) var resumeStep: ResumeStep = .topic
    private(set) var language: Lang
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

    @ObservationIgnored private let library: LibraryModel
    @ObservationIgnored private let onCreated: (Deck) -> Void
    @ObservationIgnored private let onClose: () -> Void
    @ObservationIgnored private var rememberedAbility: Ability?
    @ObservationIgnored private var contextSeed: String?
    @ObservationIgnored private var contextRequest: ContextRequest?
    @ObservationIgnored private var titleRequest: TitleRequest?
    @ObservationIgnored private var frozenTitle: String?
    @ObservationIgnored private var phrasebookRequest: PhrasebookRequest?
    @ObservationIgnored private var commitTask: Task<Void, Never>?
    @ObservationIgnored private var illustrationTask: IllustrationTask?
    @ObservationIgnored private var dismissed = false
    @ObservationIgnored private var completed = false
    @ObservationIgnored private var committingText = false

    /// - Parameters:
    ///   - onCreated: called once after a successful commit, unless creation was dismissed meanwhile.
    ///   - onClose: closes the creation pane (Back on the situation, Back while building, Cancel).
    init(entry: CreationEntry, library: LibraryModel, onCreated: @escaping (Deck) -> Void, onClose: @escaping () -> Void) {
        self.library = library
        self.onCreated = onCreated
        self.onClose = onClose
        topic = entry.seed ?? ""
        step = .topic
        if let lang = entry.language ?? Preferences.creationLanguage {
            language = lang
            isLanguagePickerOpen = false
        } else {
            let newest = library.graph.decks().reduce(nil as Deck?) { latest, deck in
                guard let latest else { return deck }
                return deck.createdAt > latest.createdAt ? deck : latest
            }
            language = newest?.lang ?? Self.defaultLanguage
            // First run: no remembered language and no library to infer one from.
            isLanguagePickerOpen = newest == nil
        }
        rememberedAbility = Preferences.ability(for: language)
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
        guard !dismissed else { return }
        if selected != language {
            resetContext()
            abortTitleRequest()
            frozenTitle = nil
            language = selected
            rememberedAbility = Preferences.ability(for: selected)
        }
        Preferences.creationLanguage = selected
        isLanguagePickerOpen = false
    }

    /// Field edits; leaving the previous seed invalidates speculative generation.
    func updateTopic(_ nextTopic: String) {
        if let contextSeed, nextTopic.trimmingCharacters(in: .whitespacesAndNewlines) != contextSeed {
            invalidatePhrasebook()
        }
        topic = nextTopic
    }

    func clearTopic() {
        if contextSeed != nil { invalidatePhrasebook() }
        topic = ""
    }

    func chooseSuggestion(_ seed: String) {
        topic = seed
        submitTopic(seed)
    }

    func submitTopic(_ rawTopic: String) {
        let topic = rawTopic.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !topic.isEmpty, !dismissed else { return }

        Preferences.creationLanguage = language
        isLanguagePickerOpen = false
        self.topic = topic
        ensureTitleRequest(seed: topic)
        resumeStep = .topic
        errorMessage = nil
        if topic == contextSeed {
            questionIndex = 0
            showQuestionsOrChecklist()
            return
        }

        resetContext()
        step = .generating

        let request = ContextRequest()
        contextRequest = request
        let language = self.language
        let ability = rememberedAbility
        request.task = Task {
            do {
                let context = try await PhrasebookAPI.context(seed: topic, language: language, ability: ability)
                guard !self.dismissed, self.contextRequest === request else { return }
                self.illustrationTask = IllustrationTask(prompt: context.imagePrompt, library: self.library)
                // This question is client-owned; model-provided options are never used.
                var questions = context.questions
                    .filter { $0.label != abilityQuestion }
                    .map { Question(label: $0.label, options: $0.options) }
                if self.rememberedAbility == nil {
                    questions.insert(Question(label: abilityQuestion, options: Ability.allCases.map(\.label)), at: 0)
                }
                self.questions = questions
                self.checklist = Self.normalizeChecklist(context.checklist)
                self.contextSeed = topic
                self.showQuestionsOrChecklist()
                self.contextRequest = nil
            } catch {
                guard !self.dismissed, self.contextRequest === request else { return }
                self.contextRequest = nil
                self.contextSeed = nil
                self.errorMessage = Self.message(for: error)
                self.step = .error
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
            step = .checklist
            startSpeculativeGeneration()
        }
    }

    // MARK: Checklist

    var checkedCount: Int {
        checklist.filter(\.checked).count
    }

    /// Keeps at least one and at most eight topics selected; never sends a request.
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
            showPhrasebookError(error)
            return
        }
        if case let .failed(error) = request.outcome {
            showPhrasebookError(error)
            return
        }

        let selectedIndexes = checklist.indices.filter { checklist[$0].checked }
        if frozenTitle == nil { frozenTitle = titleRequest?.title ?? topic }
        let title = frozenTitle ?? topic
        abortTitleRequest()

        resumeStep = .checklist
        step = .generating
        errorMessage = nil

        commitTask = Task {
            await self.commitGeneratedPhrasebook(request, selectedIndexes: selectedIndexes, title: title)
            self.commitTask = nil
            if self.dismissed && !self.completed { self.illustrationTask?.cancel() }
        }
    }

    // MARK: Navigation

    /// Back walks the checklist and each question in reverse before returning to the situation;
    /// Back while context is pending returns to the situation; otherwise Back closes creation.
    func goBack() {
        switch step {
        case .checklist:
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
        default:
            onClose()
        }
    }

    func retry() {
        step = questions.isEmpty ? .topic : (resumeStep == .checklist ? .checklist : .topic)
        errorMessage = nil
        if step == .checklist {
            invalidatePhrasebook()
            startSpeculativeGeneration()
        }
    }

    func cancel() {
        onClose()
    }

    /// The pane went away: abort outstanding requests and discard uncommitted results. An in-flight
    /// commit decides whether the cover gains a durable owner, so its cancellation waits for it.
    func dismiss() {
        if dismissed || completed { return }
        dismissed = true
        abortContextRequest()
        abortTitleRequest()
        invalidatePhrasebook()
        commitTask?.cancel()
        if !committingText { illustrationTask?.cancel() }
    }

    // MARK: Requests

    private final class ContextRequest {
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

    private func ensureTitleRequest(seed: String) {
        if titleRequest?.seed == seed { return }
        abortTitleRequest()
        frozenTitle = nil
        let request = TitleRequest(seed: seed)
        titleRequest = request
        // Naming is opportunistic and never blocks creation; failures leave the seed as the name.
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

    private func resetContext() {
        abortContextRequest()
        invalidatePhrasebook()
        illustrationTask?.cancel()
        illustrationTask = nil
        contextSeed = nil
        questions = []
        questionIndex = 0
        otherQuestions = []
        otherText = [:]
        checklist = []
        answers = [:]
    }

    /// Starts `/phrasebook` with every suggested topic; the request is reused until invalidated.
    private func ensurePhrasebookRequest() throws -> PhrasebookRequest {
        if let phrasebookRequest { return phrasebookRequest }

        let answers = self.answers.filter { $0.key != abilityQuestion }
        guard let ability = rememberedAbility
            ?? Ability.allCases.first(where: { $0.label == self.answers[abilityQuestion] })
        else { throw MissingAbilityError() }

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

    /// Reaching the checklist starts generation; an impossible missing ability surfaces as an error.
    private func startSpeculativeGeneration() {
        do {
            _ = try ensurePhrasebookRequest()
        } catch {
            showPhrasebookError(error)
        }
    }

    private func commitGeneratedPhrasebook(_ request: PhrasebookRequest, selectedIndexes: [Int], title: String) async {
        // The minimum overlaps remaining generation time rather than adding to it.
        let deadline = ContinuousClock.now + Self.minimumLoading
        await request.task?.value
        try? await Task.sleep(until: deadline, clock: .continuous)
        guard !dismissed, phrasebookRequest === request else { return }
        let result: PhrasebookResponse
        switch request.outcome {
        case let .ready(response):
            result = response
        case let .failed(error):
            showPhrasebookError(error)
            return
        case .pending:
            showPhrasebookError(nil)
            return
        }
        if Task.isCancelled { return }

        let deck: Deck
        committingText = true
        do {
            deck = try await library.commitPhrasebook(CommitPhrasebookInput(
                name: title,
                lang: request.language,
                generation: request.generation,
                illustration: illustrationTask?.snapshot(),
                groups: result.groups,
                selectedIndexes: selectedIndexes
            ))
        } catch {
            committingText = false
            if !dismissed { showPhrasebookError(error) }
            return
        }
        committingText = false
        // Failed art is nonfatal and never undoes the committed text; `bind` throws only for a
        // task already bound to another phrasebook, which one creation context never does.
        try? await illustrationTask?.bind(deckId: deck.id)

        // The transaction is the success boundary: a dismissal racing after it keeps the phrasebook.
        Preferences.setAbility(request.generation.ability, for: request.language)
        completed = true
        if dismissed { return }
        onCreated(deck)
    }

    private func showPhrasebookError(_ error: Error?) {
        resumeStep = .checklist
        errorMessage = Self.message(for: error)
        step = .error
    }

    private func showQuestionsOrChecklist() {
        step = questions.isEmpty ? .checklist : .questions
        if step == .checklist { startSpeculativeGeneration() }
    }

    private func setAnswer(_ value: String) {
        guard let question = currentQuestion else { return }
        if answers[question.label] != value {
            answers[question.label] = value
            invalidatePhrasebook()
        }
    }

    private func canAnswer(_ question: Question) -> Bool {
        !(answers[question.label]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
    }

    /// The Other field shows text only for a question answered with Other, as the web card re-renders.
    private func moveToQuestion(_ index: Int) {
        if !otherQuestions.contains(questionIndex) { otherText[questionIndex] = nil }
        questionIndex = index
    }

    private static func normalizeChecklist(_ checklist: [ChecklistItem]) -> [TopicItem] {
        var checkedCount = 0
        var normalized = checklist.map { item -> TopicItem in
            let checked = item.checked && checkedCount < phrasebookMaxTopics
            if checked { checkedCount += 1 }
            return TopicItem(label: item.label, checked: checked)
        }
        if !normalized.isEmpty && checkedCount == 0 { normalized[0].checked = true }
        return normalized
    }

    private static func message(for error: Error?) -> String {
        if let description = (error as? LocalizedError)?.errorDescription, !description.isEmpty {
            return description
        }
        if let error = error as? LibraryError { return error.description }
        return "Something went wrong. Please try again."
    }
}
