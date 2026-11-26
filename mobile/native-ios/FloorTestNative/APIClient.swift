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

    func refresh(_ refreshToken: String) async throws -> AppTokens {
        try await send("/api/v1/auth/refresh", method: "POST", body: ["refreshToken": refreshToken], token: nil)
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

    private func send<Response: Decodable, Body: Encodable>(_ path: String, method: String, body: Body?, token: String?) async throws -> Response {
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = method
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw FloorTestError.unsupportedResponse }
        if http.statusCode == 401, token != nil { throw FloorTestError.signedOut }
        guard (200..<300).contains(http.statusCode) else {
            throw FloorTestError.message((try? JSONDecoder().decode(APIProblem.self, from: data).error) ?? "FloorTest could not complete that request.")
        }
        do { return try JSONDecoder().decode(Response.self, from: data) }
        catch { throw FloorTestError.unsupportedResponse }
    }
}
