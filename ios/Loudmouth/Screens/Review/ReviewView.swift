import SwiftUI
import LoudmouthCore

/// Full-height reviewer over a phrasebook's starred entries (port of `web/app/src/components/review-panel.ts`).
/// The study set and its deck order are fixed once when Review opens; direction and reveal are session state.
struct ReviewView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router

    @State private var orderedEntries: [LibraryEntry]?
    @State private var deckLang: Lang?

    var body: some View {
        ZStack {
            Theme.bgMuted.ignoresSafeArea()
            if let orderedEntries, let deckLang {
                ReviewStageView(
                    lang: deckLang,
                    entries: orderedEntries,
                    embedded: false,
                    onClose: { router.dismissAction() }
                )
            }
        }
        .onAppear(perform: open)
    }

    private func open() {
        guard orderedEntries == nil else { return }
        let graph = library.graph
        let entries = graph.reviewEntries(deckId: deckId)
        guard let deck = graph.deck(id: deckId), !entries.isEmpty else {
            router.dismissAction()
            return
        }
        deckLang = deck.lang
        orderedEntries = applyCardOrder(entries, order: deck.order)
    }
}

/// Embedded flashcard review stage used inside the Stars action pane's Cards mode (`mountEmbeddedReview`).
struct EmbeddedReviewView: View {
    let deck: Deck
    let entries: [LibraryEntry]

    @State private var ordered: [LibraryEntry] = []

    var body: some View {
        Group {
            if ordered.isEmpty {
                VStack {
                    Spacer()
                    Text("No cards to review.")
                        .font(PhrasebookStyle.body(15))
                        .foregroundStyle(Theme.fgCaption)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ReviewStageView(lang: deck.lang, entries: ordered, embedded: true, onClose: nil)
            }
        }
        .onAppear {
            if ordered.isEmpty {
                ordered = applyCardOrder(entries, order: deck.order)
            }
        }
    }
}

private struct ReviewStageView: View {
    let lang: Lang
    let entries: [LibraryEntry]
    let embedded: Bool
    let onClose: (() -> Void)?

    @State private var currentKey: String?
    @State private var reversed = false
    @State private var revealed = false
    @State private var peeking = false
    @State private var sourcesExpanded = false

    private var session: ReviewSession {
        ReviewSession(lang: lang, entries: entries)
    }

    var body: some View {
        VStack(spacing: 0) {
            if embedded {
                embeddedSubbar(session)
            } else {
                header(session)
            }
            pager(session)
            controls(session)
        }
        .onAppear {
            if currentKey == nil { currentKey = entries.first?.key }
        }
        .onDisappear { TTSService.shared.stop() }
    }

    private func currentEntry(_ session: ReviewSession) -> LibraryEntry? {
        session.entries.first { $0.key == currentKey }
    }

    /// Every direction change, reveal toggle and entry change re-renders the web panel, closing Source examples.
    private func hideAnswer() {
        revealed = false
        peeking = false
        sourcesExpanded = false
    }

    private func toggleDirection() {
        TTSService.shared.stop()
        reversed.toggle()
        hideAnswer()
    }

    private func toggleReveal() {
        revealed.toggle()
        peeking = false
        sourcesExpanded = false
    }

    /// The target side always: a Chunk speaks its full source phrase, every other card its `ttsText`.
    private func play(_ session: ReviewSession) {
        guard let entry = currentEntry(session) else { return }
        if case let .chunk(source, _, _) = entry.card.kind {
            TTSService.shared.speak(source.snapshot.text, lang: source.snapshot.lang)
        } else {
            TTSService.shared.speak(ttsText(entry.card), lang: entry.card.lang)
        }
    }

    // MARK: Chrome

