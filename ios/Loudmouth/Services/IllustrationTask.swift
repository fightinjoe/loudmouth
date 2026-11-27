import Foundation
import LoudmouthCore

/// One seed-based illustration request (port of `web/app/src/js/phrasebook-illustration.ts`), owned by
/// its creation context until an atomic text commit binds it to a phrasebook. The request keeps running
/// after the creation view goes away; only `cancel()` before binding stops it.
@MainActor final class IllustrationTask {
    private let requestId: String
    private let prompt: String
    private let library: LibraryModel
    private var illustration: DeckIllustration
    private var boundDeckId: String?
    private var cancelled = false
    private var request: Task<Void, Never>?

    init(prompt: String, library: LibraryModel) {
        let requestId = UUID().uuidString.lowercased()
        self.requestId = requestId
        self.prompt = prompt
        self.library = library
        illustration = DeckIllustration(requestId: requestId, prompt: prompt, state: .pending)
        request = Task {
            let state: DeckIllustration.State
            do {
                state = .ready(try await PhrasebookAPI.image(prompt: prompt))
            } catch {
                state = .failed
            }
            if self.cancelled { return }
            self.illustration = DeckIllustration(requestId: requestId, prompt: prompt, state: state)
            await self.persist()
        }
    }

    func snapshot() -> DeckIllustration {
        illustration
    }

    func bind(deckId: String) async throws {
        if cancelled { return }
        if let boundDeckId, boundDeckId != deckId {
            throw IllustrationTaskError(message: "Illustration already belongs to another phrasebook.")
        }
        boundDeckId = deckId
        // Only an already-settled result is persisted here; a pending one persists when it settles.
        await persist()
    }

    func cancel() {
        if boundDeckId != nil || cancelled { return }
        cancelled = true
        request?.cancel()
        illustration = DeckIllustration(requestId: requestId, prompt: prompt, state: .failed)
    }

    private func persist() async {
        guard let deckId = boundDeckId, !cancelled, illustration.state != .pending else { return }
        // An image-storage failure must not undo or hide a successful text commit. Pending state is
        // marked failed on the next launch, never restarted as paid work.
        _ = try? await library.setDeckIllustration(deckId: deckId, requestId: requestId, next: illustration)
    }
}

struct IllustrationTaskError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
