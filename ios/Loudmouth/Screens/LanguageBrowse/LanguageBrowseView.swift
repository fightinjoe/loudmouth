import SwiftUI
import LoudmouthCore

/// Language browse list (web `renderBrowseBody` in `content-pane-render.ts`): pane header with Back +
/// flag/language, listing **Starred cards** first (with starred count), followed by every phrasebook in
/// that language sorted alphabetically by name.
struct LanguageBrowseView: View {
    let lang: Lang

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router

    var body: some View {
        let starredData = library.graph.starredByLang(lang)
        let decks = library.graph.decks(lang: lang).sorted { left, right in
            switch left.name.localizedCompare(right.name) {
            case .orderedAscending: return true
            case .orderedDescending: return false
            case .orderedSame: return left.id < right.id
            }
        }

        VStack(spacing: 0) {
            // Pane header: Back arrow + language flag & name.
            HStack(spacing: 12) {
                Button {
                    router.revealNavigation()
                } label: {
                    Image(systemName: "chevron.backward")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(Theme.textbookIcon)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to library")

                Text(verbatim: "\(lang.flag) \(lang.displayName)")
                    .font(Theme.headingFont(size: 22, weight: .semibold))
                    .foregroundStyle(Theme.textBody)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Theme.bgSurface)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.textbookRule).frame(height: 1)
            }

            ScrollView(.vertical) {
                LazyVStack(spacing: 8) {
                    browseRow(
                        title: "Starred cards",
                        subtitle: "\(starredData.starredCount) starred card\(starredData.starredCount == 1 ? "" : "s")"
                    ) {
                        router.openLanguageStarred(lang)
                    }

                    ForEach(decks) { deck in
                        let cardCount = Set(library.graph.entries(deckId: deck.id).map(\.cardId)).count
                        browseRow(
                            title: deck.name,
                            subtitle: savedCardCount(cardCount)
                        ) {
                            Task {
                                try? await library.updateDeck(id: deck.id, .accessedAt(.now))
                                router.openPhrasebook(deck.id)
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .background(Theme.bgCanvasEmpty)
        }
        .background(Theme.bgCanvasEmpty.ignoresSafeArea())
    }

    private func browseRow(title: String, subtitle: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: title)
                        .font(PhrasebookStyle.body(18, weight: .medium))
                        .foregroundStyle(Theme.textBody)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(verbatim: subtitle)
                        .font(PhrasebookStyle.body(14))
                        .foregroundStyle(Theme.fgCaption)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.textbookIcon)
            }
            .padding(.vertical, 16)
            .padding(.horizontal, 20)
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}

/// Virtual read-only `lang:<code>` Starred cards view (web `getStarredByLang` + `getLanguageStarredTabs`):
/// full Phrasebook reader layout with frog paper, language pill, and 4 category tabs (**Phrases**, **Words**,
/// **Exchanges**, **Conversations**). Groups open expanded by default while preserving manual collapse/expand
/// toggling. No star trays, no group star buttons, no Settings, no Star FAB.
struct LanguageStarredView: View {
    let lang: Lang

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router

    @State private var activeTab: TabKey = .phrases
    @State private var sectionStates: [String: SectionDisplayState] = [:]

    /// Web's virtual deck id; the breakdown finds no stored phrasebook for it (read-only).
    private var virtualDeckId: String { "lang:\(lang.rawValue)" }

    var body: some View {
        let data = library.graph.starredByLang(lang)
        let tabs = getLanguageStarredTabs(entries: data.entries, groups: data.groups)
        let resolvedTabKey = resolveTab(tabs, requested: activeTab)
        let currentTab = tabs.first { $0.key == resolvedTabKey } ?? tabs[0]
        let topics = getTopics(entries: data.entries, groups: data.groups)

        PhrasebookReaderFrame(
            title: "Starred cards",
            lang: lang,
            illustration: nil,
            tabs: tabs,
            activeTab: resolvedTabKey,
            onSelectTab: { next in
                TTSService.shared.stop()
                activeTab = next
            },
            onLibrary: { router.openLanguageBrowse(lang) },
            onSettings: nil
        ) {
            PhrasebookTabContentView(
                tab: currentTab,
                topics: topics,
                deckId: virtualDeckId,
                lang: lang,
                readingDisplay: .reading,
                readOnly: true,
                sectionState: { section, index in
                    stateFor(tab: currentTab.key, section: section, index: index)
                },
                onToggleSection: { section, index in
                    toggleSection(tab: currentTab.key, section: section, index: index)
                },
                onExpandSection: { section in
                    sectionStates["\(currentTab.key.rawValue)|\(section.key)"] = .expanded
                }
            )
            .padding(.bottom, 48)
        }
        .environment(\.phrasebookPalette, Theme.defaultPhrasebookPalette)
    }

    private func stateFor(tab: TabKey, section: DeckTabSection, index: Int) -> SectionDisplayState {
        if let stored = sectionStates["\(tab.rawValue)|\(section.key)"] { return stored }
        return .expanded
    }

    private func toggleSection(tab: TabKey, section: DeckTabSection, index: Int) {
        let key = "\(tab.rawValue)|\(section.key)"
        let current = stateFor(tab: tab, section: section, index: index)
        sectionStates[key] = current == .expanded ? .collapsed : .expanded
    }
}
