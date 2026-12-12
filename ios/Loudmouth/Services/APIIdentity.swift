import Foundation
import DeviceCheck
import FirebaseCore
import FirebaseAuth
import FirebaseAppCheck

struct APIConfiguration: Sendable {
    enum Mode: Sendable {
        #if DEBUG
        /// Unprotected local dev API (`PROTECTION_ENV=local`, e.g. `http://127.0.0.1:3001` or LAN IP).
        /// Compiled out of Release builds.
        case local
        #endif
        case protected(
            projectID: String,
            appID: String,
            apiKey: String,
            senderID: String,
            bundleID: String,
            useDebugProvider: Bool
        )
    }

    let baseURL: URL
    let mode: Mode

    var isLocal: Bool {
        #if DEBUG
        if case .local = mode { return true }
        #endif
        return false
    }

    static func load() throws -> APIConfiguration {
        func optionalValue(_ key: String) -> String? {
            guard let text = Bundle.main.object(forInfoDictionaryKey: key) as? String,
                  !text.isEmpty, !text.contains("$("),
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines) else {
                return nil
            }
            return text
        }
        func value(_ key: String) throws -> String {
            guard let text = optionalValue(key) else {
                throw APIClientError.configuration
            }
            return text
        }

        let process = ProcessInfo.processInfo.environment

        #if DEBUG
        if let localConfig = try loadLocalDebugConfiguration(optionalValue: optionalValue, process: process) {
            return localConfig
        }
        #endif

