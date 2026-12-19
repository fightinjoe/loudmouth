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
    @State private var showPrivacyNotice = false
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

                Picker("Card order", selection: binding(deck.order, DeckUpdate.order)) {
                    ForEach(DeckOrder.allCases, id: \.self) { Text(Self.orderLabel($0)).tag($0) }
                }
                Picker("Reading", selection: binding(deck.readingDisplay, DeckUpdate.readingDisplay)) {
                    ForEach(ReadingDisplay.allCases, id: \.self) { Text(Self.readingLabel($0)).tag($0) }
                }

                Button("Reorder cards") {
                    router.enterReorderMode()
                }
                .foregroundStyle(Theme.textBody)

                Button("Export JSON") { router.present(.jsonExport(deckId: deckId)) }
                    .foregroundStyle(Theme.textBody)
            }

            Section("About") {
                Button("Privacy notice") { showPrivacyNotice = true }
                    .foregroundStyle(Theme.textBody)
            }

            Section("Danger zone") {
                Button("Delete phrasebook", role: .destructive) { isConfirmingDelete = true }
                    .foregroundStyle(Theme.danger)
            }
        }
        .pickerStyle(.menu)
        .tint(Theme.accent)
        .sheet(isPresented: $showPrivacyNotice) {
            PrivacyNoticeView()
        }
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

/// Native in-app privacy notice sheet mirroring `web/app/public/privacy.html`.
private struct PrivacyNoticeView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 14) {
                    Text("HatchPhrase privacy notice")
                        .font(Theme.headingFont(size: 26, weight: .semibold))
                        .foregroundStyle(Theme.textBody)
                    Text("Last updated: 10 December 2026.")
                        .font(PhrasebookStyle.body(14))
                        .foregroundStyle(Theme.fgCaption)
                    Text("This notice applies to people using HatchPhrase from 13 December 2026. Questions: help@hatchphrase.app.")
                        .font(PhrasebookStyle.body(16))

                    section("The short version")
                    Text("Your phrasebooks are saved on your device. To make them, the app sends what you enter in the app to our server and to third-party AI services, which generate the phrasebook off your device. Generation uses only data and interactions from within the app. Apart from that, only the technical data described below leaves your device. If you lose the device or remove the app, your phrasebooks are lost too.")
                        .font(PhrasebookStyle.body(16))

                    section("Stopping misuse")
                    Text("Making phrasebooks costs money, so we limit how much each person can make. The first time you make a phrasebook, the app creates an anonymous ID on your device. There is no account, name or email. Apple App Attest confirms that requests come from the app on a genuine device. We keep usage counts linked to a scrambled form of the anonymous ID, and delete them within about two months.")
                        .font(PhrasebookStyle.body(16))

                    section("AI services")
                    Text("The AI services we use do not train their models on what you send. One of them may keep a request that its automated safety checks flag, for up to 90 days, to investigate misuse.")
                        .font(PhrasebookStyle.body(16))

                    section("Technical data")
                    Text("Like most apps backed by a server, our hosting and servers record your IP address and request details when you make a phrasebook. These records are kept for a limited time to run and protect the service.")
                        .font(PhrasebookStyle.body(16))

                    section("Your choices")
                    Text("You can read and review your phrasebooks without sending anything. To delete your phrasebooks and the anonymous ID from your device, remove the app from your device. We delete the unused anonymous ID from our systems after 30 days. For anything else, write to help@hatchphrase.app.")
                        .font(PhrasebookStyle.body(16))

                    section("Changes")
                    Text("If this notice changes, the date at the top changes.")
                        .font(PhrasebookStyle.body(16))
                }
                .foregroundStyle(Theme.textBody)
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.textbookPaper.ignoresSafeArea())
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .tint(Theme.accent)
    }

    private func section(_ title: String) -> some View {
        Text(title)
            .font(PhrasebookStyle.body(18, weight: .semibold))
            .padding(.top, 10)
    }
}
