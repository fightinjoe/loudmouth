import Foundation
import LoudmouthCore

/// One seed-based stamp artwork request (port of `web/app/src/js/phrasebook-illustration.ts`), owned by
/// its creation context until an atomic text commit binds it to a phrasebook. The request keeps running
/// after the creation view goes away; only `cancel()` before binding stops it.
@MainActor final class IllustrationTask {
    private let requestId: String
    private let library: LibraryModel
    private var illustration: StampIllustration
    private var boundDeckId: String?
    private var cancelled = false
    private var request: Task<Void, Never>?

    init(artwork: ContextArtwork, library: LibraryModel) {
        let requestId = UUID().uuidString.lowercased()
        self.requestId = requestId
        self.library = library
        illustration = StampIllustration(requestId: requestId, color: artwork.color, stamps: artwork.stamps, state: .pending)
        request = Task {
            let state: IllustrationState<StampArtwork>
            do {
                state = .ready(try await PhrasebookAPI.image(stamps: artwork.stamps, token: artwork.token))
            } catch {
                state = .failed
            }
            if self.cancelled { return }
            self.illustration.state = state
            await self.persist()
        }
    }

    func snapshot() -> DeckIllustration {
        .stamps(illustration)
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
        illustration.state = .failed
    }

    private func persist() async {
        guard let deckId = boundDeckId, !cancelled, illustration.state != .pending else { return }
        // An image-storage failure must not undo or hide a successful text commit. Pending state is
        // marked failed on the next launch, never restarted as paid work.
        _ = try? await library.setDeckIllustration(deckId: deckId, requestId: requestId, next: .stamps(illustration))
    }
}

struct IllustrationTaskError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