        let environment = try value("LoudmouthProtectionEnvironment")
        let bundleID = try value("LoudmouthFirebaseBundleID")
        let projectID = try value("LoudmouthFirebaseProjectID")
        let senderID = try value("LoudmouthFirebaseSenderID")
        let appID = try value("LoudmouthFirebaseAppID")
        let apiKey = try value("LoudmouthFirebaseAPIKey")
        let urlString = try value("LoudmouthAPIURL")
        let debugRequested = (Bundle.main.object(forInfoDictionaryKey: "LoudmouthAppCheckDebug") as? String) == "YES"
        guard ["staging", "production"].contains(environment),
              Bundle.main.bundleIdentifier == bundleID,
              projectID.range(of: "^[a-z][a-z0-9-]{4,28}[a-z0-9]$", options: .regularExpression) != nil,
              !projectID.hasPrefix("demo-"),
              senderID.range(of: "^[0-9]+$", options: .regularExpression) != nil,
              appID.range(of: "^1:\(senderID):ios:[a-fA-F0-9]+$", options: .regularExpression) != nil,
              apiKey.range(of: "^AIza[A-Za-z0-9_-]{35}$", options: .regularExpression) != nil,
              let components = URLComponents(string: urlString),
              components.scheme == "https", let host = components.host, !host.isEmpty,
              host != "localhost", !host.hasSuffix(".localhost"),
              !host.contains(":"), host != "127.0.0.1", host != "0.0.0.0",
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/",
              let url = components.url else { throw APIClientError.configuration }
        // Staging must use a separately registered app, never the production bundle.
        guard (environment == "production") == (bundleID == "com.fightinjoe.Loudmouth") else {
            throw APIClientError.configuration
        }
        guard process["FIREBASE_AUTH_EMULATOR_HOST"] == nil,
              process["FIRESTORE_EMULATOR_HOST"] == nil,
              environment != "production" || process["FIRAAppCheckDebugToken"] == nil else {
            throw APIClientError.configuration
        }
        #if DEBUG
        let useDebugProvider = debugRequested && environment == "staging"
        guard !debugRequested || useDebugProvider else { throw APIClientError.configuration }
        #else
        let useDebugProvider = false
        guard !debugRequested, process["FIRAAppCheckDebugToken"] == nil else {
            throw APIClientError.configuration
        }
        #endif
        return APIConfiguration(
            baseURL: url,
            mode: .protected(
                projectID: projectID,
                appID: appID,
                apiKey: apiKey,
                senderID: senderID,
                bundleID: bundleID,
                useDebugProvider: useDebugProvider
            )
        )
    }

    #if DEBUG
    /// Resolves a DEBUG-only local API target (`PROTECTION_ENV=local`, matching web `getApiConfiguration`).
    /// Accepts either the `LOUDMOUTH_LOCAL_API_URL` launch environment variable, or `LoudmouthAPIURL`
    /// with `LoudmouthProtectionEnvironment == "local"` (or empty Firebase keys and a local host).
    private static func loadLocalDebugConfiguration(
        optionalValue: (String) -> String?,
        process: [String: String]
    ) throws -> APIConfiguration? {
        let firebaseKeys = [
            "LoudmouthFirebaseBundleID",
            "LoudmouthFirebaseProjectID",
            "LoudmouthFirebaseSenderID",
            "LoudmouthFirebaseAppID",
            "LoudmouthFirebaseAPIKey",
        ]
        let hasAnyFirebaseKey = firebaseKeys.contains { optionalValue($0) != nil }

        if let envURL = process["LOUDMOUTH_LOCAL_API_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envURL.isEmpty {
            return APIConfiguration(baseURL: try validatedLocalURL(envURL), mode: .local)
        }

        let environment = optionalValue("LoudmouthProtectionEnvironment")
        if environment == "local" {
            guard !hasAnyFirebaseKey, let urlString = optionalValue("LoudmouthAPIURL") else {
                throw APIClientError.configuration
            }
            return APIConfiguration(baseURL: try validatedLocalURL(urlString), mode: .local)
        }

        if !hasAnyFirebaseKey, let urlString = optionalValue("LoudmouthAPIURL"),
           let components = URLComponents(string: urlString),
           let host = components.host, isLocalHost(host) {
            return APIConfiguration(baseURL: try validatedLocalURL(urlString), mode: .local)
        }

        return nil
    }

    private static func validatedLocalURL(_ raw: String) throws -> URL {
        guard let components = URLComponents(string: raw),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host, !host.isEmpty,
              isLocalHost(host),
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/",
              let url = components.url else {
            throw APIClientError.configuration
        }
        return url
    }

    /// True for loopback, Bonjour/mDNS `.local`, `.localhost`, `.internal`, unqualified names,
    /// IPv6 literals (e.g. `::1`), and RFC1918 / loopback / link-local IPv4 addresses.
    private static func isLocalHost(_ rawHost: String) -> Bool {
        var host = rawHost.lowercased()
        while host.hasSuffix(".") { host.removeLast() }
        if host.isEmpty { return false }
        if !host.contains(".") || host == "localhost" || host.hasSuffix(".localhost")
            || host.hasSuffix(".local") || host.hasSuffix(".internal") || host.contains(":") {
            return true
        }
        let octets = host.split(separator: ".").compactMap { UInt8($0) }
        guard octets.count == 4, octets.map(String.init).joined(separator: ".") == host else {
            return false
        }
        switch (octets[0], octets[1]) {
        case (127, _), (10, _), (192, 168), (169, 254):
            return true
        case (172, 16...31):
            return true
        default:
            return false
        }
    }
    #endif
}

private final class StrictAppAttestProviderFactory: NSObject, AppCheckProviderFactory {
    func createProvider(with app: FirebaseApp) -> AppCheckProvider? {
        guard DCAppAttestService.shared.isSupported else { return nil }
        return AppAttestProvider(app: app)
    }
}

struct APICredentials: Sendable {
    let identityToken: String
    let appCheckToken: String
}

