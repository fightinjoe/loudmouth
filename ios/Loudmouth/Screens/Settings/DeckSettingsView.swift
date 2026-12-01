import SwiftUI
import LoudmouthCore

/// Settings action pane for a persisted phrasebook (port of `web/app/src/components/deck-settings.ts`).
struct DeckSettingsView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    @State private var renameDraft = ""
    @State private var isRenaming = false
    @State private var isConfirmingDelete = false
    @State private var failure: String?

    var body: some View {
        Group {
            if let deck = library.graph.deck(id: deckId) {
                form(deck)
            } else {
                // The deck was just deleted; RootView dismisses this pane.
                Color.clear
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func form(_ deck: Deck) -> some View {
        Form {
            Section("General") {
                Button {
                    renameDraft = deck.name
                    isRenaming = true
                } label: {
                    LabeledContent("Name") {
                        Text(verbatim: deck.name).foregroundStyle(Theme.textBody)
                    }
                }
                .foregroundStyle(Theme.textBody)

                Picker("Card template", selection: binding(deck.mode, DeckUpdate.mode)) {
                    ForEach(DeckMode.allCases, id: \.self) { Text(Self.modeLabel($0)).tag($0) }
                }
                Picker("Card order", selection: binding(deck.order, DeckUpdate.order)) {
                    ForEach(DeckOrder.allCases, id: \.self) { Text(Self.orderLabel($0)).tag($0) }
                }
                Picker("Reading", selection: binding(deck.readingDisplay, DeckUpdate.readingDisplay)) {
                    ForEach(ReadingDisplay.allCases, id: \.self) { Text(Self.readingLabel($0)).tag($0) }
                }

                Button("Export JSON") { router.present(.jsonExport(deckId: deckId)) }
                    .foregroundStyle(Theme.textBody)
            }

            Section("Danger zone") {
                Button("Delete phrasebook", role: .destructive) { isConfirmingDelete = true }
                    .foregroundStyle(Theme.danger)
            }
        }
        .pickerStyle(.menu)
        .tint(Theme.accent)
        .alert("Rename phrasebook", isPresented: $isRenaming) {
            TextField("Name", text: $renameDraft)
            Button("Cancel", role: .cancel) {}
            Button("OK") { rename(deck) }
        }
        .alert("Delete \"\(deck.name)\"?" as String, isPresented: $isConfirmingDelete) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { delete() }
        } message: {
            Text("The phrasebook will be removed, but saved cards will remain in your library.")
        }
        .alert(failure ?? "", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }

    /// A picker binding that persists the choice; the graph refresh moves the selection.
    private func binding<Value: Hashable>(_ current: Value, _ update: @escaping (Value) -> DeckUpdate) -> Binding<Value> {
        Binding {
            current
        } set: { next in
            guard next != current else { return }
            perform { try await library.updateDeck(id: deckId, update(next)) }
        }
    }

    private func rename(_ deck: Deck) {
        let name = renameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != deck.name else { return }
        perform { try await library.updateDeck(id: deckId, .name(name)) }
    }

    private func delete() {
        perform {
            try await library.deleteDeck(id: deckId)
            router.content = nil
            router.dismissAction()
            router.revealNavigation()
        }
    }

    private func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await operation()
            } catch {
                failure = error.localizedDescription
            }
        }
    }

    // Labels from web `MODE_LABELS`, `ORDER_LABELS`, `READING_DISPLAY_LABELS`.
    private static func modeLabel(_ mode: DeckMode) -> String {
        switch mode {
        case .study: "Study"
        case .review: "Review"
        case .reverse: "Reverse"
        }
    }

    private static func orderLabel(_ order: DeckOrder) -> String {
        switch order {
        case .standard: "Default"
        case .random: "Random"
        case .reverse: "Reverse"
        }
    }

    private static func readingLabel(_ display: ReadingDisplay) -> String {
        switch display {
        case .reading: "Native"
        case .romanization: "Romanized"
        }
    }
}
