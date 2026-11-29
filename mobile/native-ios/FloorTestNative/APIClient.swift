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

enum FloorTestError: LocalizedError, Equatable {
    case message(String)
    case signedOut
    case unsupportedResponse
    /// 403 { termsNeeded: true }: the current Terms haven't been ticked yet.
    case termsNeeded
    /// 409 on the tick: the Terms changed while they were open.
    case termsChanged(String)
    /// Log in answered { needsCode: true }: two-step is on, so the authenticator code field shows.
    case needsCode(String)
    /// Log in answered { needsHuman: true } after too many wrong tries: the app offers the check once.
    case needsHuman
    /// The emailed code was right and two-step is on: { needsCode: true, ticket } carries on to the authenticator code.
    case needsTicketCode(String, ticket: String)

    var errorDescription: String? {
        switch self {
        case .message(let message): message
        case .signedOut: "Your session ended. Sign in again."
        case .unsupportedResponse: "FloorTest returned an unexpected response."
        case .termsNeeded: "Accept the Terms to keep using FloorTest."
        case .termsChanged(let message): message
        case .needsCode(let message): message
        case .needsHuman: APIClient.tooManyTriesMessage
        case .needsTicketCode(let message, _): message
        }
    }
}

private struct APIProblem: Decodable {
    let error: String?
    let termsNeeded: Bool?
    let needsCode: Bool?
    let needsHuman: Bool?
    let ticket: String?
}

/// What GET /api/v1/terms says: whether a tick is needed, and the page with the full text.
struct TermsStatus: Decodable, Equatable {
    let needed: Bool
    let changed: Bool
    let version: String
    let hash: String
    let url: URL
}

