import SwiftUI
import LoudmouthCore

/// Full-height **Stars** action pane for a stored phrasebook (port of `web/app/src/components/stars-panel.ts`).
///
/// Borderless `"\(count) Stars"` header with a Back chevron on the left and a Words/Cards mode switch on
/// the right (gray OFF = starred Words list; phrasebook accent ON = embedded flashcard Review).
/// Swipe-left on any starred row exposes **In context** and **Remove** actions.
struct StarsView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private enum Mode {
        case words, review
    }

    @State private var mode: Mode = .words
    @State private var collapsedSections: Set<String> = []
    @State private var errorMessage: String?

    var body: some View {
        Group {
            if let deck = library.graph.deck(id: deckId) {
                content(deck)
            } else {
                Color.clear
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.textbookSheet)
        .presentationDetents([.large])
        .presentationDragIndicator(.hidden)
        .presentationCornerRadius(40)
        .presentationBackground(Theme.textbookSheet)
        .onDisappear { TTSService.shared.stop() }
    }

    private func content(_ deck: Deck) -> some View {
        let palette = PhrasebookPalette.forIllustration(deck.illustration)
        let entries = library.graph.entries(deckId: deckId)
        let groups = library.graph.groups(deckId: deckId)
        let collection = getStarredCollection(entries: entries, groups: groups)
        let topics = getTopics(entries: entries, groups: groups)
        let hasReviewable = !collection.reviewableCards.isEmpty
        let effectiveMode: Mode = (mode == .review && hasReviewable) ? .review : .words

        return VStack(spacing: 0) {
            header(count: collection.count, hasReviewable: hasReviewable, mode: effectiveMode, palette: palette)

            if let errorMessage {
                Text(verbatim: errorMessage)
                    .font(PhrasebookStyle.body(14))
                    .foregroundStyle(Theme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
            }

            if effectiveMode == .review {
                EmbeddedReviewView(deck: deck, entries: collection.reviewableCards)
                    .padding(.bottom, 12)
            } else {
                wordsList(
                    deck: deck,
                    collection: collection,
                    topics: topics,
                    palette: palette
                )
            }
        }
        .environment(\.phrasebookPalette, palette)
        .onChange(of: hasReviewable) { _, available in
            if !available && mode == .review {
                TTSService.shared.stop()
                mode = .words
            }
        }
    }

    // MARK: Header

    private func header(count: Int, hasReviewable: Bool, mode: Mode, palette: PhrasebookPalette) -> some View {
        ZStack {
            Text(verbatim: starsLabel(count))
                .font(Theme.headingFont(size: 18, weight: .semibold))
                .foregroundStyle(Theme.textBody)
                .monospacedDigit()
                .accessibilityAddTraits(.isHeader)

            HStack {
                Button {
                    TTSService.shared.stop()
                    router.dismissAction()
                } label: {
                    Image(systemName: "chevron.backward")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(Theme.textBody)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to phrasebook")

                Spacer()

                modeSwitch(isReview: mode == .review, enabled: hasReviewable, palette: palette)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 14)
        .padding(.bottom, 10)
    }

    /// Words (OFF / gray) <-> Cards (ON / phrasebook accent) capsule icon switch.
    private func modeSwitch(isReview: Bool, enabled: Bool, palette: PhrasebookPalette) -> some View {
        Button {
            guard enabled else { return }
            TTSService.shared.stop()
            if reduceMotion {
                mode = isReview ? .words : .review
            } else {
                withAnimation(.timingCurve(0.2, 0.85, 0.28, 1, duration: 0.2)) {
                    mode = isReview ? .words : .review
                }
            }
        } label: {
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(isReview ? palette.accent : Theme.bgDisabled)

                Capsule()
                    .fill(Theme.bgSurface)
                    .frame(width: 36, height: 34)
                    .shadow(color: .black.opacity(0.18), radius: 2, y: 1)
                    .offset(x: isReview ? 39 : 3)

                HStack(spacing: 0) {
                    Image(systemName: "list.bullet")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isReview ? Color.white.opacity(0.78) : Theme.textBody)
                        .frame(width: 36, height: 34)
                    Image(systemName: "rectangle.stack")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isReview ? palette.accent : Theme.fgCaption)
                        .frame(width: 36, height: 34)
                }
                .padding(.horizontal, 3)
            }
            .frame(width: 78, height: 40)
            .opacity(enabled ? 1 : 0.42)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(isReview ? "Switch to starred words" : "Review cards")
        .accessibilityAddTraits(isReview ? .isSelected : [])
    }

    // MARK: Starred Words List

    private func wordsList(
        deck: Deck,
        collection: StarredCollection,
        topics: [Topic],
        palette: PhrasebookPalette
    ) -> some View {
        ScrollView(.vertical) {
            if collection.sections.isEmpty {
                Text("No starred cards.")
                    .font(PhrasebookStyle.body(15))
                    .foregroundStyle(Theme.fgCaption)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 40)
                    .padding(.horizontal, 16)
            } else {
                LazyVStack(alignment: .leading, spacing: 16) {
                    ForEach(collection.sections) { section in
                        sectionView(section, deck: deck, topics: topics, palette: palette)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 8)
                .padding(.bottom, 28)
            }
        }
        .scrollIndicators(.hidden)
    }

    private func sectionView(
        _ section: DeckTabSection,
        deck: Deck,
        topics: [Topic],
        palette: PhrasebookPalette
    ) -> some View {
        let collapsed = collapsedSections.contains(section.key)
        return VStack(alignment: .leading, spacing: collapsed ? 0 : 8) {
            sectionHeader(section, collapsed: collapsed, lang: deck.lang, palette: palette)
            if !collapsed {
                sectionCards(section, deck: deck, topics: topics)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            }
        }
    }

    private func sectionHeader(
        _ section: DeckTabSection,
        collapsed: Bool,
        lang: Lang,
        palette: PhrasebookPalette
    ) -> some View {
        HStack(spacing: 4) {
            Button {
                if collapsed {
                    collapsedSections.remove(section.key)
                } else {
                    collapsedSections.insert(section.key)
                }
            } label: {
                HStack(spacing: 6) {
                    Text(verbatim: section.title.uppercased())
                        .font(PhrasebookStyle.condensed(14, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(palette.accent)
                        .multilineTextAlignment(.leading)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textbookIcon)
                        .rotationEffect(.degrees(collapsed ? 0 : -180))
                        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: collapsed)
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 40)
                .padding(.horizontal, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)

            sectionActions(section, lang: lang)
        }
    }

    @ViewBuilder
    private func sectionActions(_ section: DeckTabSection, lang: Lang) -> some View {
        switch section {
        case let .exchange(_, title, groupId, exchangeId, _, starredAt, turns):
            HStack(spacing: 0) {
                let isStarred = starredAt != nil
                Button {
                    toggleExchangeStar(groupId: groupId, exchangeId: exchangeId)
                } label: {
                    Image(systemName: isStarred ? "star.fill" : "star")
                        .font(.system(size: 18))
                        .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(isStarred ? "Unstar" : "Star") exchange: \(title)")

                Button {
                    let texts = turns.compactMap { $0.first }.map { ttsText($0.card) }
                    TTSService.shared.speakAll(texts, lang: lang)
                } label: {
                    Image(systemName: "speaker.wave.2")
                        .font(.system(size: 17))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play exchange: \(title)")
            }

        case let .conversation(_, title, groupId, _, starredAt, entries, _):
            HStack(spacing: 0) {
                let isStarred = starredAt != nil
                Button {
                    toggleConversationStar(groupId: groupId)
                } label: {
                    Image(systemName: isStarred ? "star.fill" : "star")
                        .font(.system(size: 18))
                        .foregroundStyle(isStarred ? Theme.textbookBlue : Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(isStarred ? "Unstar" : "Star") conversation: \(title)")

                Button {
                    let texts = entries.map { ttsText($0.card) }
                    TTSService.shared.speakAll(texts, lang: lang)
                } label: {
                    Image(systemName: "speaker.wave.2")
                        .font(.system(size: 17))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 40, height: 40)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play conversation: \(title)")
            }

        case .list:
            EmptyView()
        }
    }

    @ViewBuilder
    private func sectionCards(_ section: DeckTabSection, deck: Deck, topics: [Topic]) -> some View {
        switch section {
        case let .list(_, _, entries, _):
            VStack(spacing: 3) {
                ForEach(entries) { entry in
                    starsCardRow(
                        entry,
                        deck: deck,
                        speaker: nil,
                        contextLabel: entryContextLabel(entry, topics: topics)
                    )
                }
            }

        case let .conversation(_, _, _, _, _, entries, _):
            VStack(spacing: 3) {
                ForEach(entries) { entry in
                    starsCardRow(entry, deck: deck, speaker: entry.occurrence?.speaker, contextLabel: nil)
                }
            }

        case let .exchange(_, _, _, _, _, _, turns):
            VStack(spacing: 3) {
                ForEach(Array(turns.enumerated()), id: \.offset) { _, turn in
                    ForEach(Array(turn.enumerated()), id: \.element.id) { optionIndex, entry in
                        if optionIndex > 0 {
                            Color.clear
                                .frame(width: 0, height: 0)
                                .accessibilityElement()
                                .accessibilityLabel("or")
                        }
                        starsCardRow(entry, deck: deck, speaker: entry.occurrence?.speaker, contextLabel: nil)
                    }
                }
            }
        }
    }

    private func starsCardRow(
        _ entry: LibraryEntry,
        deck: Deck,
        speaker: Speaker?,
        contextLabel: String?
    ) -> some View {
        CardRowView(
            entry: entry,
            readingDisplay: deck.readingDisplay,
            deckId: deck.id,
            speaker: speaker,
            contextLabel: contextLabel,
            trayMode: .starredActions(
                onInContext: {
                    router.revealEntryInContext(deckId: deck.id, entryKey: entry.key)
                },
                onRemove: {
                    removeCardStar(cardId: entry.cardId)
                }
            ),
            surfaceFill: Theme.bgSurface,
            tapSpeaksOnly: true
        )
    }

    // MARK: Mutations

    private func removeCardStar(cardId: String) {
        errorMessage = nil
        Task {
            do {
                _ = try await library.toggleStar(deckId: deckId, target: .cardId(cardId))
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
        }
    }

    private func toggleExchangeStar(groupId: String, exchangeId: String) {
        errorMessage = nil
        Task {
            do {
                _ = try await library.toggleExchangeStar(deckId: deckId, groupId: groupId, exchangeId: exchangeId)
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
        }
    }

    private func toggleConversationStar(groupId: String) {
        errorMessage = nil
        Task {
            do {
                _ = try await library.toggleConversationStar(deckId: deckId, groupId: groupId)
            } catch {
                errorMessage = PhrasebookStyle.errorMessage(error)
            }
        }
    }
}