    private func directionButton(_ session: ReviewSession) -> some View {
        let promptLanguage = reversed ? session.lang.displayName : "English"
        let promptFlag = reversed ? session.lang.flag : "🇬🇧"
        return Button(action: toggleDirection) {
            HStack(spacing: 6) {
                Text(verbatim: promptFlag)
                Text(verbatim: promptLanguage)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                Image(systemName: "arrow.up.arrow.down")
                    .font(.system(size: 14))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Toggle direction")
        .accessibilityValue(Text(verbatim: promptLanguage))
    }

    private func embeddedSubbar(_ session: ReviewSession) -> some View {
        HStack {
            Spacer()
            directionButton(session)
        }
        .foregroundStyle(Theme.textBody)
        .buttonStyle(.plain)
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
    }

    private func header(_ session: ReviewSession) -> some View {
        HStack {
            Button {
                onClose?()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 18, weight: .medium))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Close")

            Spacer()

            directionButton(session)
        }
        .foregroundStyle(Theme.textBody)
        .buttonStyle(.plain)
        .padding(.horizontal, 8)
        .padding(.top, 8)
    }

    private func controls(_ session: ReviewSession) -> some View {
        let answerLanguage = reversed ? "English" : session.lang.displayName
        return HStack {
            Button(action: toggleReveal) {
                HStack(spacing: 6) {
                    Image(systemName: revealed ? "eye.slash" : "eye")
                        .font(.system(size: 16))
                    Text(verbatim: answerLanguage)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.textSecondary)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Reveal answer")
            .accessibilityAddTraits(revealed ? .isSelected : [])

            Spacer()

            Button {
                play(session)
            } label: {
                Image(systemName: "speaker.wave.2")
                    .font(.system(size: 20))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Play audio")
        }
        .foregroundStyle(Theme.textBody)
        .buttonStyle(.plain)
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .padding(.bottom, 8)
    }

    // MARK: Pages

    /// Finite paging: swipe left for the next entry, right for the previous; the ends do not loop.
    private func pager(_ session: ReviewSession) -> some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 0) {
                ForEach(session.entries) { entry in
                    page(entry)
                        .containerRelativeFrame([.horizontal, .vertical])
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $currentKey)
        .scrollIndicators(.hidden)
        .onChange(of: currentKey) {
            TTSService.shared.stop()
            hideAnswer()
        }
    }

    private func page(_ entry: LibraryEntry) -> some View {
        let isCurrent = entry.key == currentKey
        let shows = isCurrent && (revealed || peeking)
        let content = ReviewEntryContent(entry: entry, reversed: reversed, showsAnswer: shows)
        return ScrollView(.vertical) {
            VStack(spacing: 0) {
                content.prompt
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 32)
                    .padding(.horizontal, 24)
                    .frame(maxWidth: .infinity, minHeight: 200)
                    .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: Theme.radius))

                answerRegion(content, shows: shows, isCurrent: isCurrent)
            }
            .padding(.horizontal, 20)
        }
        .defaultScrollAnchor(.center, for: .alignment)
    }

    /// Skeleton and answer share one cell so reveal and press-peek only change visibility.
    private func answerRegion(_ content: ReviewEntryContent, shows: Bool, isCurrent: Bool) -> some View {
        ZStack(alignment: .topLeading) {
            skeleton
                .opacity(shows ? 0 : 1)
                .allowsHitTesting(isCurrent && !revealed)
                .onLongPressGesture(minimumDuration: .infinity, perform: {}, onPressingChanged: { pressing in
                    peeking = pressing && !revealed
                })
                .accessibilityHidden(true)

            content.answer(sourcesExpanded: $sourcesExpanded)
                .opacity(shows ? 1 : 0)
                .allowsHitTesting(isCurrent && revealed)
                .accessibilityHidden(!shows)
        }
        .frame(maxWidth: .infinity, minHeight: 64, alignment: .topLeading)
        .padding(.top, 20)
        .padding(.horizontal, 24)
    }

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 8) {
            RoundedRectangle(cornerRadius: 4)
                .fill(Self.skeletonFill)
                .frame(maxWidth: .infinity)
                .frame(height: 24)
            GeometryReader { proxy in
                RoundedRectangle(cornerRadius: 4)
                    .fill(Self.skeletonFill)
                    .frame(width: proxy.size.width * 0.46)
            }
            .frame(height: 24)
        }
        .contentShape(Rectangle())
    }

    /// Full action panes use the gray-100 body (`.bottom-sheet--full`).
    private static let background = Theme.bgMuted
    /// `hsl(var(--gray-200-tint) / 0.2)`.
    private static let skeletonFill = Color(.sRGB, red: 0.4708, green: 0.5582, blue: 0.6892, opacity: 0.2)
}

