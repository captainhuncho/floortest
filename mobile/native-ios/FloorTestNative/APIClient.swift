import Foundation

struct AppTokens: Codable, Equatable {
    let accessToken: String
    let refreshToken: String
    let expiresIn: Int
}

struct FloorTrack: Decodable, Identifiable, Equatable {
    let id: Int
    let title: String
    let artist: String
    let genre: String
    let bpm: Double?
    let duration: Double?
    let setsOk: Bool
    let createdAt: Double
    let sender: String
    let collection: String?
    let audio: String

    enum CodingKeys: String, CodingKey {
        case id, title, artist, genre, bpm, duration, sender, collection, audio, setsOk
        case createdAt = "created_at"
    }
}

enum FloorTestError: LocalizedError {
    case message(String)
    case signedOut
    case unsupportedResponse

    var errorDescription: String? {
        switch self {
        case .message(let message): message
        case .signedOut: "Your session ended. Sign in again."
        case .unsupportedResponse: "FloorTest returned an unexpected response."
        }
    }
}

private struct APIProblem: Decodable { let error: String? }

actor APIClient {
    static let shared = APIClient()
    private let session: URLSession
    private let baseURL: URL

    init(session: URLSession = .shared, baseURL: URL? = nil) {
        self.session = session
        self.baseURL = baseURL ?? URL(string: (Bundle.main.object(forInfoDictionaryKey: "FLOORTEST_API_BASE") as? String) ?? "https://floortest.app")!
    }

    func login(email: String, password: String, code: String?) async throws -> AppTokens {
        var body = ["email": email, "password": password, "device": "FloorTest native iPhone"]
        if let code, !code.isEmpty { body["code"] = code }
        return try await send("/api/v1/auth/login", method: "POST", body: body, token: nil)
    }

    /// A 401 here means the sign-in chain is over (expired, revoked or reused): the caller signs out.
    func refresh(_ refreshToken: String) async throws -> AppTokens {
        try await send("/api/v1/auth/refresh", method: "POST", body: ["refreshToken": refreshToken], token: nil, signedOutOn401: true)
    }

    /// Ends this phone's sign-in on the server (the refresh token stops working at once).
    func logout(refreshToken: String, token: String) async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/auth/logout", method: "POST", body: ["refreshToken": refreshToken], token: token, timeout: 10)
    }

    func queue(token: String) async throws -> [FloorTrack] {
        struct Queue: Decodable { let tracks: [FloorTrack] }
        let queue: Queue = try await send("/api/v1/queue", method: "GET", body: Optional<String>.none, token: token)
        return queue.tracks
    }

    func decide(trackID: Int, decision: String, token: String) async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/tracks/\(trackID)/decision", method: "POST", body: ["decision": decision], token: token)
    }

    func audioURL(trackID: Int, token: String) async throws -> URL {
        struct Link: Decodable { let url: URL }
        let link: Link = try await send("/api/v1/tracks/\(trackID)/audio", method: "GET", body: Optional<String>.none, token: token)
        return link.url
    }

    func reportListen(trackID: Int, event: String, token: String) async throws -> Bool {
        struct Result: Decodable { let first: Bool }
        let result: Result = try await send(
            "/api/v1/tracks/\(trackID)/listened",
            method: "POST",
            body: ["event": event],
            token: token
        )
        return result.first
    }

    private func send<Response: Decodable, Body: Encodable>(
        _ path: String,
        method: String,
        body: Body?,
        token: String?,
        signedOutOn401: Bool? = nil,
        timeout: TimeInterval = 30
    ) async throws -> Response {
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw FloorTestError.unsupportedResponse }
        if http.statusCode == 401, signedOutOn401 ?? (token != nil) { throw FloorTestError.signedOut }
        guard (200..<300).contains(http.statusCode) else {
            throw FloorTestError.message((try? JSONDecoder().decode(APIProblem.self, from: data).error) ?? "FloorTest could not complete that request.")
        }
        do { return try JSONDecoder().decode(Response.self, from: data) }
        catch { throw FloorTestError.unsupportedResponse }
    }
}

/// Where the sign-in is kept between launches (the Keychain in the app, memory in tests).
protocol TokenStore: Sendable {
    func save(_ tokens: AppTokens) throws
    func load() throws -> AppTokens?
    func clear()
}

/// The phone's sign-in. Only one refresh is ever in flight: the server treats a refresh token sent twice as stolen
/// and ends the whole sign-in, so callers that hit a 401 together all wait on the same refresh.
actor SessionCore {
    private let api: APIClient
    private let store: TokenStore
    private(set) var tokens: AppTokens?
    private var refreshing: Task<AppTokens, Error>?
    /// Bumped on every sign-in and sign-out, so a refresh that finishes afterwards can't bring an old sign-in back.
    private var generation = 0

    init(api: APIClient, store: TokenStore) {
        self.api = api
        self.store = store
    }

    var isSignedIn: Bool { tokens != nil }

    /// Picks up the saved sign-in. Offline or a server error keeps it; only a refused refresh signs out.
    func restore() async {
        guard tokens == nil else { return }
        let saved: AppTokens?
        do { saved = try store.load() } catch { store.clear(); return }
        guard let saved else { return }
        tokens = saved
        _ = try? await refreshOnce(from: saved)
    }

    func signIn(email: String, password: String, code: String?) async throws {
        generation += 1
        refreshing = nil
        let fresh = try await api.login(email: email, password: password, code: code)
        try store.save(fresh)
        tokens = fresh
    }

    /// Runs a call with the access token; on a 401 it refreshes once (shared) and tries again.
    func access<T: Sendable>(_ operation: @Sendable (String) async throws -> T) async throws -> T {
        guard let current = tokens else { throw FloorTestError.signedOut }
        do { return try await operation(current.accessToken) }
        catch FloorTestError.signedOut {
            let fresh = try await refreshOnce(from: current)
            return try await operation(fresh.accessToken)
        }
    }

    /// Clears the sign-in on this phone straight away, then ends it on the server.
    /// Returns false when the server couldn't be told (offline): the old sign-in then lapses when it expires.
    func signOut() async -> Bool {
        guard var last = tokens else { return true }
        if let pending = refreshing, let fresh = try? await pending.value { last = fresh }
        clearLocal()
        do {
            try await api.logout(refreshToken: last.refreshToken, token: last.accessToken)
            return true
        } catch FloorTestError.signedOut {
            // The access token expired: refresh once with the last refresh token, then sign that out.
            do {
                let fresh = try await api.refresh(last.refreshToken)
                try await api.logout(refreshToken: fresh.refreshToken, token: fresh.accessToken)
                return true
            } catch FloorTestError.signedOut {
                return true // the server had already ended this sign-in
            } catch {
                return false
            }
        } catch {
            return false
        }
    }

    private func refreshOnce(from used: AppTokens) async throws -> AppTokens {
        guard let current = tokens else { throw FloorTestError.signedOut }
        if current.accessToken != used.accessToken { return current } // someone else already refreshed
        if let pending = refreshing { return try await pending.value }
        let started = generation
        let task = Task { [api] in try await api.refresh(used.refreshToken) }
        refreshing = task
        do {
            let fresh = try await task.value
            guard generation == started else { throw FloorTestError.signedOut }
            refreshing = nil
            tokens = fresh
            try store.save(fresh)
            return fresh
        } catch FloorTestError.signedOut {
            if generation == started { clearLocal() }
            throw FloorTestError.signedOut
        } catch {
            if generation == started { refreshing = nil }
            throw error
        }
    }

    private func clearLocal() {
        generation += 1
        refreshing = nil
        tokens = nil
        store.clear()
    }
}