actor APIIdentity {
    static let shared = APIIdentity()
    private static let hangResetSeconds: TimeInterval = 45
    @MainActor private static var configuration: APIConfiguration?
    private var acquisition: (id: UUID, startedAt: Date, task: Task<APICredentials, Error>)?
    private var forceRefresh = false

    @MainActor static func configureAtStartup() {
        guard configuration == nil, let config = try? APIConfiguration.load() else { return }
        switch config.mode {
        #if DEBUG
        case .local:
            // Local dev API runs with PROTECTION_ENV=local and needs no Firebase credentials.
            configuration = config
            return
        #endif
        case let .protected(projectID, appID, apiKey, senderID, bundleID, useDebugProvider):
            guard FirebaseApp.app() == nil else { return }
            #if DEBUG
            if useDebugProvider {
                AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
            } else {
                AppCheck.setAppCheckProviderFactory(StrictAppAttestProviderFactory())
            }
            #else
            AppCheck.setAppCheckProviderFactory(StrictAppAttestProviderFactory())
            #endif
            let options = FirebaseOptions(googleAppID: appID, gcmSenderID: senderID)
            options.apiKey = apiKey
            options.projectID = projectID
            options.bundleID = bundleID
            FirebaseApp.configure(options: options)
            configuration = config
        }
    }

    func credentials() async throws -> APICredentials {
        try Task.checkCancellation()
        guard let config = await Self.configuration else { throw APIClientError.configuration }
        guard case let .protected(_, _, _, _, _, useDebugProvider) = config.mode else {
            throw APIClientError.configuration
        }
        guard useDebugProvider || DCAppAttestService.shared.isSupported else {
            throw APIClientError.unsupportedDevice
        }
        let pending: (id: UUID, startedAt: Date, task: Task<APICredentials, Error>)
        if let acquisition, Date().timeIntervalSince(acquisition.startedAt) < Self.hangResetSeconds {
            pending = acquisition
        } else {
            let id = UUID()
            let refresh = forceRefresh
            forceRefresh = false
            let task = Task<APICredentials, Error> {
                do {
                    let auth = Auth.auth()
                    // Firebase serializes persisted-user loading before this synchronous getter.
                    let identity: String
                    if let current = auth.currentUser {
                        do {
                            identity = try await current.getIDToken(forcingRefresh: refresh)
                        } catch let error as NSError where error.domain == AuthErrorDomain
                            && error.code == AuthErrorCode.userTokenExpired.rawValue {
                            // Persisted anonymous user was deleted or expired; create a fresh one.
                            let freshUser = try await auth.signInAnonymously().user
                            identity = try await freshUser.getIDToken(forcingRefresh: true)
                        }
                    } else {
                        let user = try await auth.signInAnonymously().user
                        identity = try await user.getIDToken(forcingRefresh: refresh)
                    }
                    let appCheck = AppCheck.appCheck()
                    let evidence = try await appCheck.token(forcingRefresh: refresh)
                    return APICredentials(identityToken: identity, appCheckToken: evidence.token)
                } catch {
                    throw APIClientError.verification
                }
            }
            pending = (id, Date(), task)
            acquisition = pending
            // Clear when SDK work actually ends, not when one caller stops waiting.
            Task {
                _ = await task.result
                self.finished(id)
            }
        }
        return try await Self.waitForCredentials(pending.task)
    }

    private func finished(_ id: UUID) {
        if acquisition?.id == id { acquisition = nil }
    }

    func invalidateCredentials() {
        // Refresh on the next explicit action; never sign out or replay the paid POST.
        forceRefresh = true
    }

    private static func waitForCredentials(_ task: Task<APICredentials, Error>) async throws -> APICredentials {
        let waiter = CredentialWaiter()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                waiter.install(continuation)
                Task { waiter.finish(await task.result) }
                DispatchQueue.global().asyncAfter(deadline: .now() + 15) {
                    waiter.finish(.failure(APIClientError.verification))
                }
            }
        } onCancel: {
            waiter.finish(.failure(CancellationError()))
        }
    }
}

/// Cancellation/timeout stop a caller's wait without cancelling another caller's sign-in.
private final class CredentialWaiter: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<APICredentials, Error>?
    private var result: Result<APICredentials, Error>?

    func install(_ continuation: CheckedContinuation<APICredentials, Error>) {
        lock.lock()
        if let result {
            lock.unlock()
            continuation.resume(with: result)
        } else {
            self.continuation = continuation
            lock.unlock()
        }
    }

    func finish(_ result: Result<APICredentials, Error>) {
        lock.lock()
        guard self.result == nil else { lock.unlock(); return }
        self.result = result
        let continuation = self.continuation
        self.continuation = nil
        lock.unlock()
        continuation?.resume(with: result)
    }
}
