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
    /// What a failed answer says when the server sent no words of its own.
    static let noWords = "FloorTest could not complete that request."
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
    /// Log in answered { needsVerify: true }: the email isn't confirmed yet, and a code went to the inbox for this install.
    case needsVerify(String)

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
        case .needsVerify(let message): message
        }
    }
}

private struct APIProblem: Decodable {
    let error: String?
    let termsNeeded: Bool?
    let needsCode: Bool?
    let needsHuman: Bool?
    let ticket: String?
    let needsVerify: Bool?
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

    /// `deviceId` lets an unconfirmed email get a code for this install (403 needsVerify) instead of "Update the app".
    func login(email: String, password: String, code: String?, humanToken: String? = nil, deviceId: String? = nil) async throws -> AppTokens {
        var body = ["email": email, "password": password, "device": "FloorTest native iPhone"]
        if let code, !code.isEmpty { body["code"] = code }
        if let deviceId, !deviceId.isEmpty { body["deviceId"] = deviceId }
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

    /// Whether sign-up in the app is open (GET /api/v1/auth/signup → { open }). Anything but a clear yes, such as a
    /// missing route, an error or a slow answer, counts as closed, so the app falls back to the website's sign-up.
    func signupOpen() async -> Bool {
        struct State: Decodable { let open: Bool }
        let state: State? = try? await send("/api/v1/auth/signup", method: "GET", body: Optional<String>.none, token: nil, timeout: 4)
        return state?.open == true
    }

    /// App sign-up (#168), step 1: 202 with the server's "check your email" words. No tokens: the emailed code does that.
    func signUp(_ form: SignUpForm) async throws -> String {
        struct Sent: Decodable { let message: String }
        let sent: Sent = try await send("/api/v1/auth/signup", method: "POST", body: form, token: nil)
        return sent.message
    }

    /// "I have an invite", step 1: does this code belong to this email? 200 { ok: true }, else the server's words.
    /// Proposed shape (BACKEND #179, not yet cleared by Safety).
    func checkInvite(_ code: String, email: String, deviceId: String) async throws {
        struct Check: Encodable { let invite: String; let email: String; let deviceId: String }
        struct OK: Decodable { let ok: Bool }
        let body = Check(invite: InviteEntry.cleanCode(code), email: email.trimmingCharacters(in: .whitespacesAndNewlines), deviceId: deviceId)
        let answer: OK = try await send("/api/v1/auth/invite/check", method: "POST", body: body, token: nil, timeout: 15)
        guard answer.ok else { throw FloorTestError.unsupportedResponse }
    }

    /// "Send a new code" on the sign-up code screen (board #207). There is no resend route: a log-in with the email and
    /// password just typed, from this install, gets a new code for an unconfirmed email (403 needsVerify). The server sends
    /// nothing while this install's last code is still live (lib/app-email-code sendAppCode), hence SignUpEntry.newCodeWait.
    /// An email that is already confirmed, with that password, simply signs in.
    func resendSignUpCode(email: String, password: String, deviceId: String) async throws -> SignUpResend {
        let body = ["email": email, "password": password, "deviceId": deviceId, "device": "FloorTest native iPhone"]
        do {
            let tokens: AppTokens = try await send("/api/v1/auth/login", method: "POST", body: body, token: nil)
            return .signedIn(tokens)
        } catch FloorTestError.needsVerify(let words) {
            return .sent(words)
        } catch FloorTestError.needsCode {
            throw FloorTestError.message(SignUpEntry.alreadyHasAccount)
        }
    }

    /// App sign-up, step 2: the code emailed to this install confirms the email and signs the person in.
    func confirmSignUp(email: String, code: String, deviceId: String) async throws -> AppTokens {
        let body = ["email": email, "code": code, "deviceId": deviceId, "device": "FloorTest native iPhone"]
        return try await send("/api/v1/auth/verify", method: "POST", body: body, token: nil)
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

    /// Join the waitlist from the app (POST /api/v1/waitlist): 202 with the server's words, the same for a new email,
    /// one already listed and one with an account. Errors (400, 413, 429) carry the server's own wording.
    func joinWaitlist(_ form: WaitlistForm) async throws -> String {
        struct Listed: Decodable { let message: String }
        let listed: Listed = try await send("/api/v1/waitlist", method: "POST", body: form.cleaned, token: nil, timeout: 15)
        return listed.message
    }

    // MARK: Settings (settings-spec.md, PR 2 of 10). Every call is the person's own account, with the bearer token.

    func settingsProfile(token: String) async throws -> SettingsProfile {
        try await send("/api/v1/settings/profile", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    /// Saves the names only (decision 7a). Changing the professional name clears Verified on the server.
    func saveProfileNames(firstName: String, lastName: String, name: String, token: String) async throws -> SettingsProfile {
        struct Names: Encodable { let firstName: String; let lastName: String; let name: String }
        return try await send("/api/v1/settings/profile", method: "POST",
                              body: Names(firstName: firstName, lastName: lastName, name: name), token: token, timeout: 15)
    }

    func settingsAlerts(token: String) async throws -> SettingsAlerts {
        try await send("/api/v1/settings/notifications", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    /// Sends only the changed key, plus the iPhone's time zone.
    func saveAlerts(_ change: AlertsChange, timeZone: String = TimeZone.current.identifier, token: String) async throws -> SettingsAlerts {
        try await send("/api/v1/settings/notifications", method: "POST", body: change.body(timeZone: timeZone), token: token, timeout: 15)
    }

    func settingsReceiving(token: String) async throws -> SettingsReceiving {
        try await send("/api/v1/settings/receiving", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    func saveRerouteClosed(_ on: Bool, token: String) async throws -> SettingsReceiving {
        struct Body: Encodable { let rerouteClosed: Bool }
        return try await send("/api/v1/settings/receiving", method: "POST", body: Body(rerouteClosed: on), token: token, timeout: 15)
    }

    func unblock(senderID: Int, token: String) async throws {
        struct Body: Encodable { let senderId: Int }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/settings/receiving/unblock", method: "POST", body: Body(senderId: senderID), token: token, timeout: 15)
    }

    /// Pauses the link. `until` is a calendar day ("YYYY-MM-DD") or nil for no end date.
    func pauseLink(message: String, until: String?, tzOffsetMinutes: Int = Settings.tzOffsetMinutes(), token: String) async throws -> SettingsReceiving {
        struct Body: Encodable { let message: String; let until: String; let tzOffsetMinutes: Int }
        return try await send("/api/v1/settings/pause", method: "POST",
                              body: Body(message: message, until: until ?? "", tzOffsetMinutes: tzOffsetMinutes), token: token, timeout: 15)
    }

    func resumeLink(token: String) async throws -> SettingsReceiving {
        try await send("/api/v1/settings/resume", method: "POST", body: [String: String](), token: token, timeout: 15)
    }

    func settingsEmails(token: String) async throws -> [SettingsEmail] {
        struct List: Decodable { let emails: [SettingsEmail] }
        let list: List = try await send("/api/v1/settings/emails", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
        return list.emails
    }

    // MARK: Profile picture (settings-spec.md, PR 10)

    /// Uploads the profile picture (POST /api/v1/settings/link-image, multipart `file`). The server checks the bytes,
    /// size and type and re-encodes it; it answers the new picture's path on our own host.
    func uploadProfilePicture(jpeg: Data, token: String) async throws -> String? {
        struct Done: Decodable { let imageUrl: String? }
        let form = ProfilePicture.multipart(jpeg: jpeg)
        let done: Done = try await send("/api/v1/settings/link-image", method: "POST", body: Optional<String>.none,
                                        token: token, timeout: 60, raw: (form.body, form.contentType))
        return done.imageUrl
    }

    func removeProfilePicture(token: String) async throws {
        struct Done: Decodable { let imageUrl: String? }
        let _: Done = try await send("/api/v1/settings/link-image", method: "DELETE", body: Optional<String>.none, token: token, timeout: 15)
    }

    /// A picture path from the server as a full address, only ever on our own host over https: a path that doesn't start
    /// with a single "/" (another host, "//", a scheme) gives nil, so nothing loads from elsewhere.
    nonisolated func profilePictureURL(_ path: String?) -> URL? {
        guard let path, path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\") else { return nil }
        guard var c = URLComponents(string: path), c.scheme == nil, c.host == nil else { return nil }
        c.scheme = "https"
        c.host = baseURL.host ?? "floortest.app"
        return c.url
    }

    /// Deletes the signed-in person's own account (POST /api/v1/me/delete). A 403 { needsCode } means two-step is on:
    /// ask for the code and send again. On success the server has already ended every session.
    func deleteAccount(confirm: String, code: String?, token: String) async throws {
        struct Body: Encodable { let confirm: String; let code: String? }
        struct Done: Decodable { let deleted: Bool }
        let done: Done = try await send("/api/v1/me/delete", method: "POST", body: Body(confirm: confirm, code: code), token: token, timeout: 20)
        guard done.deleted else { throw FloorTestError.message(DeleteAccount.failed) }
    }

    func settingsEmail(id: Int, token: String) async throws -> SettingsEmailDetail {
        try await send("/api/v1/settings/emails/\(id)", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    private func send<Response: Decodable, Body: Encodable>(
        _ path: String,
        method: String,
        body: Body?,
        token: String?,
        signedOutOn401: Bool? = nil,
        timeout: TimeInterval = 30,
        raw: (data: Data, contentType: String)? = nil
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
        if let raw {
            request.httpBody = raw.data
            request.setValue(raw.contentType, forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw FloorTestError.unsupportedResponse }
        if http.statusCode == 401, signedOutOn401 ?? (token != nil) { throw FloorTestError.signedOut }
        guard (200..<300).contains(http.statusCode) else {
            let problem = try? JSONDecoder().decode(APIProblem.self, from: data)
            if http.statusCode == 403, problem?.termsNeeded == true { throw FloorTestError.termsNeeded }
            let message = problem?.error ?? FloorTestError.noWords
            if http.statusCode == 409, problem?.termsNeeded == true { throw FloorTestError.termsChanged(message) }
            if problem?.needsCode == true, let ticket = problem?.ticket { throw FloorTestError.needsTicketCode(message, ticket: ticket) }
            if problem?.needsCode == true { throw FloorTestError.needsCode(message) }
            if problem?.needsHuman == true { throw FloorTestError.needsHuman }
            if problem?.needsVerify == true { throw FloorTestError.needsVerify(message) }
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

    func signIn(email: String, password: String, code: String?, humanToken: String? = nil, deviceId: String? = nil) async throws {
        try adopt(try await api.login(email: email, password: password, code: code, humanToken: humanToken, deviceId: deviceId))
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

    /// Forgets the sign-in on this iPhone without a logout call, for when the server has already ended it (the
    /// account was deleted).
    func endLocally() { clearLocal() }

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

/// What app sign-up sends (POST /api/v1/auth/signup). The server does every check; `problem` only catches what the
/// app can see before sending, in the server's own words, so the person isn't sent a round trip for an empty field.
struct SignUpForm: Encodable, Equatable, Sendable {
    var firstName = ""
    var lastName = ""
    var email = ""
    var password = ""
    var handle = ""
    var agree = false
    var updates = false
    var offers = false
    var tz = TimeZone.current.identifier
    var deviceId = ""
    /// The code from an invite email (as the website's `invite`), so an invited person can sign up while sign-up is
    /// closed. Left out of the request when nil.
    var invite: String?

    static let missing = "Fill in your first name, surname, username and email."
    static let badEmail = "Enter a valid email."
    static let badHandle = "Link names use 2–30 letters, numbers, - or _."
    static let noPassword = "Choose a password."
    static let notAgreed = "Please confirm you're 18 or over and agree to the Terms to create an account."

    /// The first thing to fix before sending, or nil when it can go.
    var problem: String? {
        let c = cleaned
        if c.firstName.isEmpty || c.lastName.isEmpty || c.email.isEmpty || c.handle.isEmpty { return Self.missing }
        if c.email.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) == nil { return Self.badEmail }
        if c.handle.range(of: #"^[a-z0-9][a-z0-9_-]{1,29}$"#, options: .regularExpression) == nil { return Self.badHandle }
        if password.isEmpty { return Self.noPassword }
        if !agree { return Self.notAgreed }
        return nil
    }

    /// What goes over the wire: trimmed, the handle lower-cased, as the server reads them.
    var cleaned: SignUpForm {
        var c = self
        c.firstName = firstName.trimmingCharacters(in: .whitespacesAndNewlines)
        c.lastName = lastName.trimmingCharacters(in: .whitespacesAndNewlines)
        c.email = email.trimmingCharacters(in: .whitespacesAndNewlines)
        c.handle = handle.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        c.invite = invite.map(InviteEntry.cleanCode)
        return c
    }
}

/// "I have an invite" inside the app (owner, 27 Nov: "invite sign-up: 1"). The server's words win; these are the app's
/// own few. The check's API is a proposal until BACKEND's #179 design is cleared.
enum InviteEntry {
    static let title = "Your invite"
    static let intro = "Enter the code from your invite email and the email it was sent to."
    static let serverDown = "We couldn't check your invite here. You can finish signing up on the website."
    static let openWebsite = "Finish on the website"

    /// As the server reads a code: trimmed, in capitals, at most 32 characters (src/lib/invites.ts cleanInviteCode).
    static func cleanCode(_ raw: String) -> String {
        String(raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased().prefix(32))
    }

    /// Enough to send: the shortest code Ops can make is 8 characters (TYPED_CODE_MIN_LENGTH).
    static func looksValid(_ raw: String) -> Bool { cleanCode(raw).count >= 8 }

    /// The server gave no words of its own (a missing route, a crash, an odd answer): only then is the website offered.
    /// No connection is not that; the website would fail too, so the app says so and lets the person try again.
    static func serverFailed(_ error: Error) -> Bool {
        if error is URLError { return false }
        switch error as? FloorTestError {
        case .unsupportedResponse: return true
        case .message(let text): return text == FloorTestError.noWords
        default: return false
        }
    }
}

/// The sign-up form's fields, in screen order (Jessy's spec, owner 27 Nov: "1a 2a 3a 4a 5a 6a").
enum SignUpField: String, CaseIterable, Sendable { case firstName, lastName, handle, email, password, agree }

/// The website's sign-up words (src/lib/signup-flow.ts, GuidedSignup.tsx), word for word.
enum SignUpEntry {
    /// Owner, 27 Nov (via the hub): "Yes, free while in beta is true". Must change or go once paid plans or in-app
    /// purchase are live: App Store 3.1.2 needs the price shown to match what is sold.
    static let beta = "Free while we're in beta."
    static let intro = "Kept private: for your account, billing and receipts. Never shown on your page."
    static let agreement = "I'm 18 or over, and I have read, understood and agree to the Terms, including that music I send may be played by the receiver, and have read the Privacy Policy."
    static let updates = "The FloorTest newsletter: product news and tips"
    static let offers = "Offers and promotions from FloorTest"
    static let minPassword = 8
    /// The sign-up code lives 10 minutes (lib/sign-in-code CODE_MS) and no new one is sent while it does, so "Send a new
    /// code" waits that long after each send rather than claim one went.
    static let newCodeWait: TimeInterval = 10 * 60
    /// While "Send a new code" waits: an emailed sign-in code isn't held by that wait (lib/login-code), so it's the way out.
    static let noEmailHint = "No email? Choose Sign in instead, then Email me a code. It comes straight away."
    /// The hint shows only while the countdown runs.
    static func showsNoEmailHint(secondsLeft: Int) -> Bool { secondsLeft > 0 }
    /// Two-step is on: the email already has an account, so the code screen points to signing in.
    static let alreadyHasAccount = "This email already has an account. Sign in instead."

    /// Whole seconds until a new code may be asked for; 0 means now.
    static func newCodeSecondsLeft(sentAt: Date, now: Date) -> Int {
        max(0, Int((newCodeWait - now.timeIntervalSince(sentAt)).rounded(.up)))
    }

    /// "9:41" style, for the button's wait.
    static func clock(_ seconds: Int) -> String { String(format: "%d:%02d", seconds / 60, seconds % 60) }

    /// The username as typed, cleaned like the website's sign-up: lower-case, spaces become "-", only a-z 0-9 - _, 30 at most.
    static func cleanHandle(_ raw: String) -> String {
        let dashed = raw.lowercased().replacingOccurrences(of: #"\s+"#, with: "-", options: .regularExpression)
        return String(dashed.filter { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_" }.prefix(30))
    }

    /// The server's password words (sign-up route, password-strength.ts, breached.ts), by how each starts.
    static let passwordErrorStarts = [
        "Choose a password", "Choose a stronger password", "Use at least", "Use 200 characters or fewer",
        "That's one of the most common passwords", "Don't use your name, email or link name", "Avoid sequences",
        "Make it longer", "Mix in capitals", "This password has turned up in a data breach",
    ]

    /// Which field a server error belongs beside; nil means the banner above the button.
    static func field(forServerError text: String) -> SignUpField? {
        if text.hasPrefix("Link names use") || text.hasPrefix("That link name is reserved") || text.hasPrefix("That name is protected")
            || text.hasPrefix("That link is taken") { return .handle }
        if text == SignUpForm.badEmail || text.hasPrefix("Use a permanent email address") { return .email }
        if passwordErrorStarts.contains(where: text.hasPrefix) { return .password }
        if text.hasPrefix("Fill in your first name") { return .firstName }
        return nil
    }

    /// The switch went off while the form was open: the banner offers the way back to the choices.
    static func isInviteOnly(_ text: String) -> Bool { text.hasPrefix("FloorTest is invite-only") }
}

extension SignUpForm {
    /// Every field's first problem, in the website's words. Empty means the form can go.
    var issues: [SignUpField: String] {
        let c = cleaned
        var out: [SignUpField: String] = [:]
        if c.firstName.isEmpty { out[.firstName] = "Add your first name." }
        if c.lastName.isEmpty { out[.lastName] = "Add your surname." }
        if c.handle.isEmpty { out[.handle] = "Choose a username." }
        else if c.handle.range(of: #"^[a-z0-9][a-z0-9_-]{1,29}$"#, options: .regularExpression) == nil { out[.handle] = "Use 2–30 letters, numbers, - or _." }
        if c.email.isEmpty { out[.email] = "Enter your email." }
        else if c.email.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) == nil { out[.email] = "That doesn't look like an email address." }
        if password.isEmpty { out[.password] = "Choose a password of 8 characters or more." }
        else if password.count < SignUpEntry.minPassword { out[.password] = "At least 8 characters." }
        if !agree { out[.agree] = "Tick this to continue." }
        return out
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

/// What "Send a new code" got back: a new code is on its way (the server's words), or the email was already confirmed.
enum SignUpResend: Equatable {
    case sent(String)
    case signedIn(AppTokens)
}

/// Signed out (owner, 27 Nov): the start screen first. "I have an account" goes to the sign-in choices; "Create an
/// account" plays the story, then a full page to choose how to create the account (owner, 28 Nov: "Full page, not a
/// sheet"). Back walks the same way home.
enum SignedOutStep: Equatable {
    case start, intro, create, choices, password, emailCode

    enum Action {
        case haveAccount, createAccount, introDone, password, emailCode, back, signInInstead
        /// Going to sign in drops any sign-up password typed earlier, so it never sits in memory while unused.
        var dropsTypedPasswords: Bool { self == .haveAccount || self == .signInInstead }
    }

    func after(_ action: Action) -> SignedOutStep {
        switch (self, action) {
        case (.start, .haveAccount), (.create, .signInInstead): .choices
        case (.start, .createAccount): .intro
        case (.intro, .introDone): .create
        case (.create, .back): .start
        case (.choices, .password): .password
        case (.choices, .emailCode): .emailCode
        case (.choices, .back): .start
        case (.password, .back), (.emailCode, .back): .choices
        default: self
        }
    }
}

/// Where the Create-an-account page is: its choices, or one of the forms behind them. Back from a form returns to
/// the choices; back from the choices leaves the page (nil). The forms' typed details live above the page, so neither
/// back loses them.
enum CreateAccountStep: Equatable {
    case choices, signUp, invite, waitlist

    var back: CreateAccountStep? { self == .choices ? nil : .choices }
}

/// The app's waitlist form (#168 slice 2): when the button may be pressed, and the words for each way it can end.
/// The server's own words win; only a failure to reach it is worded here.
enum WaitlistEntry {
    /// The website's waitlist words (content-fields.ts, WaitlistDialog.tsx), word for word (owner, 27 Nov: "1, match the website").
    static let title = "No invite yet?"
    static let intro = "Invites go out a few at a time. Leave your details and we'll email yours."
    static let roles = ["DJ", "Label / A&R", "Curator / radio", "Artist / producer", "Other"]
    static let offline = "Couldn't reach FloorTest. Check your connection and try again."
    static let doneTitle = "You're on the list."

    /// An "@" with text either side and a dot after it, no spaces. The server stays the judge.
    static func looksValid(_ email: String) -> Bool {
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = trimmed.split(separator: "@", omittingEmptySubsequences: false)
        return parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".") && !parts[1].hasSuffix(".") && !trimmed.contains(" ")
    }

    /// The link name as typed, cleaned like the website: lower-case, only a-z 0-9 - _, at most 30.
    static func cleanHandle(_ raw: String) -> String {
        String(raw.lowercased().filter { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_" }.prefix(30))
    }

    /// Board #186: the server turns down the whole request, with one fixed line, when a detail doesn't fit. The app
    /// checks the two a person can get wrong first, so the words land under the field that needs changing.
    static let handleIssue = "Use 2 to 30 letters or numbers. It can't start with - or _."
    static let linkIssue = "Enter a web address, like soundcloud.com/yourname."

    /// The server's rule (src/app/api/v1/waitlist/route.ts): a letter or number first, then 1 to 29 more.
    static func handleFits(_ cleaned: String) -> Bool {
        cleaned.isEmpty || cleaned.range(of: #"^[a-z0-9][a-z0-9_-]{1,29}$"#, options: .regularExpression) != nil
    }

    /// An outside web address, as the server reads one (src/lib/safe-links.ts httpsLink): no spaces or backslashes,
    /// http or https (added when there is no scheme), a host with a dot, no user name or password. The server stays the judge.
    static func linkFits(_ cleaned: String) -> Bool {
        if cleaned.isEmpty { return true }
        if cleaned.unicodeScalars.contains(where: { $0.properties.isWhitespace || $0.value < 0x20 || $0.value == 0x7f || $0 == "\\" }) { return false }
        let hasScheme = cleaned.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*:"#, options: .regularExpression) != nil
            && cleaned.range(of: #"^[^:/]+:[0-9]+(/|$)"#, options: .regularExpression) == nil
        guard let url = URLComponents(string: hasScheme ? cleaned : "https://\(cleaned)"),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = url.host, host.contains("."), url.user == nil, url.password == nil else { return false }
        return true
    }

    /// The words for each detail that wouldn't be taken, nil when it fits. Checked on the cleaned form, as sent.
    static func detailIssues(_ form: WaitlistForm) -> (handle: String?, link: String?) {
        let c = form.cleaned
        return (handleFits(c.handle) ? nil : handleIssue, linkFits(c.link) ? nil : linkIssue)
    }

    /// The red line under the field for a failed try.
    static func message(for error: Error) -> String {
        if error is URLError { return offline }
        return (error as? LocalizedError)?.errorDescription ?? offline
    }
}

/// What "Request an invite" sends (POST /api/v1/waitlist). Only the email is required; empty answers are left out.
struct WaitlistForm: Encodable, Equatable, Sendable {
    var email = ""
    var name = ""
    var role = ""
    var handle = ""
    var link = ""
    var deviceId = ""

    /// Trimmed, with the website's lengths (name 100, link 200) and the link name cleaned. Lengths count code points,
    /// as the server does (Array.from), so an emoji never pushes a name over.
    var cleaned: WaitlistForm {
        func trim(_ s: String, _ max: Int) -> String {
            String(String.UnicodeScalarView(s.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.prefix(max)))
        }
        return WaitlistForm(email: trim(email, 200), name: trim(name, 100),
                            role: WaitlistEntry.roles.contains(role) ? role : "",
                            handle: WaitlistEntry.cleanHandle(handle), link: trim(link, 200), deviceId: deviceId)
    }

    private enum CodingKeys: String, CodingKey { case email, name, role, handle, link, deviceId }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(email, forKey: .email)
        for (key, value) in [(CodingKeys.name, name), (.role, role), (.handle, handle), (.link, link), (.deviceId, deviceId)] where !value.isEmpty {
            try c.encode(value, forKey: key)
        }
    }
}


// MARK: Settings types and rules (settings-spec.md)

struct SettingsProfile: Decodable, Equatable, Sendable {
    let firstName: String
    let lastName: String
    let name: String
    let handle: String
    let verified: Bool
    let imageUrl: String?

    /// The card's name: the professional name, else the handle.
    var displayName: String {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return n.isEmpty ? handle : n
    }
    /// Up to two letters from the card's name, for the avatar until profile pictures work in the app.
    var initials: String {
        let words = displayName.split(whereSeparator: { $0 == " " || $0 == "-" || $0 == "_" }).prefix(2)
        let letters = words.compactMap(\.first).map { String($0).uppercased() }.joined()
        return letters.isEmpty ? "?" : letters
    }
}

struct SettingsAlerts: Decodable, Equatable, Sendable {
    var mode: String          // "instant", "digest" or "off"
    var digestHour: Int
    var quietStart: Int?
    var quietEnd: Int?
    var tz: String?
    var alerts: Bool
    var product: Bool
    var marketing: Bool

    var quiet: Bool { quietStart != nil && quietEnd != nil }

    /// What the screen shows straight after a change, before the server answers (optimistic).
    func applying(_ change: AlertsChange) -> SettingsAlerts {
        var a = self
        switch change {
        case .mode(let m): a.mode = m
        case .digestHour(let h): a.digestHour = h
        case .quiet(let on):
            a.quietStart = on ? (quietStart ?? 23) : nil
            a.quietEnd = on ? (quietEnd ?? 9) : nil
        case .quietHours(let start, let end): a.quietStart = start; a.quietEnd = end
        case .alerts(let on): a.alerts = on
        case .product(let on): a.product = on
        case .marketing(let on): a.marketing = on
        }
        return a
    }
}

/// One change on the Notifications screen. Only that key goes to the server.
enum AlertsChange: Equatable, Sendable {
    case mode(String), digestHour(Int), quiet(Bool), quietHours(start: Int, end: Int)
    case alerts(Bool), product(Bool), marketing(Bool)

    struct Body: Encodable, Equatable {
        var mode: String?
        var digestHour: Int?
        var quiet: Bool?
        var quietStart: Int?
        var quietEnd: Int?
        var alerts: Bool?
        var product: Bool?
        var marketing: Bool?
        var tz: String
    }

    func body(timeZone: String) -> Body {
        var b = Body(tz: timeZone)
        switch self {
        case .mode(let m): b.mode = m
        case .digestHour(let h): b.digestHour = h
        case .quiet(let on): b.quiet = on
        case .quietHours(let start, let end): b.quiet = true; b.quietStart = start; b.quietEnd = end
        case .alerts(let on): b.alerts = on
        case .product(let on): b.product = on
        case .marketing(let on): b.marketing = on
        }
        return b
    }
}

struct BlockedSender: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let name: String
    let blockedAt: Double
}

struct SettingsReceiving: Decodable, Equatable, Sendable {
    var rerouteClosed: Bool
    var paused: Bool
    var pauseUntil: Double?
    var pauseMessage: String
    var blocked: [BlockedSender]
}

struct SettingsEmail: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let subject: String
    let status: String
    let sentAt: Double
}

struct SettingsEmailDetail: Decodable, Equatable, Sendable {
    let id: Int
    let subject: String
    let body: String
    let status: String
    let sentAt: Double
}

/// Profile picture (settings-spec.md, PR 10): the photo on the person's link. The app sends a square JPEG, at most
/// 1600 px a side and under the server's 8 MB limit (src/lib/link-image.ts); the server checks it again.
enum ProfilePicture {
    static let maxSide = 1600
    static let quality = 0.85
    static let maxBytes = 8 * 1024 * 1024
    static let tooBig = "Images must be under 8 MB."
    static let unreadable = "We couldn't read that image. Try another JPG, PNG or WebP."

    /// A multipart/form-data body with one `file` part, named profile.jpg.
    static func multipart(jpeg: Data, boundary: String = "FloorTest-\(UUID().uuidString)") -> (body: Data, contentType: String) {
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"profile.jpg\"\r\n".utf8))
        body.append(Data("Content-Type: image/jpeg\r\n\r\n".utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return (body, "multipart/form-data; boundary=\(boundary)")
    }

    /// The centred square to crop from a picture of this size, in its own pixels.
    static func squareCrop(width: Double, height: Double) -> (x: Double, y: Double, side: Double) {
        let side = min(width, height)
        return ((width - side) / 2, (height - side) / 2, side)
    }

    /// The side to draw the square at: never larger than it is, never above 1600.
    static func outputSide(for side: Double) -> Double { min(side, Double(maxSide)) }
}

/// Delete account (settings-spec.md, PR 9). The person types the phrase exactly (capitals matter, spaces around it
/// don't), as the server checks (src/lib/delete-phrase.ts). Restoring is only by signing in on the website within
/// 14 days: an app sign-in answers "suspended" (src/lib/security.ts issues the restore ticket on a website sign-in).
enum DeleteAccount {
    static let phrase = "DELETE FLOORTEST"
    static let firstTitle = "Delete account?"
    static let firstMessage = "Your desk, link, collections, tracks and receipts will be switched off at once and deleted after 14 days. Sign in on the FloorTest website within 14 days to restore it."
    static let secondTitle = "Are you sure?"
    static let secondMessage = "Type DELETE FLOORTEST to confirm."
    static let button = "Delete my account"
    static let codePrompt = "Two-step is on. Enter the code from your authenticator app."
    static let failed = "Nothing has been deleted. Check your connection and try again."
    /// The connection dropped after sending: the server may have finished, so the app can't say nothing was deleted.
    static let unconfirmed = "We couldn't confirm it went through. If you're signed out next time, it worked; sign in on the website within 14 days to restore."

    /// The danger button only works once this is true.
    static func matches(_ typed: String) -> Bool { typed.trimmingCharacters(in: .whitespaces) == phrase }

    /// What the sheet shows after a failed try: fixed copy, or the server's own words when it says why (wrong code,
    /// too many tries), which always end in nothing having been deleted.
    static func failureMessage(_ error: Error) -> String {
        if error is URLError { return unconfirmed }
        switch error {
        case FloorTestError.needsCode(let m): return m == FloorTestError.noWords ? codePrompt : m
        case FloorTestError.message(let m) where m != FloorTestError.noWords:
            return m.contains("Nothing has been deleted") ? m : "\(m) Nothing has been deleted."
        default: return failed
        }
    }
}

enum Settings {
    static let pauseMessageMax = 280
    static let tooManyTries = "Too many tries. Try again shortly."
    static let didntSave = "That didn't save. Check your connection and try again."
    static let linkDidntChange = "Your link didn't change. Check your connection and try again."

    /// Minutes to add to local time to get UTC, as the server wants (-secondsFromGMT / 60), kept within ±840.
    static func tzOffsetMinutes(_ zone: TimeZone = .current, at date: Date = Date()) -> Int {
        max(-840, min(840, -zone.secondsFromGMT(for: date) / 60))
    }

    /// The day sent for "Back on", in the iPhone's calendar: "YYYY-MM-DD".
    static func day(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// The Pause row's sub-line.
    static func pauseLine(_ r: SettingsReceiving, calendar: Calendar = .current, locale: Locale = .current) -> String {
        guard r.paused else { return "Senders see you're on a break" }
        guard let until = r.pauseUntil else { return "Senders see you're away" }
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.locale = locale
        f.setLocalizedDateFormatFromTemplate("d MMM")
        return "Back on \(f.string(from: Date(timeIntervalSince1970: until / 1000))) · senders see you're away"
    }

    /// What a failed save says: the server's own words, the rate-limit line, or the generic line.
    static func failureMessage(_ error: Error) -> String {
        if case FloorTestError.needsHuman = error { return tooManyTries }
        if case FloorTestError.message(let m) = error {
            if m.localizedCaseInsensitiveContains("too many") { return tooManyTries }
            return m == FloorTestError.noWords ? didntSave : m
        }
        return didntSave
    }
}