private struct ReviewSession {
    let lang: Lang
    let entries: [LibraryEntry]
}

/// Per-type prompt and answer (web `renderEntry`).
private struct ReviewEntryContent {
    let entry: LibraryEntry
    let reversed: Bool
    let showsAnswer: Bool

    private static let promptSize: CGFloat = 24
    private static let answerSize: CGFloat = 26
    private static let answerTracking: CGFloat = 2
    private static let contextSize: CGFloat = 22

    /// A Phrase uses its occurrence's translation; everything else the card's own.
    private var translation: String {
        if entry.card.type == .phrase, let occurrence = entry.occurrence { return occurrence.translation }
        return entry.card.translation
    }

    private var hasTargetMismatch: Bool {
        if case let .chunk(source, _, _) = entry.card.kind {
            return !readingSyllableMismatches(lang: source.snapshot.lang, reading: source.snapshot.reading).isEmpty
        }
        return !readingSyllableMismatches(lang: entry.card.lang, reading: entry.card.reading).isEmpty
    }

    @ViewBuilder var prompt: some View {
        if case let .chunk(source, _, _) = entry.card.kind {
            let runs = ReviewRun.sourceContext(source.snapshot, span: source.span, mask: !reversed && !showsAnswer)
            VStack(spacing: 12) {
                if !reversed {
                    promptText(entry.card.translation)
                }
                ReviewRichText(
                    runs: runs,
                    size: Self.contextSize,
                    color: Theme.textBody,
                    centered: true
                )
                if runs.contains(where: \.isMismatched) {
                    ReadingWarningLabel()
                }
            }
        } else if reversed {
            VStack(spacing: 8) {
                ReviewRichText(runs: ReviewRun.target(entry.card), size: Self.promptSize, color: Theme.textBody, centered: true)
                if hasTargetMismatch { ReadingWarningLabel() }
            }
        } else {
            promptText(translation)
        }
    }

    private func promptText(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.system(size: Self.promptSize))
            .foregroundStyle(Theme.textBody)
            .multilineTextAlignment(.center)
    }

    func answer(sourcesExpanded: Binding<Bool>) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if case let .chunk(source, role, explanation) = entry.card.kind {
                if reversed {
                    answerText(entry.card.translation)
                }
                VStack(alignment: .leading, spacing: 12) {
                    teachingItem("Role", role)
                    teachingItem("Explanation", explanation)
                    teachingItem("Source translation", source.snapshot.translation)
                }
            } else {
                if reversed {
                    answerText(translation)
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        ReviewRichText(
                            runs: ReviewRun.target(entry.card),
                            size: Self.answerSize,
                            color: Theme.accent,
                            centered: false,
                            tracking: Self.answerTracking
                        )
                        if hasTargetMismatch { ReadingWarningLabel() }
                    }
                }
                if entry.card.type == .word, !entry.sources.isEmpty {
                    sourceExamples(isExpanded: sourcesExpanded)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func answerText(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.system(size: Self.answerSize))
            .tracking(Self.answerTracking)
            .foregroundStyle(Theme.accent)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func teachingItem(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
            Text(verbatim: value)
                .font(.system(size: 16))
                .foregroundStyle(Theme.textBody)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Full preserved snapshots, span highlighted; Core orders current-phrasebook evidence first, then chronologically.
    private func sourceExamples(isExpanded: Binding<Bool>) -> some View {
        DisclosureGroup(isExpanded: isExpanded) {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(entry.sources.indices, id: \.self) { index in
                    let source = entry.sources[index]
                    let runs = ReviewRun.sourceContext(source.snapshot, span: source.span, mask: false)
                    VStack(alignment: .leading, spacing: 4) {
                        ReviewRichText(
                            runs: runs,
                            size: 18,
                            color: Theme.textBody,
                            centered: false
                        )
                        if runs.contains(where: \.isMismatched) {
                            ReadingWarningLabel()
                        }
                        Text(verbatim: source.snapshot.translation)
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.textSecondary)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .overlay(RoundedRectangle(cornerRadius: Theme.radiusSm).stroke(Theme.border))
                }
            }
            .padding(.top, 12)
        } label: {
            Text("Source examples")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
        }
        .tint(Theme.textSecondary)
        .padding(.top, 16)
    }
}
