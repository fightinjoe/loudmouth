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

    private struct ImageBody: Encodable {
        let prompt: String
        let outputFormat = "png"

        enum CodingKeys: String, CodingKey {
            case prompt
            case outputFormat = "output_format"
        }
    }

    private struct TitleBody: Encodable {
        let seed: String
    }

    static func context(seed: String, language: Lang, ability: Ability?) async throws -> ContextResponse {
        let value = try await post("/context", ContextBody(seed: seed, language: language, ability: ability))
        return try validated { try validateContextResult(value) }
    }

    static func title(seed: String) async throws -> String {
        let value = try await post("/phrasebook-title", TitleBody(seed: seed))
        return try validated { try validatePhrasebookTitleResponse(value) }
    }

    /// Rejects a response whose topics are not exactly the submitted checklist, in order.
    static func phrasebook(
        seed: String, language: Lang, ability: Ability, answers: [String: String], checklist: [String]
    ) async throws -> PhrasebookResponse {
        let body = PhrasebookBody(seed: seed, language: language, ability: ability, answers: answers, checklist: checklist)
        let value = try await post("/phrasebook", body)
        let result = try validated { try validatePhrasebookResponse(value) }
        guard result.groups.map(\.title) == checklist else { throw topicsMismatch }
        return result
    }

    static func image(prompt: String) async throws -> PhrasebookImage {
        let value = try await post("/phrasebook-image", ImageBody(prompt: prompt))
        return try validated { try validatePhrasebookImageResponse(value) }
    }

    static func breakdown(_ request: BreakdownRequest) async throws -> BreakdownResponse {
        let checked: BreakdownRequest
        do {
            checked = try validateBreakdownRequest(request)
        } catch {
            throw breakdownUnsupported
        }
        let value = try await post("/phrase-breakdown", checked)
        return try validated { try validateBreakdownResponse(value, request: checked) }
    }

    private static func post(_ path: String, _ body: some Encodable) async throws -> JSONValue {
        let data = try await APIClient.shared.post(path: path, body: try JSONEncoder().encode(body))
        do {
            return try JSONValue.parse(data)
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
