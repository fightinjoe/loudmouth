import SwiftUI
import LoudmouthCore
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// JSON export action pane (port of `web/app/src/components/json-panel.ts`): the phrasebook's
/// unique cards as a validated CardBatch v2, with Copy and Share.
struct JSONExportView: View {
    let deckId: String

    @Environment(LibraryModel.self) private var library
    @Environment(PaneRouter.self) private var router
    /// Built once when the pane opens, like web's `toImportJson` snapshot.
    @State private var export: Result<String, Error>?
    @State private var copyLabel = "Copy"
    @State private var copyReset: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            content
                .background(Theme.bgPrimary.ignoresSafeArea())
                .navigationTitle(Text(verbatim: library.graph.deck(id: deckId)?.name ?? ""))
                #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Done") { router.dismissAction() }
                    }
                    if case let .success(json) = export {
                        ToolbarItemGroup(placement: .primaryAction) {
                            ShareLink(item: json)
                            Button(copyLabel) { copy(json) }
                        }
                    }
                }
        }
        .tint(Theme.accent)
        .onAppear {
            guard export == nil else { return }
            export = Result { try cardBatchJSON(library.graph.entries(deckId: deckId)) }
        }
        .onDisappear { copyReset?.cancel() }
    }

    @ViewBuilder
    private var content: some View {
        switch export {
        case let .success(json):
            ScrollView(.vertical) {
                Text(verbatim: json)
                    .font(.system(size: 14, design: .monospaced))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.textBody)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
            }
            .background(Theme.bgSurface, in: RoundedRectangle(cornerRadius: Theme.radiusSm))
            .padding(16)
        case let .failure(error):
            Text(verbatim: error.localizedDescription)
                .foregroundStyle(Theme.danger)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(16)
        case nil:
            Color.clear
        }
    }

    private func copy(_ json: String) {
        #if canImport(UIKit)
        UIPasteboard.general.string = json
        #elseif canImport(AppKit)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(json, forType: .string)
        #endif
        copyLabel = "Copied!"
        copyReset?.cancel()
        copyReset = Task {
            try? await Task.sleep(for: .milliseconds(1500))
            guard !Task.isCancelled else { return }
            copyLabel = "Copy"
        }
    }
}

/// Web `toImportJson`: one candidate per unique card (first occurrence order); Word cards carry their
/// deduplicated Evidence. The batch is validated before it is shown.
func cardBatchJSON(_ entries: [LibraryEntry]) throws -> String {
    var order: [String] = []
    var candidates: [String: Candidate] = [:]
    for entry in entries {
        let key = cardIdentity(entry.card)
        var candidate = candidates[key] ?? Candidate(card: entry.card)
        if candidates[key] == nil { order.append(key) }
        if entry.card.type == .word && !entry.sources.isEmpty {
            // Map semantics: a repeated identity keeps its first position and takes the latest value.
            var sources = candidate.sources ?? []
            var positions: [String: Int] = [:]
            for (index, source) in sources.enumerated() { positions[evidenceIdentity(source)] = index }
            for source in entry.sources {
                let identity = evidenceIdentity(source)
                if let index = positions[identity] {
                    sources[index] = source
                } else {
                    positions[identity] = sources.count
                    sources.append(source)
                }
            }
            candidate.sources = sources
        }
        candidates[key] = candidate
    }
    let batch = try validateCardBatch(JSONValue(encoding: CardBatch(cards: order.compactMap { candidates[$0] })))
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    return String(decoding: try encoder.encode(batch), as: UTF8.self)
}
