import Foundation
import LoudmouthCore

/// Validated phrase breakdowns for the life of the app process, keyed by the canonical JSON of the exact
/// request (`breakdownCacheKey`). Only analysis content is cached; card IDs and stars are read from the
/// library each time. The web app keeps the same content in tab-scoped sessionStorage.
@MainActor final class BreakdownCache {
    static let shared = BreakdownCache()

    private var responses: [Data: BreakdownResponse] = [:]

    private init() {}

    func response(for key: Data) -> BreakdownResponse? {
        responses[key]
    }

    func store(_ response: BreakdownResponse, for key: Data) {
        responses[key] = response
    }
}