actor APIClient {
    static let shared = APIClient()
    private let session: URLSession
    private let baseURL: URL

    /// Shown when the check is closed, or still asked for after the one retry.
    static let tooManyTriesMessage = "Too many wrong tries. Wait 15 minutes, then try again, or reset your password."

    /// The API's session keeps nothing: no URL cache in memory or on disk, so no track list, name or email outlives the
    /// call. The sign-in itself lives only in the Keychain.
    static func uncachedSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: configuration)
    }

    init(session: URLSession = APIClient.uncachedSession(), baseURL: URL? = nil) {
        self.session = session
        self.baseURL = baseURL ?? URL(string: (Bundle.main.object(forInfoDictionaryKey: "FLOORTEST_API_BASE") as? String) ?? "https://floortest.app")!
    }

    func login(email: String, password: String, code: String?, humanToken: String? = nil) async throws -> AppTokens {
        var body = ["email": email, "password": password, "device": "FloorTest native iPhone"]
        if let code, !code.isEmpty { body["code"] = code }
        if let humanToken, !humanToken.isEmpty { body["humanToken"] = humanToken }
        return try await send("/api/v1/auth/login", method: "POST", body: body, token: nil)
    }

    /// Emailed-code sign-in, step 1 (#151): the server emails a code if the email has an account and answers the same
    /// either way. The pass proves this install asked; it goes back with the code.
    func requestLoginCode(email: String, deviceId: String, humanToken: String? = nil) async throws -> String {
        struct Pass: Decodable { let pass: String }
        var body = ["email": email, "deviceId": deviceId]
        if let humanToken, !humanToken.isEmpty { body["humanToken"] = humanToken }
        let answer: Pass = try await send("/api/v1/auth/code", method: "POST", body: body, token: nil)
        return answer.pass
    }

    /// Emailed-code sign-in, step 2. With two-step on this throws `needsTicketCode`, and `verifyLoginTicket` follows.
    func verifyLoginCode(email: String, deviceId: String, pass: String, code: String) async throws -> AppTokens {
        let body = ["email": email, "deviceId": deviceId, "pass": pass, "code": code, "device": "FloorTest native iPhone"]
        return try await send("/api/v1/auth/code/verify", method: "POST", body: body, token: nil)
    }

    /// The authenticator code after the emailed one, on the server's short-lived ticket.
    func verifyLoginTicket(_ ticket: String, code: String) async throws -> AppTokens {
        let body = ["ticket": ticket, "code": code, "device": "FloorTest native iPhone"]
        return try await send("/api/v1/auth/code/verify", method: "POST", body: body, token: nil)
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

    /// What you've sent and how far each one got (GET /api/v1/sends). Never carries the receiver's decision.
    func sends(token: String) async throws -> [SentTrack] {
        struct Sends: Decodable { let sends: [SentTrack] }
        let sends: Sends = try await send("/api/v1/sends", method: "GET", body: Optional<String>.none, token: token)
        return sends.sends
    }

    /// Your collections (GET /api/v1/collections). Read-only.
    func collections(token: String) async throws -> [CollectionSummary] {
        struct List: Decodable { let collections: [CollectionSummary] }
        let list: List = try await send("/api/v1/collections", method: "GET", body: Optional<String>.none, token: token)
        return list.collections
    }

    /// One of your collections and its tracks (GET /api/v1/collections/[id]). Read-only.
    func collection(id: Int, token: String) async throws -> CollectionDetail {
        try await send("/api/v1/collections/\(id)", method: "GET", body: Optional<String>.none, token: token)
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

    /// The server the app talks to; the Terms page must live on the same host.
    nonisolated var host: String? { baseURL.host }
    /// The website's sign-up, opened in Safari from the welcome story. Built from the server address only: nothing
    /// from the person or their sign-in goes in it.
    nonisolated var signupURL: URL { websiteURL(.signup) }
    /// The page that runs the human check inside the app's sheet. Fixed, with no query.
    nonisolated var humanCheckURL: URL {
        var c = URLComponents()
        c.scheme = "https"
        c.host = baseURL.host ?? "floortest.app"
        c.path = HumanCheck.path
        return c.url!
    }

    /// Website pages the app opens in Safari. A fixed list, so nothing from the person or their sign-in goes in a link.
    enum WebsitePage: String, CaseIterable, Sendable {
        case signup = "/signup"
        case forgot = "/forgot"
        case terms = "/terms"
        case privacy = "/privacy"
        /// The home page's waitlist form.
        case waitlist = "/"

        /// A fixed part after # for the pages that need one. A constant here, never anything from the person.
        var fragment: String? { self == .waitlist ? "waitlist" : nil }
    }

    /// https, the server's host, the page's path and its fixed fragment, if any; no query.
    nonisolated func websiteURL(_ page: WebsitePage) -> URL {
        var c = URLComponents()
        c.scheme = "https"
        c.host = baseURL.host ?? "floortest.app"
        c.path = page.rawValue
        c.fragment = page.fragment
        return c.url!
    }

    /// Prepare for set (GET /api/v1/prepare): every kept track still in your crate, most recently kept first.
    func prepare(token: String) async throws -> [CrateTrack] {
        struct Crate: Decodable { let tracks: [CrateTrack] }
        let crate: Crate = try await send("/api/v1/prepare", method: "GET", body: Optional<String>.none, token: token)
        return crate.tracks
    }

    /// Who is floortest.app/<handle>, and are they taking music (GET /api/v1/receivers/<handle>)? The Send page's
    /// answer as you type. The handle is cleaned first, so only a plain link name ever reaches the path.
    func receiver(_ raw: String, token: String) async throws -> Receiver {
        let handle = SendEntry.cleanHandle(raw)
        guard !handle.isEmpty else { return Receiver(found: false, reason: "") }
        return try await send("/api/v1/receivers/\(handle)", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Step 1 of a send (POST /api/v1/sends): the details are checked as on the website; the answer says where to put
    /// the file.
    func startSend(_ form: SendForm, token: String) async throws -> UploadStart {
        try await send("/api/v1/sends", method: "POST", body: form, token: token)
    }

    /// Step 2: the file straight to storage, with the target's own headers and never the sign-in. A relative target
    /// (local development) is read against the API's address; anything else must be https.
    func upload(_ file: URL, to target: UploadStart.Target, progress: @escaping @Sendable (Double) -> Void) async throws {
        guard let url = URL(string: target.url, relativeTo: baseURL)?.absoluteURL,
              url.scheme == "https" || url.host == baseURL.host else { throw FloorTestError.unsupportedResponse }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.timeoutInterval = 600
        for (name, value) in target.headers where name.lowercased() != "authorization" {
            request.setValue(value, forHTTPHeaderField: name)
        }
        let (_, response) = try await session.upload(for: request, fromFile: file, delegate: UploadProgress(progress))
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw FloorTestError.message(SendEntry.uploadFailed)
        }
    }

    /// Step 3 (POST /api/v1/sends/complete): the server checks the file and puts the track on the desk. A sleeping
    /// virus scanner holds it instead (202): it arrives within about 20 minutes, nothing more to do.
    func completeSend(to handle: String, uploadId: String, token: String) async throws -> SendOutcome {
        struct Done: Encodable { let to: String; let uploadId: String }
        struct Answer: Decodable { let token: String?; let held: Bool?; let message: String? }
        let answer: Answer = try await send("/api/v1/sends/complete", method: "POST", body: Done(to: handle, uploadId: uploadId),
                                            token: token, timeout: 100)
        if answer.held == true { return .held(answer.message ?? SendEntry.heldFallback) }
        guard let receipt = answer.token else { throw FloorTestError.unsupportedResponse }
        return .sent(receipt: receipt)
    }

    /// The getting-started card (GET /api/v1/getting-started): the web card's five steps, or nil once the card is
    /// done, hidden or past its 30 days.
    func gettingStarted(token: String) async throws -> [StartStep]? {
        struct Card: Decodable { let steps: [StartStep]? }
        let card: Card = try await send("/api/v1/getting-started", method: "GET", body: Optional<String>.none, token: token)
        return card.steps
    }

    /// The person copied or shared their link (POST /api/v1/link-shared): ticks "Share your link". Repeats are harmless.
    func noteLinkShared(token: String) async throws {
        struct Done: Decodable { let done: Bool }
        let _: Done = try await send("/api/v1/link-shared", method: "POST", body: Optional<String>.none, token: token)
    }

    /// The signed-in person's handle (GET /api/v1/me), for their public link.
    func myHandle(token: String) async throws -> String {
        struct Mine: Decodable { let handle: String }
        let mine: Mine = try await send("/api/v1/me", method: "GET", body: Optional<String>.none, token: token)
        return mine.handle
    }

    /// Who's signed in (GET /api/v1/me). A short wait: the Welcome back screen is skipped rather than held up.
    func me(token: String) async throws -> Me {
        try await send("/api/v1/me", method: "GET", body: Optional<String>.none, token: token, timeout: 8)
    }

    func terms(token: String) async throws -> TermsStatus {
        try await send("/api/v1/terms", method: "GET", body: Optional<String>.none, token: token)
    }

    func acceptTerms(hash: String, token: String) async throws {
        struct Tick: Encodable { let tick = true; let hash: String }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/terms", method: "POST", body: Tick(hash: hash), token: token)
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
            let problem = try? JSONDecoder().decode(APIProblem.self, from: data)
            if http.statusCode == 403, problem?.termsNeeded == true { throw FloorTestError.termsNeeded }
            let message = problem?.error ?? "FloorTest could not complete that request."
            if http.statusCode == 409, problem?.termsNeeded == true { throw FloorTestError.termsChanged(message) }
            if problem?.needsCode == true, let ticket = problem?.ticket { throw FloorTestError.needsTicketCode(message, ticket: ticket) }
            if problem?.needsCode == true { throw FloorTestError.needsCode(message) }
            if problem?.needsHuman == true { throw FloorTestError.needsHuman }
            throw FloorTestError.message(message)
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
        guard loadSaved() else { return }
        await refreshSaved()
    }

    /// The launch's first step, from the Keychain only (no network), so the app knows straight away whether to open
    /// the Floor or the start screen. True when a saved sign-in was picked up.
    @discardableResult
    func loadSaved() -> Bool {
        guard tokens == nil else { return true }
        let saved: AppTokens?
        do { saved = try store.load() } catch { store.clear(); return false }
        guard let saved else { return false }
        tokens = saved
        return true
    }

    /// The launch's second step, behind the Floor: one refresh. A refused refresh signs out; offline keeps it.
    func refreshSaved() async {
        guard let current = tokens else { return }
        _ = try? await refreshOnce(from: current)
    }

    func signIn(email: String, password: String, code: String?, humanToken: String? = nil) async throws {
        try adopt(try await api.login(email: email, password: password, code: code, humanToken: humanToken))
    }

    /// Keeps a sign-in the server just issued (password or emailed code) as this phone's sign-in.
    func adopt(_ fresh: AppTokens) throws {
        generation += 1
        refreshing = nil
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

/// The Terms screen's steps, kept out of the view so they can be tested. The text itself is only ever the page the
/// server names: the app holds no Terms wording of its own.
enum TermsScreen: Equatable {
    /// Show the page and an unticked box; the tick sends back this hash.
    case show(hash: String, url: URL, changed: Bool)
    /// Nothing to tick (already accepted): go on to the app.
    case done
    /// The Terms can't be loaded or saved: stay on this screen, never let the person in.
    case blocked(String)
}

enum TermsFlow {
    static let unreadable = "The Terms can't be loaded right now. Try again in a minute."

    static func load(_ core: SessionCore, _ api: APIClient) async throws -> TermsScreen {
        do {
            let status = try await core.access { try await api.terms(token: $0) }
            guard status.url.scheme == "https", status.url.host == api.host else { return .blocked(unreadable) }
            return status.needed ? .show(hash: status.hash, url: status.url, changed: status.changed) : .done
        } catch FloorTestError.signedOut {
            throw FloorTestError.signedOut
        } catch FloorTestError.message(let message) {
            return .blocked(message)
        } catch {
            return .blocked(unreadable)
        }
    }

    /// The tick. A 409 (the Terms changed while open) loads the new Terms to read and tick again.
    static func accept(hash: String, _ core: SessionCore, _ api: APIClient) async throws -> TermsScreen {
        do {
            try await core.access { try await api.acceptTerms(hash: hash, token: $0) }
            return .done
        } catch FloorTestError.signedOut {
            throw FloorTestError.signedOut
        } catch FloorTestError.termsChanged {
            return try await load(core, api)
        } catch FloorTestError.message(let message) {
            return .blocked(message)
        } catch {
            return .blocked(unreadable)
        }
    }
}

/// One track you sent, as GET /api/v1/sends gives it. Times are milliseconds; a step not reached yet is nil.
struct SentTrack: Decodable, Identifiable, Equatable, Sendable {
    let token: String
    let title: String
    let artist: String
    let receiver: String
    let handle: String
    let sentAt: Double
    let listenedAt: Double?
    let downloadedAt: Double?
    let repliedAt: Double?
    let playedOutAt: Double?
    let notListened: Bool
    var id: String { token }
}

/// The receipt's steps and words, as the website's receipt page (src/app/receipt/[token]/page.tsx) and Sent history
/// (src/lib/sent-groups.ts `sendStep`) print them. The meanings are src/lib/plans.ts SIGNALS, kept strict.
enum Receipt {
    static let unheardDays = 90

    struct Step: Equatable {
        let label: String
        let at: Double?
        let means: String
    }

    static func steps(_ s: SentTrack) -> [Step] {
        [
            Step(label: "Delivered", at: s.sentAt, means: "The original file reached the desk safely."),
            Step(label: "Listened", at: s.listenedAt, means: "Played for at least 30 seconds, or a quarter of the track if it's shorter."),
            Step(label: "Downloaded", at: s.downloadedAt, means: "The original file finished downloading."),
            Step(label: "Replied", at: s.repliedAt, means: "The receiver sent you a message."),
            Step(label: "Played out", at: s.playedOutAt, means: "The receiver played it out in a set."),
        ]
    }

    static let keptMeans = "The receiver explicitly kept it. Private to the receiver."

    /// The strongest thing that has happened, whether its dot is lit, and when. Only a track unheard for the whole
    /// window stays dim.
    static func latest(_ s: SentTrack) -> (label: String, lit: Bool, at: Double) {
        if let t = s.playedOutAt { return ("Played out", true, t) }
        if let t = s.repliedAt { return ("Replied", true, t) }
        if let t = s.downloadedAt { return ("Downloaded", true, t) }
        if let t = s.listenedAt { return ("Listened", true, t) }
        if s.notListened { return ("Not listened to in \(unheardDays) days", false, s.sentAt) }
        return ("Delivered", true, s.sentAt)
    }

    /// The counts line, as the website's Sent history.
    static func counts(_ sends: [SentTrack]) -> String {
        if sends.isEmpty { return "0 tracks sent" }
        let heard = sends.filter { $0.listenedAt != nil }.count
        return "\(sends.count) track\(sends.count == 1 ? "" : "s") sent · \(heard) listened to"
    }
}

/// The in-app human check's rules, kept here so tests reach them without a web view.
enum HumanCheck {
    static let path = "/app/human-check"
    /// The name the page posts the solved check to.
    static let handlerName = "floortestHumanCheck"
    static let maxTokenLength = 2048
    /// Cloudflare runs the check itself from this host; every other place stays closed.
    static let checkHost = "challenges.cloudflare.com"

    /// Only our page (main frame, our host) may hand back a token, and only a short plain string.
    static func token(
        from body: Any, isMainFrame: Bool, originProtocol: String, originHost: String?, apiHost: String?
    ) -> String? {
        guard isMainFrame, originProtocol == "https", let apiHost, originHost == apiHost,
              let token = body as? String, !token.isEmpty, token.count <= maxTokenLength else { return nil }
        return token
    }

    /// The sheet may load only our page's host and Cloudflare's check, over https. Cloudflare's frames inside the
    /// page also start as about:blank or about:srcdoc (its docs for web views), so frames, never the page itself,
    /// may load those, with or without an extra part.
    static func allowsNavigation(to url: URL?, isMainFrame: Bool, apiHost: String?) -> Bool {
        guard let url else { return false }
        if url.scheme == "https", let host = url.host { return host == apiHost || host == checkHost }
        if url.absoluteString == "about:blank" { return true }
        return !isMainFrame && isBlankFrame(url)
    }

    /// about:blank or about:srcdoc, optionally followed by ? or #.
    private static func isBlankFrame(_ url: URL) -> Bool {
        guard url.scheme == "about" else { return false }
        let rest = url.absoluteString.dropFirst("about:".count)
        return ["blank", "srcdoc"].contains { rest == $0 || rest.hasPrefix($0 + "?") || rest.hasPrefix($0 + "#") }
    }
}

/// One check per sign-in: if the server still asks after the retry, the wait message shows instead.
struct HumanCheckGate: Equatable {
    private(set) var offered = false

    /// true: open the check now. false: it was already offered for this sign-in, so show the wait message.
    mutating func offer() -> Bool {
        defer { offered = true }
        return !offered
    }

    /// A new sign-in (the person changed the email or password, or signed in fine) starts fresh.
    mutating func reset() { offered = false }
}

/// The sentence under the start screen's buttons (owner, 27 Nov), word for word. Legal wording is the owner's:
/// change it only on his word. "Terms" and "Privacy Policy" link to the website's pages.
enum LegalLine {
    static let text = "By continuing, you acknowledge and confirm that you've read and accepted our Terms and Privacy Policy."

    static func attributed(terms: URL, privacy: URL) -> AttributedString {
        var line = AttributedString(text)
        if let r = line.range(of: "Terms") { line[r].link = terms }
        if let r = line.range(of: "Privacy Policy") { line[r].link = privacy }
        return line
    }
}

/// The ways in behind "I have an account" (owner, 27 Nov), in his order. Apple and Google are placeholders until
/// his developer setup is done (no SDK, no entitlement, no server work); passkeys wait for phase 2 (#147).
enum SignInChoice: CaseIterable, Identifiable {
    // Google is left out of the app (owner, 27 Nov).
    case apple, password, emailCode, passkey

    var id: Self { self }
    var title: String {
        switch self {
        case .apple: "Sign in with Apple"
        case .password: "Sign in with Email"
        case .emailCode: "Sign in with a code"
        case .passkey: "Sign in with Passkey"
        }
    }
    var icon: String {
        switch self {
        case .apple: "apple.logo"
        case .password: "envelope"
        case .emailCode: "number"
        case .passkey: "person.badge.key"
        }
    }
    /// The pill on a row that can't be used yet; nil means the row works.
    var pill: String? {
        switch self {
        case .apple: "Soon"
        case .passkey: "Phase 2"
        case .password, .emailCode: nil
        }
    }
    var available: Bool { pill == nil }
}

/// The second step after the password when two-step is on (#149): the 6-digit code from an authenticator app, or
/// one of the account's recovery codes (ten letters and digits, issued as "abcde-fghjk"). The server takes either.
enum AuthenticatorCode {
    static let length = 6
    static let recoveryLength = 10

    /// Authenticator code: ASCII digits only, at most six, so a pasted "123 456" still works.
    /// Recovery code: ASCII letters and digits, lower-cased, at most ten, shown with the dash after five.
    static func clean(_ raw: String, recovery: Bool = false) -> String {
        guard recovery else { return String(raw.filter { $0.isASCII && $0.isNumber }.prefix(length)) }
        let kept = raw.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(recoveryLength)
        return kept.count > 5 ? "\(kept.prefix(5))-\(kept.dropFirst(5))" : String(kept)
    }

    static func isComplete(_ code: String, recovery: Bool = false) -> Bool {
        clean(code, recovery: recovery) == code && code.count == (recovery ? recoveryLength + 1 : length)
    }
}

/// This install's id for emailed-code sign-in: 32 letters and digits, made once and kept on this phone. A code can
/// only be used by the install that asked for it. It names no person and is not used for anything else.
enum InstallID {
    static let key = "floortest.installID"

    static func current(_ defaults: UserDefaults = .standard) -> String {
        if let saved = defaults.string(forKey: key), isValid(saved) { return saved }
        let fresh = UUID().uuidString.replacingOccurrences(of: "-", with: "")
        defaults.set(fresh, forKey: key)
        return fresh
    }

    /// The server's rule: exactly 32 of A–Z, a–z, 0–9, "_" and "-".
    static func isValid(_ id: String) -> Bool {
        id.count == 32 && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
    }
}

/// "Send a new code" waits 30 seconds after each send, so a slow email isn't answered with a second one.
enum CodeResend {
    static let wait: TimeInterval = 30

    /// Whole seconds until a new code may be asked for; 0 means now.
    static func secondsLeft(sentAt: Date, now: Date) -> Int {
        max(0, Int((wait - now.timeIntervalSince(sentAt)).rounded(.up)))
    }
}

/// Which screen the app shows (owner, 27 Nov). Signed out: the start screen and its flow. Signed in: Terms when the
/// server asks, Welcome back on a cold launch with a saved sign-in, the intro once after a first sign-in on this
/// phone, then the Floor. Welcome back and the intro never meet: one is a cold launch, the other a fresh sign-in.
/// Which screen the app shows (owner, 27 Nov). Until the Keychain has been read: the launch view, matching the iOS
/// launch screen. A saved sign-in opens the Floor straight away, with no story and no greeting. Terms come before
/// anything signed in; Welcome back shows once, only after a sign-in made on this screen.
enum AppScreen: Equatable {
    case launching, signedOut, terms, welcomeBack, floor

    static func pick(launched: Bool, signedIn: Bool, termsNeeded: Bool, welcomeBack: Bool) -> AppScreen {
        if !launched { return .launching }
        if !signedIn { return .signedOut }
        if termsNeeded { return .terms }
        if welcomeBack { return .welcomeBack }
        return .floor
    }
}

/// Signed out (owner, 27 Nov): the start screen first. "I have an account" goes to the sign-in choices; "Create an
/// account" plays the story, then the start screen opens its sheet to choose how to create the account (invite
/// sign-up or the waitlist, on the website). Back walks the same way home.
enum SignedOutStep: Equatable {
    case start(sheet: Bool), intro, choices, password, emailCode

    enum Action { case haveAccount, createAccount, introDone, password, emailCode, back }

    func after(_ action: Action) -> SignedOutStep {
        switch (self, action) {
        case (.start, .haveAccount): .choices
        case (.start, .createAccount): .intro
        case (.intro, .introDone): .start(sheet: true)
        case (.choices, .password): .password
        case (.choices, .emailCode): .emailCode
        case (.choices, .back): .start(sheet: false)
        case (.password, .back), (.emailCode, .back): .choices
        default: self
        }
    }
}

/// One step of the getting-started card, as the server sends it: only what the app shows.
struct StartStep: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let done: Bool
    let label: String
    let hint: String
}

enum StartCard {
    /// "2 of 5 done", for the card's heading and VoiceOver.
    static func progress(_ steps: [StartStep]) -> String {
        "\(steps.filter(\.done).count) of \(steps.count) done"
    }
}

/// floortest.app/<handle>: the person's public link. Built only from a handle the server gave, and only if it is a
/// plain handle (lowercase letters, digits, - and _), so nothing else can become part of the link.
enum PublicLink {
    static func url(host: String?, handle: String) -> URL? {
        guard (1...30).contains(handle.count),
              handle.allSatisfy({ ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_" })
        else { return nil }
        var c = URLComponents()
        c.scheme = "https"
        c.host = host ?? "floortest.app"
        c.path = "/" + handle
        return c.url
    }

    /// The link as people read it, without https://.
    static func display(_ url: URL) -> String { (url.host ?? "") + url.path }
}

/// A kept track in your crate (Prepare), with only the fields the app shows.
struct CrateTrack: Decodable, Identifiable, Equatable, Sendable {
    let id: Int
    let title: String
    let artist: String
    let sender: String
    let genre: String
    let duration: Double?
    let bpm: Double?
    let downloaded: Bool

    /// The shared player plays FloorTracks; a crate track is one already kept.
    var floorTrack: FloorTrack {
        FloorTrack(id: id, title: title, artist: artist, genre: genre, bpm: bpm, duration: duration, setsOk: false,
                   createdAt: 0, sender: sender, collection: nil, audio: "/api/v1/tracks/\(id)/audio")
    }
}

enum Crate {
    /// The crate's lines, as the website's: "3 kept tracks · 18 min", then "1 downloaded" when any are.
    static func lines(_ tracks: [CrateTrack]) -> [String] {
        let n = tracks.count
        guard n > 0 else { return ["Nothing kept yet"] }
        var first = "\(n) kept \(n == 1 ? "track" : "tracks")"
        // The total length only when every track has one.
        if tracks.allSatisfy({ ($0.duration ?? 0) > 0 }) {
            first += " · " + length(tracks.reduce(0) { $0 + ($1.duration ?? 0) })
        }
        let downloaded = tracks.filter(\.downloaded).count
        return downloaded > 0 ? [first, "\(downloaded) downloaded"] : [first]
    }

    /// As the website's fmtLength: "48 min", "1 h 05 min" from an hour, "0:40" under half a minute.
    static func length(_ seconds: Double) -> String {
        let minutes = Int((seconds / 60).rounded())
        if minutes >= 60 { return "\(minutes / 60) h \(String(format: "%02d", minutes % 60)) min" }
        if minutes > 0 { return "\(minutes) min" }
        let whole = Int(seconds.rounded(.down))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }
}


/// The receiver behind a link, as the Send page shows it (src/lib/receiver-lookup.ts). Only what the app shows.
struct Receiver: Decodable, Equatable, Sendable {
    let found: Bool
    let reason: String?
    var handle: String = ""
    var name: String = ""
    var roleLine: String = ""
    var verified: Bool = false
    var accepting: Bool = false
    var genres: [String] = []
    var note: String = ""
    var asksPlay: Bool = false

    init(found: Bool, reason: String?) { self.found = found; self.reason = reason }

    private enum CodingKeys: String, CodingKey { case found, reason, handle, name, roleLine, verified, accepting, genres, note, asksPlay }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        found = try c.decode(Bool.self, forKey: .found)
        reason = try c.decodeIfPresent(String.self, forKey: .reason)
        handle = try c.decodeIfPresent(String.self, forKey: .handle) ?? ""
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        roleLine = try c.decodeIfPresent(String.self, forKey: .roleLine) ?? ""
        verified = try c.decodeIfPresent(Bool.self, forKey: .verified) ?? false
        accepting = try c.decodeIfPresent(Bool.self, forKey: .accepting) ?? false
        genres = try c.decodeIfPresent([String].self, forKey: .genres) ?? []
        note = try c.decodeIfPresent(String.self, forKey: .note) ?? ""
        asksPlay = try c.decodeIfPresent(Bool.self, forKey: .asksPlay) ?? false
    }
}

/// A send from your account: the website's fields (src/lib/submission.ts). Name and email come from the account.
struct SendForm: Encodable, Equatable, Sendable {
    var to = ""
    var fileName = ""
    var size = 0
    var title = ""
    var artist = ""
    var genre = ""
    var mix_status = ""
    var release_status = ""
    var ai_use = ""
    /// Only for a label or A&R desk: "evaluation" or "ok_to_play".
    var play: String?
    var message = ""
}

struct UploadStart: Decodable, Sendable {
    struct Target: Decodable, Sendable { let url: String; let headers: [String: String] }
    let uploadId: String
    let target: Target
}

enum SendOutcome: Equatable, Sendable {
    case sent(receipt: String)
    case held(String)
}

/// The Send page's words and choices, in the website's words (src/app/[handle]/Choice.tsx).
enum SendEntry {
    /// The largest file the desk takes (MAX_UPLOAD_BYTES).
    static let maxBytes = 250 * 1024 * 1024
    static let tooBig = "That file is over 250 MB. Send an MP3 or a smaller WAV."
    static let wrongType = "Only WAV and MP3 files are accepted."
    static let uploadFailed = "The upload stopped, so nothing was sent. Check your connection and send it again."
    static let heldFallback = "Your track is in. It's being checked and arrives within about 20 minutes."

    static let mix: [(value: String, label: String)] = [("raw", "Work in progress"), ("mixed", "Mixed"), ("mastered", "Mastered")]
    static let release: [(value: String, label: String)] = [("unsigned", "Unreleased"), ("signed", "Signed"), ("released", "Released")]
    static let ai: [(value: String, label: String)] = [("none", "None"), ("partial", "Partly"), ("full", "Fully AI")]
    static let aiHelp = "Partly means AI vocals, stems or mastering."
    static let play: [(value: String, label: String)] = [("evaluation", "Evaluation only"), ("ok_to_play", "OK to play")]
    static func playHelp(_ play: String, name: String) -> String {
        play == "ok_to_play" ? "\(name) can listen, download and play it out."
            : "\(name) can listen and download to evaluate it, not play it out."
    }

    /// As the server reads a link: lower case, anything before the last "/" dropped, only a-z, 0-9, - and _, 30 at most.
    static func cleanHandle(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let slash = s.lastIndex(of: "/") { s = String(s[s.index(after: slash)...]) }
        return String(s.filter { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_" }.prefix(30))
    }

    /// The title a file suggests: its name without the extension, underscores as spaces.
    static func title(fromFileName name: String) -> String {
        let base = (name as NSString).deletingPathExtension
        return base.replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// Why a chosen file can't go, or nil when it can.
    static func fileProblem(name: String, size: Int) -> String? {
        let ext = (name as NSString).pathExtension.lowercased()
        guard ext == "wav" || ext == "mp3" else { return wrongType }
        guard size > 0 else { return "Choose a WAV or MP3 file." }
        return size > maxBytes ? tooBig : nil
    }

    /// Every answer the server needs, so Send only lights up when it can go.
    static func isComplete(_ f: SendForm, asksPlay: Bool) -> Bool {
        !f.to.isEmpty && fileProblem(name: f.fileName, size: f.size) == nil
            && !f.title.trimmingCharacters(in: .whitespaces).isEmpty && !f.artist.trimmingCharacters(in: .whitespaces).isEmpty
            && !f.genre.isEmpty && !f.mix_status.isEmpty && !f.release_status.isEmpty && !f.ai_use.isEmpty
            && (!asksPlay || f.play != nil)
    }
}

/// Upload progress for one PUT, from 0 to 1.
final class UploadProgress: NSObject, URLSessionTaskDelegate, Sendable {
    private let report: @Sendable (Double) -> Void
    init(_ report: @escaping @Sendable (Double) -> Void) { self.report = report }
    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard totalBytesExpectedToSend > 0 else { return }
        report(min(1, Double(totalBytesSent) / Double(totalBytesExpectedToSend)))
    }
}

/// The two lists' rules, as the website's Send page (src/app/dashboard/send/page.tsx): newest first, three each,
/// one row per person in "Sent to before", and the same latest-step words as the receipt (Receipt.latest).
enum SendLists {
    static let max = 3
    /// The day for anything 30 days or older, as the website's fmtDay ("21 Nov 2026").
    private static let day: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.setLocalizedDateFormatFromTemplate("d MMM yyyy")
        return f
    }()

    /// Up to three people you've sent to, newest first, once each, from your last send to them.
    static func before(_ sends: [SentTrack]) -> [SentTrack] {
        var seen = Set<String>()
        var out: [SentTrack] = []
        for s in sends.sorted(by: { $0.sentAt > $1.sentAt }) where out.count < max && seen.insert(s.handle).inserted {
            out.append(s)
        }
        return out
    }

    /// Your three latest sends, newest first.
    static func latest(_ sends: [SentTrack]) -> [SentTrack] {
        Array(sends.sorted(by: { $0.sentAt > $1.sentAt }).prefix(max))
    }

    /// "just now", "5m ago", "3h ago", "3d ago", then the day, as the website's ago().
    static func ago(_ ms: Double, now: Date = Date()) -> String {
        let s = Int(((now.timeIntervalSince1970 * 1000 - ms) / 1000).rounded())
        if s < 60 { return "just now" }
        let m = Int((Double(s) / 60).rounded())
        if m < 60 { return "\(m)m ago" }
        let h = Int((Double(m) / 60).rounded())
        if h < 24 { return "\(h)h ago" }
        let d = Int((Double(h) / 24).rounded())
        if d < 30 { return "\(d)d ago" }
        return day.string(from: Date(timeIntervalSince1970: ms / 1000))
    }

    /// Two letters for a name, as the website's initials().
    static func initials(_ name: String) -> String {
        var cleaned = ""
        for scalar in name.unicodeScalars {
            let keep = CharacterSet.letters.contains(scalar) || CharacterSet.decimalDigits.contains(scalar)
            cleaned.unicodeScalars.append(keep ? scalar : " ")
        }
        let words: [String] = cleaned.split(separator: " ").map { String($0) }
        guard let first = words.first, let a = first.first else { return "?" }
        let b: String
        if words.count > 1, let c = words[1].first { b = String(c) } else { b = String(first.dropFirst().prefix(1)) }
        return (String(a) + b).uppercased()
    }
}
