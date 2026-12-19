import SwiftUI
import LoudmouthCore

/// The full-height **Creation** action pane (Figma 1304:33600 + 1376:37362; web `creation-panel.ts`).
/// Owns one `CreationModel` for the sheet's lifetime; the sheet going away aborts its outstanding work.
struct CreationView: View {
    let entry: CreationEntry

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @State private var model: CreationModel?

    var body: some View {
        Group {
            if let model {
                CreationPane(model: model)
            } else {
                Color.clear
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.bgMuted)
        .presentationDetents([.large])
        .presentationDragIndicator(.hidden)
        .presentationCornerRadius(40)
        .presentationBackground(Theme.bgMuted)
        .onAppear {
            guard model == nil else { return }
            let router = router
            model = CreationModel(
                entry: entry,
                library: library,
                onCreated: { deck in
                    router.dismissAction()
                    router.openPhrasebook(deck.id)
                },
                onClose: { router.dismissAction() }
            )
        }
        .onDisappear { model?.dismiss() }
    }
}

private struct CreationPane: View {
    let model: CreationModel

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var focus: Field?
    @AccessibilityFocusState private var cardTitleFocused: Bool

    private enum Field: Hashable {
        case situation, other
    }

    private static let backdropAnimation = Animation.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.38)
    private static let pickerAnimation = Animation.timingCurve(0.32, 0.72, 0, 1, duration: 0.32)

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                lookup
                    .focusRegion(model.step == .topic)
                stepContent
            }
            .padding(.bottom, 20)
            .backgroundPreferenceValue(FocusRegionKey.self) { anchor in
                GeometryReader { proxy in
                    if let anchor {
                        let rect = proxy[anchor]
                        RoundedRectangle(cornerRadius: 40, style: .continuous)
                            .fill(Theme.bgSurface)
                            .frame(width: proxy.size.width, height: rect.height)
                            .offset(y: rect.minY)
                            .animation(reduceMotion ? nil : Self.backdropAnimation, value: rect)
                    }
                }
                .accessibilityHidden(true)
            }
            .overlay(alignment: .top) {
                if model.step == .topic && model.isLanguagePickerOpen {
                    languagePickerLayer
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .task {
            if model.step == .topic && !model.isLanguagePickerOpen { focus = .situation }
        }
        .onChange(of: model.step) { _, step in
            if step == .topic {
                if !model.isLanguagePickerOpen { focus = .situation }
            } else {
                focus = nil
                cardTitleFocused = true
            }
        }
        .onChange(of: model.questionIndex) {
            focus = nil
            cardTitleFocused = true
        }
        .onChange(of: focus) { _, field in
            if field == .other { model.selectOther() }
        }
    }

    // MARK: Situation

    /// The header, situation, and standing notice: editable on the topic step, fixed text afterwards.
    private var lookup: some View {
        VStack(alignment: .leading, spacing: 20) {
            ZStack {
                languageControl
                    .padding(.horizontal, 52)
                HStack {
                    Button(action: model.goBack) {
                        Image(systemName: "chevron.backward")
                            .font(.system(size: 22, weight: .medium))
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.emphasis)
                    .accessibilityLabel("Back")
                    Spacer()
                    clearButton
                }
            }
            .frame(minHeight: 44)
            .padding(.horizontal, 13)

            Group {
                if model.step == .topic {
                    situationField
                } else {
                    Text(verbatim: model.topic)
                        .font(.system(size: 32))
                        .tracking(2)
                        .foregroundStyle(Theme.textBody)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .frame(minHeight: 82, alignment: .bottom)
            .padding(.horizontal, 20)

            Text(creationNotice)
                .font(PhrasebookStyle.body(13))
                .foregroundStyle(Theme.fgCaption)
                .padding(.horizontal, 20)
                .padding(.bottom, 12)
        }
        .padding(.top, 20)
        .padding(.bottom, 8)
    }

    private var languageLabel: String {
        if let lang = model.language {
            return "\(lang.flag) \(lang.displayName)"
        }
        return "Choose language"
    }

    @ViewBuilder private var languageControl: some View {
        if model.step == .topic {
            Button {
                focus = nil
                withAnimation(reduceMotion ? nil : Self.pickerAnimation) { model.isLanguagePickerOpen = true }
            } label: {
                HStack(spacing: 10) {
                    Text(verbatim: languageLabel).lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .opacity(0.9)
                }
                .languagePill()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(model.language.map { "Language: \($0.displayName)" } ?? "Choose language")
            .accessibilityHint("Choose a language")
        } else {
            Text(verbatim: languageLabel)
                .lineLimit(1)
                .languagePill()
        }
    }

    @ViewBuilder private var clearButton: some View {
        let visible = model.step == .topic && !model.topic.isEmpty
        Button {
            model.clearTopic()
            focus = .situation
        } label: {
            Image(systemName: "xmark")
                .font(.system(size: 18, weight: .medium))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .foregroundStyle(Theme.emphasis)
        .accessibilityLabel("Clear situation")
        .opacity(visible ? 1 : 0)
        .disabled(!visible)
        .accessibilityHidden(!visible)
    }

    private var situationField: some View {
        HStack(alignment: .bottom, spacing: 7) {
            TextField(
                "",
                text: Binding(
                    get: { model.topic },
                    set: { value in
                        if Self.isTypedReturn(old: model.topic, new: value) {
                            model.submitTopic(model.topic)
                        } else {
                            model.updateTopic(value)
                        }
                    }
                ),
                prompt: Text(situationPrompt).foregroundStyle(Theme.fgPlaceholder),
                axis: .vertical
            )
            .lineLimit(1...5)
            .font(.system(size: 32))
            .tracking(2)
            .foregroundStyle(Theme.textBody)
            .submitLabel(.go)
            .autocorrectionDisabled()
            .focused($focus, equals: .situation)
            .frame(minHeight: model.topic.isEmpty ? 80 : nil, alignment: .topLeading)
            .accessibilityLabel(situationPrompt)

            let hasText = !model.topic.isEmpty
            Button {
                model.submitTopic(model.topic)
            } label: {
                Image(systemName: "arrow.right")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.bgSurface)
                    .frame(width: 32, height: 32)
                    .background(Theme.emphasis, in: Circle())
            }
            .buttonStyle(.plain)
            .padding(.bottom, 4)
            .accessibilityLabel("Prepare my phrasebook")
            .opacity(hasText ? 1 : 0)
            .disabled(!hasText)
            .accessibilityHidden(!hasText)
        }
    }

    private static func isTypedReturn(old: String, new: String) -> Bool {
        new.count == old.count + 1
            && new.filter(\.isNewline).count == old.filter(\.isNewline).count + 1
    }

    /// Full-bleed white language picker (Figma 1376:37362; web `.creation-language-picker`) headed
    /// "Choose new phrasebook language" with radio rows; outside taps close it unchanged.
    private var languagePickerLayer: some View {
        ZStack(alignment: .top) {
            Theme.bgMuted.opacity(0.001)
                .frame(maxWidth: .infinity, minHeight: 800)
                .contentShape(Rectangle())
                .onTapGesture { closeLanguagePicker() }
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 20) {
                Text("Choose new phrasebook language")
                    .font(PhrasebookStyle.condensed(22, weight: .regular))
                    .foregroundStyle(Theme.textBody)
                    .accessibilityAddTraits(.isHeader)

                VStack(spacing: 4) {
                    ForEach(CreationModel.pickerLanguages, id: \.self) { option in
                        let selected = option == model.language
                        Button {
                            withAnimation(reduceMotion ? nil : Self.pickerAnimation) {
                                model.selectLanguage(option)
                            }
                        } label: {
                            choiceRow(selected: selected) {
                                RadioIndicator(selected: selected, dotSize: 10)
                                Text(verbatim: "\(option.flag) \(option.displayName)")
                                    .choiceText()
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(option.displayName)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
            }
            .padding(.vertical, 30)
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 40, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
            .transition(reduceMotion ? .identity : .opacity.combined(with: .scale(scale: 0.94, anchor: .top)))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Choose new phrasebook language")
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { closeLanguagePicker() }
        }
    }

    private func closeLanguagePicker() {
        withAnimation(reduceMotion ? nil : Self.pickerAnimation) { model.isLanguagePickerOpen = false }
    }

    // MARK: Steps

    @ViewBuilder private var stepContent: some View {
        switch model.step {
        case .topic:
            suggestions
                .transition(contentTransition)
        case .questions:
            if let question = model.currentQuestion {
                questionCard(question)
                    .id("question-\(model.questionIndex)")
                    .transition(contentTransition)
            }
        case .choosingTopics:
            statusCard("Choosing topics…")
                .id("status-choosing-topics")
                .transition(contentTransition)
        case .checklist:
            checklistCard
                .transition(contentTransition)
        case .generating:
            statusCard(model.resumeStep == .checklist ? "Building your phrasebook…" : "Thinking about the situation…")
                .id("status-\(model.resumeStep)")
                .transition(contentTransition)
        case .error:
            errorCard
                .transition(contentTransition)
        }
    }

    private var contentTransition: AnyTransition {
        reduceMotion
            ? .identity
            : .asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.22).delay(0.14)), removal: .identity)
    }

    private var suggestions: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Suggestions")
                .textCase(.uppercase)
                .font(.system(size: 14, weight: .medium))
                .fontWidth(.condensed)
                .foregroundStyle(Theme.fgCaption)
                .padding(.vertical, 8)
                .accessibilityAddTraits(.isHeader)
            ForEach(suggestionsForLanguage(model.language), id: \.self) { seed in
                Button {
                    model.chooseSuggestion(seed)
                } label: {
                    Text(verbatim: seed)
                        .font(.system(size: 16))
                        .foregroundStyle(Theme.fgCaption)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 20)
    }

    private func questionCard(_ question: CreationModel.Question) -> some View {
        let isOther = model.isCurrentQuestionOther
        let answer = model.currentAnswer
        return card {
            cardTitle(question.label)
            VStack(spacing: 4) {
                ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
                    let selected = !isOther && answer == option
                    Button {
                        model.selectOption(option)
                    } label: {
                        choiceRow(selected: selected) {
                            RadioIndicator(selected: selected)
                            Text(verbatim: option).choiceText()
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
                if question.label != abilityQuestion && !isScriptReadingQuestion(question.label) {
                    choiceRow(selected: isOther) {
                        Button {
                            model.selectOther()
                            focus = .other
                        } label: {
                            RadioIndicator(selected: isOther)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Other")
                        .accessibilityAddTraits(isOther ? .isSelected : [])
                        TextField(
                            "",
                            text: Binding(
                                get: { model.otherText[model.questionIndex] ?? "" },
                                set: { model.updateOtherText($0) }
                            ),
                            prompt: Text("Other").foregroundStyle(Theme.fgCaption)
                        )
                        .font(.system(size: 18))
                        .foregroundStyle(Theme.textBody)
                        .padding(.vertical, 10)
                        .autocorrectionDisabled()
                        .submitLabel(.next)
                        .focused($focus, equals: .other)
                        .onSubmit { model.nextQuestion() }
                        .accessibilityLabel("Other answer")
                    }
                }
            }
            cardFooter {
                Button("Back", action: model.goBack).buttonStyle(SecondaryButtonStyle())
            } primary: {
                Button("Next", action: model.nextQuestion)
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(!model.canAdvanceQuestion)
            }
        }
    }

    private var checklistCard: some View {
        card {
            cardTitle(checklistQuestion)
            VStack(spacing: 4) {
                ForEach(Array(model.checklist.enumerated()), id: \.offset) { index, item in
                    Button {
                        model.toggleChecklistItem(at: index)
                    } label: {
                        choiceRow(selected: item.checked) {
                            CheckIndicator(checked: item.checked)
                            Text(verbatim: item.label).choiceText()
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(item.checked ? .isSelected : [])
                }
            }
            cardFooter {
                Button("Back", action: model.goBack).buttonStyle(SecondaryButtonStyle())
            } primary: {
                Button("Create", action: model.create).buttonStyle(PrimaryButtonStyle())
            }
        }
    }

    private func statusCard(_ message: String) -> some View {
        Text(verbatim: message)
            .font(.system(size: 18))
            .foregroundStyle(Theme.fgCaption)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .accessibilityFocused($cardTitleFocused)
            .padding(.top, 29)
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
            .focusRegion(true)
            .padding(.top, -29)
    }

    private var errorCard: some View {
        card {
            VStack(alignment: .leading, spacing: 8) {
                cardTitle("We couldn’t finish this step.")
                Text(verbatim: model.errorMessage ?? "")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.fgCaption)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            cardFooter {
                Button("Cancel", action: model.cancel).buttonStyle(SecondaryButtonStyle())
            } primary: {
                Button("Try again", action: model.retry)
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(model.isRetryHeld)
            }
        }
    }

    // MARK: Card parts

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 29)
        .padding(.horizontal, 20)
        .focusRegion(true)
        .padding(.top, -29)
    }

    private func cardTitle(_ title: String) -> some View {
        Text(verbatim: title)
            .font(.system(size: 22))
            .fontWidth(.condensed)
            .foregroundStyle(Theme.textBody)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
            .accessibilityFocused($cardTitleFocused)
    }

    private func cardFooter<Secondary: View, Primary: View>(
        @ViewBuilder secondary: () -> Secondary, @ViewBuilder primary: () -> Primary
    ) -> some View {
        HStack(spacing: 12) {
            secondary()
            Spacer(minLength: 0)
            primary()
        }
        .padding(.vertical, 20)
    }

    private func choiceRow<Content: View>(selected: Bool, @ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: 12) {
            content()
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
        .background(selected ? Theme.emphasisTint : .clear, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

// MARK: - Focus backdrop

private struct FocusRegionKey: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil

    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        if let next = nextValue() { value = next }
    }
}

private extension View {
    func focusRegion(_ active: Bool) -> some View {
        anchorPreference(key: FocusRegionKey.self, value: .bounds) { active ? $0 : nil }
    }

    func languagePill() -> some View {
        font(.system(size: 22))
            .fontWidth(.condensed)
            .foregroundStyle(Theme.textBody)
            .padding(.vertical, 8)
            .padding(.horizontal, 16)
            .background(Theme.bgMuted, in: Capsule())
    }
}

private extension Text {
    func choiceText() -> some View {
        font(.system(size: 18))
            .foregroundStyle(Theme.textBody)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 10)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - Controls

private struct RadioIndicator: View {
    let selected: Bool
    var dotSize: CGFloat = 17

    var body: some View {
        ZStack {
            Circle().strokeBorder(selected ? Theme.emphasis : Theme.borderControl, lineWidth: 1)
            if selected {
                Circle().fill(Theme.emphasis).frame(width: dotSize, height: dotSize)
            }
        }
        .frame(width: 24, height: 24)
        .accessibilityHidden(true)
    }
}

private struct CheckIndicator: View {
    let checked: Bool

    var body: some View {
        ZStack {
            if checked {
                Circle().fill(Theme.emphasis)
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.bgSurface)
            } else {
                Circle().strokeBorder(Theme.borderControl, lineWidth: 1)
            }
        }
        .frame(width: 24, height: 24)
        .accessibilityHidden(true)
    }
}

private struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 22))
            .fontWidth(.condensed)
            .foregroundStyle(Theme.bgSurface)
            .padding(.vertical, 8)
            .padding(.horizontal, 24)
            .background(isEnabled ? Theme.emphasis : Theme.bgDisabled, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

private struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 22))
            .fontWidth(.condensed)
            .foregroundStyle(Theme.fgCaption)
            .padding(.vertical, 8)
            .padding(.horizontal, 16)
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
