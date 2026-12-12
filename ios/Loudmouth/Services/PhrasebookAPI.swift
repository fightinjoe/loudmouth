import Foundation
import LoudmouthCore

/// Typed phrasebook endpoints (port of `web/app/src/js/phrasebook-api.ts`). Every request goes through
/// `APIClient`; every response is validated by the Core schema validators before use.
/// Cancel the calling `Task` to abort a request.
enum PhrasebookAPI {
    private static let responseUncertain = APIClientError(
        message: "The generation response could not be received. Generation may already have consumed allowance. Check your library before choosing to try again."
    )
    private static let responseInvalid = APIClientError(
        message: "The generation response was not valid. It may already have consumed allowance. Try again only when ready."
    )
    private static let topicsMismatch = APIClientError(
        message: "Phrasebook topics do not match the requested checklist."
    )
    private static let breakdownUnsupported = APIClientError(
        message: "This phrase cannot be broken down. Review the phrase or update the app."
    )

    private struct ContextBody: Encodable {
        let seed: String
        let language: Lang
        let ability: Ability?
    }

    private struct PhrasebookBody: Encodable {
        let seed: String
        let language: Lang
        let ability: Ability
        let answers: [String: String]
        let checklist: [String]
    }

    private struct TitleBody: Encodable {
        let seed: String
    }

    static func context(seed: String, language: Lang, ability: Ability?) async throws -> ContextResponse {
        let (value, _) = try await post("/context", ContextBody(seed: seed, language: language, ability: ability))
        return try validated { try validateContextResult(value) }
    }

    static func topics(_ request: TopicsRequest) async throws -> TopicsResponse {
        let checked: TopicsRequest
        do {
            checked = try validateTopicsRequest(request)
        } catch {
            throw APIClientError(message: "This generation request is not supported. Review the input or update the app.")
        }
        let (value, _) = try await post("/topics", checked)
        return try validated { try validateTopicsResponse(value) }
    }

    static func title(seed: String) async throws -> String {
        let (value, _) = try await post("/phrasebook-title", TitleBody(seed: seed))
        return try validated { try validatePhrasebookTitleResponse(value) }
    }

    /// Rejects a response whose topics are not exactly the submitted trimmed checklist, in order.
    static func phrasebook(
        seed: String, language: Lang, ability: Ability, answers: [String: String], checklist: [String]
    ) async throws -> PhrasebookResponse {
        let expected = checklist.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let body = PhrasebookBody(seed: seed, language: language, ability: ability, answers: answers, checklist: expected)
        let (value, _) = try await post("/phrasebook", body)
        let result = try validated { try validatePhrasebookResponse(value) }
        guard result.groups.count == expected.count,
              zip(result.groups.map(\.title), expected).allSatisfy({ $0.utf16.elementsEqual($1.utf16) }) else {
            throw topicsMismatch
        }
        return result
    }

    /// Requests the stamp sheet for the `/context` artwork plan's subjects.
    static func image(stamps: [StampSubject], token: String? = nil) async throws -> StampArtwork {
        let checked: PhrasebookImageRequest
        do {
            checked = try validatePhrasebookImageRequest(PhrasebookImageRequest(stamps: stamps, token: token))
        } catch {
            throw responseInvalid
        }
        let (value, _) = try await post("/phrasebook-image", checked)
        return try validated { try validatePhrasebookImageResponse(value) }.artwork
    }

    static func breakdown(_ request: BreakdownRequest) async throws -> (response: BreakdownResponse, rawJSON: Data) {
        let checked: BreakdownRequest
        do {
            checked = try validateBreakdownRequest(request)
        } catch {
            throw breakdownUnsupported
        }
        let (value, rawData) = try await post("/phrase-breakdown", checked)
        let validatedResponse = try validated { try validateBreakdownResponse(value, request: checked) }
        return (validatedResponse, rawData)
    }

    private static func post(_ path: String, _ body: some Encodable) async throws -> (JSONValue, Data) {
        let data = try await APIClient.shared.post(path: path, body: try JSONEncoder().encode(body))
        do {
            return (try JSONValue.parse(data), data)
        } catch {
            throw responseUncertain
        }
    }

    /// Raw validator messages and response bodies are never surfaced.
    private static func validated<T>(_ validate: () throws -> T) throws -> T {
        do {
            return try validate()
        } catch {
            throw responseInvalid
        }
    }
}
