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
    /// The artwork's path on our server (PR #850), or nil. Absent on servers without it, so it decodes as nil.
    var art: String? = nil
    /// Heard past the listen threshold, on the website or here. Absent on older servers, so it decodes as nil (not played).
    var played: Bool? = nil

    enum CodingKeys: String, CodingKey {
        case id, title, artist, genre, bpm, duration, sender, collection, audio, setsOk, art, played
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
    /// A 400 or 429, only for calls that ask for it (Notify me): the status, the server's words and, for a 429, how
    /// many seconds Retry-After says to wait.
    case refused(status: Int, message: String, retryAfter: Int?)
    /// 409 { deskGone: true }: the person can't open the team desk the request named any more. Nothing was done there.
    case deskGone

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
        case .refused(_, let message, _): message
        case .deskGone: "You're no longer on that desk."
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
    let deskGone: Bool?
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

    /// Signed track files (Download, Prepare's crate) come through this one, never `URLSession.shared`, whose disk cache
    /// could keep a desk's file on the phone after a desk switch or a lost desk.
    static let fileSession = APIClient.uncachedSession()

    init(session: URLSession = APIClient.uncachedSession(), baseURL: URL? = nil) {
        self.session = session
        self.baseURL = baseURL ?? URL(string: (Bundle.main.object(forInfoDictionaryKey: "FLOORTEST_API_BASE") as? String) ?? "https://floortest.app")!
    }

    /// The desks the person can work on (GET /api/v1/desks): their own first, then each team desk they hold an active
    /// seat on. A person route: it never carries the desk header.
    func desks(token: String) async throws -> [Desk] {
        struct List: Decodable { let desks: [Desk] }
        let list: List = try await send("/api/v1/desks", method: "GET", body: Optional<String>.none, token: token)
        return list.desks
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
        try await collectionsPage(token: token).collections
    }

    /// The callouts and whether this person may make one (GET /api/v1/collections).
    func collectionsPage(token: String) async throws -> CollectionsPage {
        try await send("/api/v1/collections", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Makes a callout (POST /api/v1/collections, #366): its name, and whether it takes tracks straight away.
    func createCallout(name: String, receiving: Bool, token: String) async throws -> CollectionSummary {
        struct Body: Encodable { let name: String; let receiving: Bool }
        struct Made: Decodable { let collection: CollectionSummary }
        let made: Made = try await send("/api/v1/collections", method: "POST", body: Body(name: name, receiving: receiving), token: token)
        return made.collection
    }

    /// Saves a callout's whole settings form (PATCH /api/v1/collections/[id], #366).
    func updateCallout(id: Int, settings: CalloutSettings, token: String) async throws -> CollectionSummary {
        struct Saved: Decodable { let collection: CollectionSummary }
        let saved: Saved = try await send("/api/v1/collections/\(id)", method: "PATCH", body: settings, token: token)
        return saved.collection
    }

    /// Makes an empty project (POST /api/v1/projects, #369).
    func createProject(name: String, token: String) async throws -> ProjectSummary {
        struct Body: Encodable { let name: String }
        struct Made: Decodable { let project: ProjectSummary }
        let made: Made = try await send("/api/v1/projects", method: "POST", body: Body(name: name), token: token)
        return made.project
    }

    /// Makes an empty project folder (POST /api/v1/project-folders, #375).
    func createProjectFolder(name: String, token: String) async throws -> ProjectFolder {
        struct Body: Encodable { let name: String }
        struct Made: Decodable { let folder: ProjectFolder }
        let made: Made = try await send("/api/v1/project-folders", method: "POST", body: Body(name: name), token: token)
        return made.folder
    }

    /// Renames a project and/or moves it into or out of a folder (PATCH /api/v1/projects/[id], #382).
    func updateProject(id: Int, change: ProjectChange, token: String) async throws -> ProjectSummary {
        struct Saved: Decodable { let project: ProjectSummary }
        let saved: Saved = try await send("/api/v1/projects/\(id)", method: "PATCH", body: change, token: token)
        return saved.project
    }

    /// Your projects (GET /api/v1/projects). Read-only.
    func projects(token: String) async throws -> ProjectsPage {
        try await send("/api/v1/projects", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Sets a callout's or project's own cover (POST /api/v1/collections|projects/[id]/art, board #385) and returns
    /// the link the lists use for it. Refusals carry the server's words (too big, wrong type, too many changes).
    func setCover(_ kind: CoverUpload.Kind, id: Int, jpeg: Data, token: String) async throws -> String? {
        struct Art: Decodable { let art: String? }
        let boundary = "FloorTest-\(UUID().uuidString)"
        let art: Art = try await send(
            "/api/v1/\(kind.rawValue)/\(id)/art", method: "POST", body: Optional<String>.none, token: token, timeout: 60,
            upload: (CoverUpload.multipart(jpeg: jpeg, boundary: boundary), "multipart/form-data; boundary=\(boundary)")
        )
        return art.art
    }

    /// Takes a callout's or project's own cover away (DELETE on the same path).
    func removeCover(_ kind: CoverUpload.Kind, id: Int, token: String) async throws {
        struct Art: Decodable { let art: String? }
        let _: Art = try await send("/api/v1/\(kind.rawValue)/\(id)/art", method: "DELETE", body: Optional<String>.none, token: token)
    }

    /// One of your projects' tracks, newest first (GET /api/v1/projects/[id]/tracks). Read-only.
    func projectTracks(id: Int, token: String) async throws -> [ProjectTrack] {
        struct Page: Decodable { let tracks: [ProjectTrack] }
        let page: Page = try await send("/api/v1/projects/\(id)/tracks", method: "GET", body: Optional<String>.none, token: token)
        return page.tracks
    }

    /// A short-lived link to one of your own project tracks (GET /api/v1/projects/tracks/[id]/audio).
    func projectAudioURL(trackID: Int, token: String) async throws -> URL {
        struct Link: Decodable { let url: URL }
        let link: Link = try await send("/api/v1/projects/tracks/\(trackID)/audio", method: "GET", body: Optional<String>.none, token: token)
        return link.url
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

    /// Tracks and contacts matching the words typed on the Search screen (GET /api/v1/search).
    func search(_ query: String, token: String) async throws -> SearchResults {
        try await send(
            "/api/v1/search", method: "GET", body: Optional<String>.none, token: token,
            timeout: SearchQuery.timeout, percentEncodedQuery: SearchQuery.percentEncodedQuery(query)
        )
    }

    /// The server the app talks to; the Terms page must live on the same host.
    nonisolated var host: String? { baseURL.host }
    /// The base a relative upload link resolves against (the background upload, board #493).
    nonisolated var uploadBase: URL { baseURL }

    /// A track's address in the website's Queue (track menus spec v2, "Copy link"). It carries no token: it opens only
    /// for someone signed in on the desk that holds the track. Nil unless the server is https.
    nonisolated func queueLink(trackID: Int) -> URL? {
        guard baseURL.scheme == "https", let host = baseURL.host, trackID > 0 else { return nil }
        var c = URLComponents()
        c.scheme = "https"
        c.host = host
        c.port = baseURL.port
        c.path = "/dashboard/review"
        c.queryItems = [URLQueryItem(name: "view", value: "queue"), URLQueryItem(name: "s", value: "all"),
                        URLQueryItem(name: "t", value: String(trackID))]
        return c.url
    }

    /// An artwork image link: only a path on our own server over https, never another host. The path must start with
    /// a single "/" (no scheme, host, "//" or backslash); `size` is added (see `ArtSize.served`). Nil otherwise.
    nonisolated func artURL(_ path: String?, size: ArtSize = .thumb) -> URL? {
        // API routes only, so the bearer never goes anywhere else on the host (Safety, 29 Nov).
        guard let path, path.hasPrefix("/api/v1/"), !path.contains(".."), !path.lowercased().contains("%2e"),
              !path.contains("\\"), !path.lowercased().contains("%5c"),
              !path.contains(where: \.isWhitespace),
              baseURL.scheme == "https", let host = baseURL.host,
              let given = URLComponents(string: path), given.scheme == nil, given.host == nil
        else { return nil }
        var c = URLComponents()
        c.scheme = "https"
        c.host = host
        c.port = baseURL.port
        c.percentEncodedPath = given.percentEncodedPath
        let served = ArtSize.served(size, for: given.percentEncodedPath)
        c.queryItems = (given.queryItems ?? []).filter { $0.name != "size" } + [URLQueryItem(name: "size", value: served.rawValue)]
        guard let url = c.url, url.scheme == "https", url.host == host, url.path.hasPrefix("/api/v1/") else { return nil }
        return url
    }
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
        /// Settings → Help (owner, 10 Dec).
        case contact = "/contact"
        case trust = "/trust"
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

    /// Prepare (GET /api/v1/prepare): your crate, as the website's page: the kept tracks, most recently kept first,
    /// the covers for the crate and what you may do with it.
    func prepare(token: String) async throws -> CrateInfo {
        try await send("/api/v1/prepare", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Start a new batch (POST /api/v1/prepare/clear): Prepare empties; the tracks stay Kept.
    func clearCrate(token: String) async throws {
        // The website asks first; the app sends that yes with the request.
        struct Confirm: Encodable { let confirm = true }
        let _: OK = try await send("/api/v1/prepare/clear", method: "POST", body: Confirm(), token: token)
    }

    /// Played it out (POST /api/v1/tracks/<id>/played-out): tells the sender their kept track was played in a set.
    func playedOut(trackID: Int, note: String = "", token: String) async throws {
        struct Note: Encodable { let note: String }
        let _: OK = try await send("/api/v1/tracks/\(trackID)/played-out", method: "POST", body: Note(note: note), token: token)
    }

    /// "What did you play?" (GET /api/v1/played-out): kept tracks from the last 14 days still to mark, the titles held
    /// back for evaluation only, and whether this week's Monday question is open. 403 when the desk can't mark.
    func playedOutList(token: String) async throws -> PlayedOutList {
        try await send("/api/v1/played-out", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Marks the ticked tracks played out at once, with one optional place (POST /api/v1/played-out).
    func markPlayedOut(_ ids: [Int], note: String, token: String) async throws -> PlayedOutResult {
        struct Batch: Encodable { let trackIds: [Int]; let note: String }
        return try await send("/api/v1/played-out", method: "POST", body: Batch(trackIds: ids, note: note), token: token)
    }

    /// "None this weekend" (POST /api/v1/played-out/none): closes this week's Monday question.
    func playedOutNone(token: String) async throws {
        struct Empty: Encodable {}
        struct Answer: Decodable { let promptOpen: Bool }
        let _: Answer = try await send("/api/v1/played-out/none", method: "POST", body: Empty(), token: token)
    }

    /// Reply to the sender of a track (POST /api/v1/tracks/<id>/reply), by email, with the website's limits.
    func reply(trackID: Int, body text: String, token: String) async throws -> ReplyOutcome {
        struct Reply: Encodable { let body: String }
        return try await send("/api/v1/tracks/\(trackID)/reply", method: "POST", body: Reply(body: text), token: token)
    }

    /// A short-lived link to a track's original file (GET /api/v1/tracks/<id>/download). Nothing is marked yet.
    func downloadLink(trackID: Int, token: String) async throws -> DownloadLink {
        try await send("/api/v1/tracks/\(trackID)/download", method: "GET", body: Optional<String>.none, token: token)
    }

    /// A copy of one of the desk's own Projects tracks in the review queue or straight in Prepare
    /// (POST /api/v1/projects/tracks/<id>/review or /prepare). The track stays in its project; `already` says the copy
    /// was there before.
    /// A private note on a received track for the desk (POST /api/v1/tracks/<id>/note), as the website's Save note.
    func addNote(trackID: Int, body text: String, token: String) async throws {
        struct Note: Encodable { let body: String }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/tracks/\(trackID)/note", method: "POST", body: Note(body: text), token: token)
    }

    /// Moves a received track to another of the desk's callouts (POST /api/v1/tracks/<id>/move). `false` when it
    /// was already there.
    func moveTrack(_ trackID: Int, toCallout collectionID: Int, token: String) async throws -> Bool {
        struct Move: Encodable { let collectionId: Int }
        struct Moved: Decodable { let moved: Bool }
        let r: Moved = try await send("/api/v1/tracks/\(trackID)/move", method: "POST", body: Move(collectionId: collectionID), token: token)
        return r.moved
    }

    /// Shortlists the track for the team, or takes it off (POST /api/v1/tracks/<id>/shortlist). Answers the new state.
    func toggleShortlist(trackID: Int, token: String) async throws -> Bool {
        struct State: Decodable { let shortlisted: Bool }
        let r: State = try await send("/api/v1/tracks/\(trackID)/shortlist", method: "POST", body: Optional<String>.none, token: token)
        return r.shortlisted
    }

    /// The team's comments on a track, oldest first (GET /api/v1/tracks/<id>/comments).
    func teamComments(trackID: Int, token: String) async throws -> [TeamComment] {
        struct List: Decodable { let comments: [TeamComment] }
        let list: List = try await send("/api/v1/tracks/\(trackID)/comments", method: "GET", body: Optional<String>.none, token: token)
        return list.comments
    }

    /// Adds a comment for the team (POST /api/v1/tracks/<id>/comments `{ body }`; the server keeps 1000 characters).
    func addTeamComment(trackID: Int, body text: String, token: String) async throws {
        struct Comment: Encodable { let body: String }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/tracks/\(trackID)/comments", method: "POST", body: Comment(body: text), token: token)
    }

    func addProjectTrack(_ trackID: Int, to target: ProjectTrackTarget, token: String) async throws -> ProjectTrackAdded {
        try await send("/api/v1/projects/tracks/\(trackID)/\(target.rawValue)", method: "POST", body: Optional<String>.none, token: token)
    }

    /// Called once the original is saved on the phone (POST /api/v1/tracks/<id>/downloaded): marks it Downloaded and
    /// tells the sender, as a download on the website does.
    func markDownloaded(trackID: Int, token: String) async throws {
        let _: OK = try await send("/api/v1/tracks/\(trackID)/downloaded", method: "POST", body: Optional<String>.none, token: token)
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
    /// `desk`: the open team desk the send started on, nil for the person's own.
    func startSend(_ form: SendForm, desk: Int?, token: String) async throws -> UploadStart {
        try await send("/api/v1/sends", method: "POST", body: form, token: token, desk: .fixed(desk))
    }

    /// Step 2: the file straight to storage, with the target's own headers and never the sign-in. The target must be
    /// https, even on the API's own host, so the file never travels in the clear.
    func upload(_ file: URL, to target: UploadStart.Target, progress: @escaping @Sendable (Double) -> Void) async throws {
        guard let url = URL(string: target.url, relativeTo: baseURL)?.absoluteURL,
              url.scheme == "https" else { throw FloorTestError.unsupportedResponse }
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
    /// A 409 "already being saved" (another completion of the same upload is still working) is asked again after a
    /// short wait: once that one finishes, the server answers with the same track, so nothing is sent twice (board #468).
    /// The asks again stop at once when `keepGoing` says no (signed out, or another desk opened), when the task is
    /// cancelled, or when the next one would start after `deadline` seconds from the first (Safety, board #468).
    /// Its own refusals come back as `SendRefusal`, so no other failure (a refresh, say) can pass for one.
    func completeSend(to handle: String, uploadId: String, desk: Int?, token: String,
                      keepGoing: @Sendable () -> Bool = { true },
                      deadline: TimeInterval = SendEntry.beingSavedDeadline,
                      now: @Sendable () -> Date = Date.init,
                      sleep: @Sendable (UInt64) async throws -> Void = { try await Task.sleep(nanoseconds: $0) }) async throws -> SendOutcome {
        struct Done: Encodable { let to: String; let uploadId: String }
        struct Answer: Decodable { let token: String?; let held: Bool?; let message: String? }
        var waits = SendEntry.beingSavedWaits[...]
        let started = now()
        while true {
            try Task.checkCancellation()
            guard keepGoing() else { throw CancellationError() }
            do {
                let answer: Answer = try await send("/api/v1/sends/complete", method: "POST",
                                                    body: Done(to: handle, uploadId: uploadId), token: token, timeout: 100,
                                                    sendRefusals: true, desk: .fixed(desk))
                if answer.held == true { return .held(answer.message ?? SendEntry.heldFallback) }
                guard let receipt = answer.token else { throw FloorTestError.unsupportedResponse }
                return .sent(receipt: receipt)
            } catch let refusal as SendRefusal where refusal.words == SendEntry.beingSaved && !waits.isEmpty {
                let wait = waits.removeFirst()
                guard now().timeIntervalSince(started) + TimeInterval(wait) <= deadline else { throw refusal }
                try await sleep(wait * 1_000_000_000)
            } catch let refusal as SendRefusal where waits.count < SendEntry.beingSavedWaits.count && SendEntry.leavesItOpen(refusal) {
                // An earlier ask here found it being saved, so an answer that leaves it open stays open for the caller.
                throw SendRefusal(status: refusal.status, words: SendEntry.beingSaved)
            }
        }
    }

    /// The getting-started card (GET /api/v1/getting-started): the web card's five steps, or nil once the card is
    /// done, hidden or past its 30 days.
    /// The Floor's home numbers (GET /api/v1/floor): waiting, past 7 days, this week, and whether the desk is new.
    func floor(token: String) async throws -> FloorStats {
        try await send("/api/v1/floor", method: "GET", body: Optional<String>.none, token: token)
    }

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

    /// Whether the person's own link takes tracks (GET /api/v1/settings/receiving), for the Your link switch.
    func receiving(token: String) async throws -> LinkReceiving {
        try await send("/api/v1/settings/receiving", method: "GET", body: Optional<String>.none, token: token)
    }

    /// Opens or closes the person's own link, as Settings does on the website: POST /api/v1/settings/resume or
    /// /api/v1/settings/pause (no message, no end date). Answers with the link's state afterwards.
    func setLinkOpen(_ open: Bool, token: String) async throws -> LinkReceiving {
        if open { return try await send("/api/v1/settings/resume", method: "POST", body: Optional<String>.none, token: token) }
        return try await send("/api/v1/settings/pause", method: "POST", body: [String: String](), token: token)
    }

    /// One share card as the server draws it (GET /api/v1/share-card; board #346): a PNG, story 1080x1920 or square
    /// 1080x1080. 15 seconds at most. A refusal comes back as a ShareCardFailure in plain words.
    func shareCard(_ target: ShareTarget, format: CardFormat, theme: CardTheme, token: String) async throws -> Data {
        var parts = URLComponents(url: baseURL.appending(path: "/api/v1/share-card"), resolvingAgainstBaseURL: false)!
        parts.percentEncodedQuery = ShareCardRequest.query(target, format: format, theme: theme)
        var request = URLRequest(url: parts.url!)
        request.timeoutInterval = ShareCardRequest.timeout
        request.setValue("image/png, application/json", forHTTPHeaderField: "Accept")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let desk = DeskChoice.shared.header(for: parts.path) { request.setValue(desk, forHTTPHeaderField: DeskChoice.header) }
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request) }
        catch is CancellationError { throw CancellationError() }
        catch let error as URLError where error.code == .cancelled { throw CancellationError() }
        catch { throw ShareCardRequest.failure(status: 0, reason: nil) }
        guard let http = response as? HTTPURLResponse else { throw ShareCardRequest.failure(status: 0, reason: nil) }
        if http.statusCode == 401 { throw FloorTestError.signedOut }
        guard http.statusCode == 200, http.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("image/png") == true else {
            struct Problem: Decodable { let reason: String?; let deskGone: Bool? }
            let problem = try? JSONDecoder().decode(Problem.self, from: data)
            if http.statusCode == 409, problem?.deskGone == true { throw FloorTestError.deskGone }
            let reason = problem?.reason
            throw ShareCardRequest.failure(status: http.statusCode, reason: reason, link: target == .link)
        }
        return data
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

    /// Join the waitlist from the app (POST /api/v1/waitlist): 202 with the server's words, the same for a new email,
    /// one already listed and one with an account. Errors (400, 413, 429) carry the server's own wording.
    func joinWaitlist(_ form: WaitlistForm) async throws -> String {
        struct Listed: Decodable { let message: String }
        let listed: Listed = try await send("/api/v1/waitlist", method: "POST", body: form.cleaned, token: nil, timeout: 15)
        return listed.message
    }

    /// The Notifications list (GET /api/v1/notifications, board #324): the website bell's list for this person, a page
    /// at a time. `before` is the previous page's `next`; nil asks for the newest page. A 429 carries the server's own
    /// words, which the screen shows without trying again by itself.
    func notices(before: String? = nil, token: String) async throws -> NoticesPage {
        var query = "limit=50"
        if let before, let cursor = before.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: ".-_"))) {
            query += "&before=\(cursor)"
        }
        return try await send("/api/v1/notifications", method: "GET", body: Optional<String>.none, token: token, timeout: 15,
                              percentEncodedQuery: query)
    }

    /// Marks the list seen, so the badge goes to 0. Notifications never clear (owner, 8 Dec).
    func markNotices(token: String) async throws {
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/notifications", method: "POST", body: [String: String](), token: token, timeout: 15)
    }

    /// The Notify me page's choices (GET /api/v1/settings/notifications).
    func notifySettings(token: String) async throws -> NotifySettings {
        try await send("/api/v1/settings/notifications", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    /// Saves one change (POST /api/v1/settings/notifications, partial) and answers with every choice as saved. A bad
    /// value is a 400 with the server's words; about 30 saves an hour are allowed, so the page saves per change.
    func saveNotifySettings(_ change: NotifyChange, token: String) async throws -> NotifySettings {
        try await send("/api/v1/settings/notifications", method: "POST", body: change, token: token, timeout: 15,
                       typedRefusals: true)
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

    // MARK: Sign-in and security, Phase A (board #470): devices and sign-in alerts, the person's own account only.

    func securityOverview(token: String) async throws -> SecurityOverview {
        try await send("/api/v1/settings/security", method: "GET", body: Optional<String>.none, token: token, timeout: 15)
    }

    /// Signs out one other device by the id the overview gave. Ids are 32 hex characters; anything else never reaches
    /// a URL. The server answers 404 for an unknown id or one already signed out.
    func signOutDevice(id: String, token: String) async throws {
        guard SecurityScreen.isDeviceID(id) else { throw FloorTestError.message(SecurityScreen.deviceGone) }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/settings/security/devices/\(id)/sign-out", method: "POST",
                                   body: [String: String](), token: token, timeout: 15, typedRefusals: true)
    }

    /// Signs out every other device after the password (and two-step code) check. This phone's tokens end too, so
    /// the answer carries new ones, which the caller keeps at once.
    func signOutOtherDevices(password: String, code: String?, token: String) async throws -> SignedOutOthers {
        try await send("/api/v1/settings/security/sign-out-others", method: "POST",
                       body: StepUp(password: password, code: code), token: token, timeout: 15, typedRefusals: true)
    }

    /// Sign-in alerts on needs nothing more; off needs the password (and two-step code) check.
    func setSigninAlerts(_ on: Bool, password: String?, code: String?, token: String) async throws {
        struct Body: Encodable { let on: Bool; let password: String?; let code: String? }
        struct OK: Decodable { let ok: Bool }
        let _: OK = try await send("/api/v1/settings/security/alerts", method: "POST",
                                   body: Body(on: on, password: password, code: code), token: token, timeout: 15,
                                   typedRefusals: true)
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

    // MARK: Contacts and Activity (board #506 / #560). Desk routes: the open desk's header goes with each.

    /// The query string for a list call: only the given items, each encoded.
    nonisolated static func listQuery(_ items: [(String, String?)]) -> String? {
        var c = URLComponents()
        c.queryItems = items.compactMap { name, value in value.map { URLQueryItem(name: name, value: $0) } }
        // "+" means a space to many servers: encode it so a search for "a+b" stays "a+b".
        guard let query = c.percentEncodedQuery, !query.isEmpty else { return nil }
        return query.replacingOccurrences(of: "+", with: "%2B")
    }

    /// GET /api/v1/contacts: one page of people (100) for a filter, a search and an offset.
    func contacts(filter: ContactsFilter, search: String, offset: Int, token: String) async throws -> ContactsList {
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty {
            return try await send("/api/v1/contacts", method: "GET", body: Optional<String>.none, token: token, timeout: 15,
                                  percentEncodedQuery: Self.listQuery([("show", filter.rawValue),
                                                                       ("offset", offset > 0 ? String(offset) : nil)]))
        }
        // A search goes in the body, never the address.
        return try await send("/api/v1/contacts", method: "POST", body: ContactsSearch(show: filter.rawValue, q: q, offset: offset),
                              token: token, timeout: 15)
    }

    /// GET /api/v1/contacts/messages: the latest 200 for All, From them or Your replies.
    func contactMessages(filter: MessagesFilter, token: String) async throws -> ContactMessages {
        try await send("/api/v1/contacts/messages", method: "GET", body: Optional<String>.none, token: token, timeout: 15,
                       percentEncodedQuery: Self.listQuery([("from", filter.rawValue)]))
    }

    /// GET /api/v1/contacts/<id>: one contact, with tracks from `tracksOffset` (50 a page).
    func contact(_ id: Int, tracksOffset: Int = 0, token: String) async throws -> ContactPage {
        try await send("/api/v1/contacts/\(id)", method: "GET", body: Optional<String>.none, token: token, timeout: 15,
                       percentEncodedQuery: Self.listQuery([("tracksOffset", tracksOffset > 0 ? String(tracksOffset) : nil)]))
    }

    /// Block (POST) or unblock (DELETE) a contact. The owner and A&R / Admins only; the server checks. Never told to them.
    func setBlocked(_ id: Int, _ blocked: Bool, token: String) async throws -> Bool {
        struct Done: Decodable { let blocked: Bool }
        let done: Done = try await send("/api/v1/contacts/\(id)/block", method: blocked ? "POST" : "DELETE",
                                        body: Optional<String>.none, token: token, timeout: 15)
        return done.blocked
    }

    /// Reply to a contact by email, with no track: sent, repeat, refused or awaiting_approval, with the server's words.
    func replyToContact(_ id: Int, body text: String, token: String) async throws -> ReplyOutcome {
        struct Reply: Encodable { let body: String }
        return try await send("/api/v1/contacts/\(id)/reply", method: "POST", body: Reply(body: text), token: token)
    }

    /// The desk's private note on a contact, with no track: saved, or repeat for a double tap.
    func addContactNote(_ id: Int, body text: String, token: String) async throws -> String {
        struct Note: Encodable { let body: String }
        struct Done: Decodable { let status: String }
        let done: Done = try await send("/api/v1/contacts/\(id)/notes", method: "POST", body: Note(body: text), token: token)
        return done.status
    }

    /// GET /api/v1/activity: one page (50) of a view, from `offset`.
    func activity(_ view: ActivityChoice, offset: Int, token: String) async throws -> ActivityLog {
        try await send("/api/v1/activity", method: "GET", body: Optional<String>.none, token: token, timeout: 15,
                       percentEncodedQuery: Self.listQuery([("view", view.rawValue), ("offset", offset > 0 ? String(offset) : nil)]))
    }

    // MARK: Profile picture (settings-spec.md, PR 10)

    /// Uploads the profile picture (POST /api/v1/settings/link-image, multipart `file`). The server checks the bytes,
    /// size and type and re-encodes it; it answers the new picture's path on our own host.
    func uploadProfilePicture(jpeg: Data, token: String) async throws -> String? {
        struct Done: Decodable { let imageUrl: String? }
        let form = ProfilePicture.multipart(jpeg: jpeg)
        let done: Done = try await send("/api/v1/settings/link-image", method: "POST", body: Optional<String>.none,
                                        token: token, timeout: 60, upload: (form.body, form.contentType))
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

    private func send<Response: Decodable, Body: Encodable>(
        _ path: String,
        method: String,
        body: Body?,
        token: String?,
        signedOutOn401: Bool? = nil,
        timeout: TimeInterval = 30,
        percentEncodedQuery: String? = nil,
        typedRefusals: Bool = false,
        sendRefusals: Bool = false,
        desk: RequestDesk = .open,
        upload: (data: Data, contentType: String)? = nil
    ) async throws -> Response {
        var parts = URLComponents(url: baseURL.appending(path: path), resolvingAgainstBaseURL: false)!
        parts.percentEncodedQuery = percentEncodedQuery
        var request = URLRequest(url: parts.url!)
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if token != nil, let id = desk.header(for: path) { request.setValue(id, forHTTPHeaderField: DeskChoice.header) }
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        } else if let upload {
            request.httpBody = upload.data
            request.setValue(upload.contentType, forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw FloorTestError.unsupportedResponse }
        if http.statusCode == 401, signedOutOn401 ?? (token != nil) { throw FloorTestError.signedOut }
        guard (200..<300).contains(http.statusCode) else {
            let problem = try? JSONDecoder().decode(APIProblem.self, from: data)
            if http.statusCode == 403, problem?.termsNeeded == true { throw FloorTestError.termsNeeded }
            if http.statusCode == 409, problem?.deskGone == true { throw FloorTestError.deskGone }
            if sendRefusals { throw SendRefusal(status: http.statusCode, words: problem?.error) }
            let message = problem?.error ?? FloorTestError.noWords
            if http.statusCode == 409, problem?.termsNeeded == true { throw FloorTestError.termsChanged(message) }
            if problem?.needsCode == true, let ticket = problem?.ticket { throw FloorTestError.needsTicketCode(message, ticket: ticket) }
            if problem?.needsCode == true { throw FloorTestError.needsCode(message) }
            if problem?.needsHuman == true { throw FloorTestError.needsHuman }
            if problem?.needsVerify == true { throw FloorTestError.needsVerify(message) }
            if typedRefusals, http.statusCode == 400 || http.statusCode == 429 {
                let wait = (http.value(forHTTPHeaderField: "Retry-After")).flatMap { Int($0) }
                throw FloorTestError.refused(status: http.statusCode, message: message, retryAfter: wait)
            }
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

/// The saved sign-in couldn't be read just now (the Keychain is locked before the first unlock): it isn't broken, so
/// it's kept.
struct TokenStoreUnavailable: Error, Equatable {
    let status: Int32
}

/// Where the sign-in on this phone stands.
enum SignInState: Equatable, Sendable {
    case signedIn
    case signedOut
    /// There may be a saved sign-in, but it can't be read right now: nothing tied to it is dropped.
    case unreadable

    /// Whether what was tied to a sign-in (the open desk, the pictures) goes now.
    var forgets: Bool { self == .signedOut }

    /// Whether a sign-in has just ended, so everything that ends with it stops.
    func ended(wasSignedIn: Bool) -> Bool { wasSignedIn && self == .signedOut }

    /// Whether coming back on screen reads the saved sign-in again.
    /// Never while the person is signing in (a screen for it is open, or it's being sent).
    func retries(launched: Bool, signingIn: Bool) -> Bool { launched && !signingIn && self == .unreadable }
}

/// The phone's sign-in. Only one refresh is ever in flight: the server treats a refresh token sent twice as stolen
/// and ends the whole sign-in, so callers that hit a 401 together all wait on the same refresh.
actor SessionCore {
    private let api: APIClient
    private let store: TokenStore
    private(set) var tokens: AppTokens?
    /// The last read of the saved sign-in found it couldn't be read; any real read, sign-in or sign-out ends that.
    private var unreadable = false
    private var refreshing: Task<AppTokens, Error>?
    /// Bumped on every sign-in and sign-out, so a refresh that finishes afterwards can't bring an old sign-in back.
    private var generation = 0
    /// Bumped only when the sign-in itself changes (a new one, or none).
    private var signIns = 0
    /// True while Sign out other devices runs. Its answer replaces this phone's tokens, so other refreshes wait for it
    /// instead of sending the old refresh token (which the server has just ended).
    private var rotations = 0
    private var rotationWaiters: [CheckedContinuation<Void, Never>] = []

    init(api: APIClient, store: TokenStore) {
        self.api = api
        self.store = store
    }

    var isSignedIn: Bool { tokens != nil }

    var state: SignInState {
        if tokens != nil { return .signedIn }
        return unreadable ? .unreadable : .signedOut
    }

    /// Picks up the saved sign-in. Offline or a server error keeps it; only a refused refresh signs out.
    func restore() async {
        guard loadSaved() else { return }
        await refreshSaved()
    }

    /// The launch's first step, from the Keychain only (no network), so the app knows straight away whether to open
    /// the Floor or the start screen. True when a saved sign-in was picked up.
    /// A saved sign-in that can't be read right now is kept; one that's broken is cleared, unless `clearBroken` is
    /// false (a background wake never clears it).
    @discardableResult
    func loadSaved(clearBroken: Bool = true) -> Bool {
        guard tokens == nil else { return true }
        let saved: AppTokens?
        do {
            saved = try store.load()
            unreadable = false
        } catch is TokenStoreUnavailable {
            unreadable = true
            return false
        } catch {
            unreadable = false
            if clearBroken { store.clear() }
            return false
        }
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
        try await adopt(try await api.login(email: email, password: password, code: code, humanToken: humanToken, deviceId: deviceId))
    }

    /// Keeps a sign-in the server just issued (password or emailed code) as this phone's sign-in. It starts clean:
    /// whatever was tied to an earlier sign-in goes before the new one is kept, and it opens on the person's own desk.
    /// One that can't be kept signs out.
    func adopt(_ fresh: AppTokens) async throws {
        await MainActor.run {
            SignInEnded.fire()
            SignInMark.clear()
            DeskChoice.shared.set(nil)
        }
        // No wait from here on: the new sign-in replaces whatever is here in one step.
        generation += 1
        signIns += 1
        refreshing = nil
        unreadable = false
        do { try store.save(fresh) } catch { clearLocal(); throw error }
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

    private func refreshOnce(from used: AppTokens, duringRotation: Bool = false) async throws -> AppTokens {
        while rotations > 0 && !duringRotation {
            await withCheckedContinuation { rotationWaiters.append($0) }
        }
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

    /// Signs out every other device and keeps the new tokens the server sends back straight away: the old ones have
    /// already ended, so they must never be used (or refreshed) again. Answers how many devices were signed out.
    /// Other calls that need a refresh meanwhile wait for it, then use the new tokens.
    func signOutOtherDevices(password: String, code: String?) async throws -> Int {
        guard let current = tokens else { throw FloorTestError.signedOut }
        let started = signIns
        rotations += 1
        defer { endRotation() }
        let answer: SignedOutOthers
        do {
            answer = try await api.signOutOtherDevices(password: password, code: code, token: current.accessToken)
        } catch FloorTestError.signedOut {
            let fresh = try await refreshOnce(from: current, duringRotation: true)
            answer = try await api.signOutOtherDevices(password: password, code: code, token: fresh.accessToken)
        }
        // The server has already ended the old tokens, so the new ones are used at once even if the Keychain can't
        // keep them; then only the next launch asks to sign in again.
        let fresh = AppTokens(accessToken: answer.accessToken, refreshToken: answer.refreshToken, expiresIn: answer.expiresIn)
        guard signIns == started else {
            // This sign-in ended here meanwhile (signed out, or another one began): its new tokens aren't this phone's,
            // so they're ended on the server, as far as it can be told. The sign-in here now is never touched.
            Task { [api] in try? await api.logout(refreshToken: fresh.refreshToken, token: fresh.accessToken) }
            return answer.ended
        }
        generation += 1
        refreshing = nil
        tokens = fresh
        try? store.save(fresh)
        return answer.ended
    }

    private func endRotation() {
        rotations -= 1
        guard rotations == 0 else { return }
        let waiting = rotationWaiters
        rotationWaiters = []
        waiting.forEach { $0.resume() }
    }

    /// Forgets the sign-in on this iPhone without a logout call, for when the server has already ended it (the
    /// account was deleted).
    func endLocally() { clearLocal() }

    private func clearLocal() {
        generation += 1
        signIns += 1
        refreshing = nil
        tokens = nil
        unreadable = false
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

    /// Whether someone is on their way to signing in or up here.
    var signsIn: Bool { self != .start }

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
struct CrateTrack: Identifiable, Equatable, Sendable {
    let id: Int
    let title: String
    let artist: String
    let sender: String
    let genre: String
    let duration: Double?
    let bpm: Double?
    var downloaded: Bool
    var collection: String? = nil
    /// When it arrived, in milliseconds (the website's createdAt).
    var createdAt: Double = 0
    var played: Bool = false
    var energy: Int? = nil
    var cueCount: Int = 0
    var playedOut: Bool = false
    var playedOutNote: String = ""
    /// The sender cleared it for sets; evaluation-only tracks can't be marked played out.
    var setsOk: Bool = false
    var canReply: Bool = false

    /// Where it stands, as the website's status: Played out, Downloaded or Kept.
    var status: String { playedOut ? "Played out" : downloaded ? "Downloaded" : "Kept" }

    /// The shared player plays FloorTracks; a crate track is one already kept.
    var floorTrack: FloorTrack {
        FloorTrack(id: id, title: title, artist: artist, genre: genre, bpm: bpm, duration: duration, setsOk: false,
                   createdAt: 0, sender: sender, collection: nil, audio: "/api/v1/tracks/\(id)/audio")
    }
}

/// The confirm step before Played out (owner, 29 Nov: "Yes, add confirm"). Marking emails the sender and can't be
/// undone, so every path (row check, swipe, Mark what I played) asks first and nothing is called until confirmed.
struct PlayedOutConfirm: Equatable {
    private(set) var tracks: [CrateTrack]

    init(_ tracks: [CrateTrack]) { self.tracks = tracks }

    var title: String { "Mark as played out?" }

    var message: String {
        if tracks.count == 1 {
            let name = tracks[0].sender.trimmingCharacters(in: .whitespacesAndNewlines)
            return "We'll email \(name.isEmpty ? "the sender" : name) that you played their track. This can't be undone."
        }
        return "We'll email the senders of these \(tracks.count) tracks that you played them. This can't be undone."
    }

    var action: String { "Mark played out" }

    /// Hands back the tracks to mark, once: a second confirm (a double tap on the button) returns nothing.
    mutating func confirm() -> [CrateTrack] {
        defer { tracks = [] }
        return tracks
    }

    /// Cancel: nothing to mark.
    mutating func cancel() { tracks = [] }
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
        let playedOut = tracks.filter(\.playedOut).count
        let counts = [downloaded > 0 ? "\(downloaded) downloaded" : nil, playedOut > 0 ? "\(playedOut) played out" : nil]
            .compactMap { $0 }.joined(separator: " · ")
        return counts.isEmpty ? [first] : [first, counts]
    }

    /// "Ogbon · 122 BPM · 6:18", as a row's second line on the website's phone page.
    static func detail(_ t: CrateTrack) -> String {
        [t.artist, t.bpm.map { "\(Int($0.rounded())) BPM" }, t.duration.map(clock)].compactMap { $0 }.filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    /// As the website's fmtTime: "6:53".
    static func clock(_ seconds: Double) -> String {
        let whole = max(0, Int(seconds.rounded(.down)))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }

    /// A track's facts for Details, in the website's order, leaving out the empty ones.
    static func facts(_ t: CrateTrack) -> [(String, String)] {
        let arrived = t.createdAt > 0
            ? Date(timeIntervalSince1970: t.createdAt / 1000).formatted(.dateTime.day().month(.abbreviated).year()) : nil
        let status = [t.playedOut ? "Played out" : "Kept", t.downloaded ? "Downloaded" : t.played ? "Listened" : "Not played"]
        let all: [(String, String?)] = [
            ("Sent by", t.sender), ("Callout", t.collection), ("Genre", t.genre),
            ("BPM", t.bpm.map { "\(Int($0.rounded()))" }), ("Length", t.duration.map(clock)), ("Arrived", arrived),
            ("Status", status.joined(separator: " · ")), ("Played out note", t.playedOut ? t.playedOutNote : nil),
            ("Energy", t.energy.map { "E\($0)" }), ("Cues", t.cueCount > 0 ? "\(t.cueCount)" : nil),
        ]
        return all.compactMap { k, v in v.flatMap { $0.isEmpty ? nil : (k, $0) } }
    }

    /// The M3U8 playlist for a saved crate: one #EXTINF line and one file line per track. Artist and title come from
    /// senders, so every control character (CR, LF, U+2028, U+2029 included) goes and each is capped, so no sender
    /// can add a line of their own (a URL or a path) that DJ software would load.
    static func playlist(_ files: [(track: CrateTrack, file: String)]) -> String {
        let lines = files.flatMap { t, file in
            ["#EXTINF:\(Int(t.duration ?? -1)),\(playlistText(t.artist)) - \(playlistText(t.title))", playlistText(file)]
        }
        return (["#EXTM3U"] + lines).joined(separator: "\n") + "\n"
    }

    static func playlistText(_ raw: String) -> String {
        let banned = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "\u{2028}\u{2029}"))
        let flat = String(raw.unicodeScalars.map { banned.contains($0) ? " " : Character($0) })
        return String(flat.trimmingCharacters(in: .whitespaces).prefix(200))
    }

    /// The file name a saved original gets: only letters, digits, spaces and a few safe marks, never a path.
    static func safeFileName(_ raw: String, fallback: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_.()&'"))
        var cleaned = String(raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" })
        while cleaned.contains("..") { cleaned = cleaned.replacingOccurrences(of: "..", with: ".") }
        cleaned = cleaned.trimmingCharacters(in: CharacterSet(charactersIn: " ."))
        return cleaned.isEmpty ? fallback : String(cleaned.prefix(120))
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


extension CrateTrack: Decodable {
    enum CodingKeys: String, CodingKey {
        case id, title, artist, sender, genre, duration, bpm, downloaded, collection, createdAt, played, energy, cueCount,
             playedOut, playedOutNote, setsOk, canReply
    }

    /// The fields added for the full Prepare page are optional, so an older server still loads the crate.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        artist = try c.decode(String.self, forKey: .artist)
        sender = try c.decode(String.self, forKey: .sender)
        genre = try c.decodeIfPresent(String.self, forKey: .genre) ?? ""
        duration = try c.decodeIfPresent(Double.self, forKey: .duration)
        bpm = try c.decodeIfPresent(Double.self, forKey: .bpm)
        downloaded = try c.decodeIfPresent(Bool.self, forKey: .downloaded) ?? false
        collection = try c.decodeIfPresent(String.self, forKey: .collection)
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
        played = try c.decodeIfPresent(Bool.self, forKey: .played) ?? false
        energy = try c.decodeIfPresent(Int.self, forKey: .energy)
        cueCount = try c.decodeIfPresent(Int.self, forKey: .cueCount) ?? 0
        playedOut = try c.decodeIfPresent(Bool.self, forKey: .playedOut) ?? false
        playedOutNote = try c.decodeIfPresent(String.self, forKey: .playedOutNote) ?? ""
        setsOk = try c.decodeIfPresent(Bool.self, forKey: .setsOk) ?? false
        canReply = try c.decodeIfPresent(Bool.self, forKey: .canReply) ?? false
    }
}

/// Prepare's whole page: the tracks, up to four short-lived cover links, and what you may do.
struct CrateInfo: Decodable, Equatable, Sendable {
    var tracks: [CrateTrack]
    var arts: [String] = []
    var canMark = false
    var canClear = false

    enum CodingKeys: String, CodingKey { case tracks, arts, canMark, canClear }

    init(tracks: [CrateTrack], arts: [String] = [], canMark: Bool = false, canClear: Bool = false) {
        self.tracks = tracks; self.arts = arts; self.canMark = canMark; self.canClear = canClear
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tracks = try c.decode([CrateTrack].self, forKey: .tracks)
        arts = try c.decodeIfPresent([String].self, forKey: .arts) ?? []
        canMark = try c.decodeIfPresent(Bool.self, forKey: .canMark) ?? false
        canClear = try c.decodeIfPresent(Bool.self, forKey: .canClear) ?? false
    }

    /// The cover links that are https, so nothing loads in the clear.
    var coverURLs: [URL] { arts.compactMap { URL(string: $0) }.filter { $0.scheme == "https" }.prefix(4).map { $0 } }
}

/// What a reply did, as the website says it: sent, held for approval, a repeat, or refused (a limit).
struct ReplyOutcome: Decodable, Equatable, Sendable {
    let status: String
    let message: String
}

/// A short-lived link to an original file, and the name to save it under.
enum ProjectTrackTarget: String, Sendable { case review, prepare }

struct ProjectTrackAdded: Decodable, Equatable, Sendable {
    let trackId: Int
    let already: Bool
}

/// The track ··· menus on callout and project pages (track-menus spec v1, owner approved 10 Dec). Only the items whose
/// app call exists are offered; the rest come with their calls. The server checks every role.
enum TrackMenu {
    static let addToQueue = "Add to review queue"
    static let addToPrepare = "Add to Prepare"
    static let openInQueue = "Open in Queue"
    static let download = "Download"
    static let copyLink = "Copy link"
    static let linkCopied = "Link copied. It opens this track for people on this desk."
    static let failed = "Couldn't do that. Try again."
    // Add a note: the website's note box words; the toast is the app's (owner approved with spec v2, 10 Dec).
    static let addNote = "Add a note"
    static let noteLabel = "Private note, never sent to the sender"
    static let saveNote = "Save note"
    static let savingNote = "Saving…"
    static let noteSaved = "Note saved"
    static let noteLimit = 4000
    static let moveToCallout = "Move to callout"

    static func moved(_ title: String, to callout: String) -> String { "Moved \(title) to \(callout)" }

    // The team group (spec v2): only on a desk with a team.
    static let teamNote = "Only you and the team see comments and the shortlist."
    static let shortlist = "Shortlist"
    static let commentForTeam = "Comment for the team"
    static let comment = "Comment"
    static let posting = "Posting…"
    static let commentLimit = 1000

    static func shortlisted(by name: String) -> String { "Shortlisted by \(name)" }

    /// The comment as the server keeps it: trimmed, at most 1000 characters.
    static func comment(_ text: String) -> String {
        String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(commentLimit))
    }

    /// The note as the server keeps it: trimmed, at most 4000 characters. Empty means there's nothing to save.
    static func note(_ text: String) -> String {
        String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(noteLimit))
    }

    /// The callouts a track can move to: every other callout on the desk, in the list's order.
    static func moveTargets(_ all: [CollectionSummary], from current: Int) -> [CollectionSummary] {
        all.filter { $0.id != current }
    }

    static func more(_ title: String) -> String { "More for \(title)" }

    /// The toast after an Add, in the website's words.
    static func added(_ title: String, to target: ProjectTrackTarget, already: Bool) -> String {
        switch target {
        case .review: already ? "\(title) is already in your review queue" : "Added \(title) to your review queue"
        case .prepare: "Added \(title) to Prepare"
        }
    }

    /// Open in Queue only for a track still waiting there; a decided track has left the Queue.
    static func opensInQueue(decision: String?) -> Bool { decision != "kept" && decision != "passed" }
}

/// Files exported from the app's temporary space (a crate, a downloaded track) each sit in their own folder there.
/// Files keeps its own copy, so once the picker closes (saved or cancelled) that folder is deleted: no unreleased
/// track stays on the phone.
enum TempExport {
    /// The folder directly under `temp` that holds `url`, or nil when `url` isn't inside `temp`.
    static func folder(of url: URL, in temp: URL) -> URL? {
        // Compared as built (both come from temporaryDirectory); standardizing can drop "/private" from one side only.
        let base = temp.pathComponents
        let parts = url.pathComponents
        guard !parts.contains(".."), !parts.contains("."),
              parts.count > base.count + 1, Array(parts.prefix(base.count)) == base else { return nil }
        return temp.appendingPathComponent(parts[base.count], isDirectory: true)
    }

    static func cleanUp(_ url: URL, temp: URL = FileManager.default.temporaryDirectory) {
        guard let dir = folder(of: url, in: temp) else { return }
        try? FileManager.default.removeItem(at: dir)
    }
}

struct DownloadLink: Decodable, Equatable, Sendable {
    let url: String
    let fileName: String
}

private struct OK: Decodable {}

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

    /// A new send to the same person: every detail of the last one goes.
    mutating func startOver(asksPlay: Bool) {
        self = SendForm(to: to, play: asksPlay ? "evaluation" : nil)
    }
}

struct UploadStart: Decodable, Sendable {
    struct Target: Decodable, Sendable { let url: String; let headers: [String: String] }
    let uploadId: String
    let target: Target
}

/// The server's refusal of a send's last step: the status, and its own words if it sent any. The only error that can
/// say what became of the track (board #581).
struct SendRefusal: LocalizedError, Equatable, Sendable {
    let status: Int
    let words: String?
    var errorDescription: String? { words ?? FloorTestError.noWords }
}

enum SendOutcome: Equatable, Sendable {
    /// The receipt's token; nil when the answer came on a background wake, which keeps no receipt on the phone.
    case sent(receipt: String?)
    case held(String)
}

/// The Send page's words and choices, in the website's words (src/app/[handle]/Choice.tsx).
enum SendEntry {
    /// The largest file the desk takes (MAX_UPLOAD_BYTES).
    static let maxBytes = 250 * 1024 * 1024
    static let tooBig = "That file is over 250 MB. Send an MP3 or a smaller WAV."
    static let wrongType = "Only WAV and MP3 files are accepted."
    static let uploadFailed = "The upload stopped, so nothing was sent. Check your connection and send it again."
    /// The server's answer while another completion of the same upload is still working (src/lib/intake.ts BEING_SAVED).
    static let beingSaved = "This file is already being saved."
    /// Seconds between asks after "already being saved": about 46 s in all, then the server's words show.
    static let beingSavedWaits: [UInt64] = [2, 4, 8, 8, 8, 8, 8]
    /// No new ask starts later than this many seconds after the first.
    static let beingSavedDeadline: TimeInterval = 60
    static let heldFallback = "Your track is in. It's being checked and arrives within about 20 minutes."

    // The file reached storage but the last step wasn't confirmed (board #581).
    /// Shown while the app asks again.
    static let notConfirmedChecking = "Your track is uploaded. We couldn't confirm it arrived yet, so we're checking again."
    /// Shown once the automatic asks are done, next to Check again.
    static let notConfirmedIdle = "Your track is uploaded. We couldn't confirm it arrived yet. Check again in a moment."
    static let checkAgain = "Check again"
    /// Past the Check again window: the track may be there, so look before sending it again.
    static let notConfirmedLate = "Your track is uploaded, but we couldn't confirm it arrived. Check your sends before sending it again."
    static let seeSends = "See your sends"
    static let sendAnother = "Send another"

    /// The line under "Sent". A name takes "has" (owner, 19 Dec); no name is known after the app was closed.
    static func sentLine(to name: String?) -> String {
        let name = (name ?? "").trimmingCharacters(in: .whitespaces)
        return "\(name.isEmpty ? "They have" : "\(name) has") it. Your receipt shows when it's played, downloaded or replied to."
    }

    // A proposal waiting on the owner: these five lines live here only, so the answer changes one place.
    /// The upload's end wasn't seen, so nothing is claimed about the file: while the app asks, after it, and past the
    /// Check again window.
    static let unseenChecking = "We couldn't confirm your track arrived yet, so we're checking again."
    static let unseenIdle = "We couldn't confirm your track arrived. Check again in a moment."
    static let unseenLate = "We couldn't confirm your track arrived. Check your sends before sending it again."
    /// An answer from before the app was last closed: the server's own words aren't kept on the phone.
    static let refusedEarlier = "Your track wasn't sent. You can send it again."
    static let heldEarlier = "Your track was received and sent for checking."

    /// The notice's words: what's known about the file, and whether the app is asking or may ask again.
    static func notice(uploaded: Bool, checking: Bool, canCheck: Bool) -> String {
        if checking { return uploaded ? notConfirmedChecking : unseenChecking }
        if canCheck { return uploaded ? notConfirmedIdle : unseenIdle }
        return uploaded ? notConfirmedLate : unseenLate
    }
    /// Seconds before each automatic ask again. Asking again is safe: the server answers a repeat of the same upload with
    /// the same track and receipt, and sends no second email.
    static let confirmWaits: [UInt64] = [5, 15, 30]

    /// A cancel: the screen went, the time ran out, or the sign-in or desk changed.
    static func isCancel(_ error: Error) -> Bool {
        error is CancellationError || (error as? URLError)?.code == .cancelled
    }

    /// After the file reached storage, whether a failed last step leaves the track's fate open (it may be on the desk
    /// already). Only the last step's own refusal, below 500 and in the server's words, is a real answer; a server error
    /// isn't, whatever it says, because an earlier ask may have saved the track. After the first ask, a 403 or 404 isn't
    /// either: the server gives those before it looks for the track.
    static func leavesItOpen(_ error: Error, firstAsk: Bool = false) -> Bool {
        if isCancel(error) { return false }
        guard let refusal = error as? SendRefusal, refusal.status < 500, let words = refusal.words else { return true }
        if !firstAsk, refusal.status == 403 || refusal.status == 404 { return true }
        return words == beingSaved
    }

    /// What a failed last step means for a send whose file is already in storage. Only `.answer` may say nothing was
    /// sent; every other case keeps the track's fate open or drops the notice.
    enum AfterUpload: Equatable { case stale, cancelled, open, answer }

    /// `sameScope`: still the desk and sign-in the send started on. A changed scope drops the notice whatever the error.
    static func afterUpload(_ error: Error, sameScope: Bool, firstAsk: Bool = false) -> AfterUpload {
        guard sameScope else { return .stale }
        if isCancel(error) { return .cancelled }
        return leavesItOpen(error, firstAsk: firstAsk) ? .open : .answer
    }

    /// Check again is offered for this long after the upload. Past the server's 2-hour upload window a repeat answers
    /// "expired, nothing was sent" even when the track arrived, so the app stops asking well before that.
    static let checkAgainWindow: TimeInterval = 100 * 60

    static func canCheckAgain(since: Date, now: Date = Date()) -> Bool {
        now.timeIntervalSince(since) < checkAgainWindow
    }

    /// Asks the last step again after each wait, while the answer stays open. Answers the outcome; throws a real answer
    /// at once, a cancel at once, or the last open error once the waits are used up.
    @MainActor
    static func confirm(waits: [UInt64] = confirmWaits,
                        keepGoing: () -> Bool,
                        sleep: (UInt64) async throws -> Void = { try await Task.sleep(nanoseconds: $0) },
                        ask: () async throws -> SendOutcome) async throws -> SendOutcome {
        var last: Error = FloorTestError.message(FloorTestError.noWords)
        for wait in waits {
            try await sleep(wait * 1_000_000_000)
            try Task.checkCancellation()
            guard keepGoing() else { throw CancellationError() }
            do {
                return try await ask()
            } catch {
                guard !isCancel(error), leavesItOpen(error) else { throw error }
                last = error
            }
        }
        throw last
    }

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

/// Back by swiping in from the left edge, as iOS pages do (board #201): only a mostly sideways drag that starts at the
/// edge counts, so scrolling, text selection and the fields' own gestures are left alone.
enum EdgeSwipe {
    static let edge: Double = 24
    static let minDistance: Double = 80
    static let maxDrift: Double = 60

    static func isBack(startX: Double, dx: Double, dy: Double) -> Bool {
        startX < edge && dx > minDistance && abs(dy) < maxDrift
    }
}

/// The share card's two shapes (Jessy's spec #345): Story is the default and is remembered.
enum CardFormat: String, CaseIterable, Sendable { case story, square }

/// The card's colourway (owner, 6 Dec, direction A): Night by default, Day on the dots under the preview.
enum CardTheme: String, CaseIterable, Sendable { case night, day }

/// Why a card didn't come (board #346, Jessy's spec #345). `dropped` means that choice can't be shared, so the picker
/// drops it and moves on; `retry` keeps it, with a line to try again.
enum ShareCardFailure: Error, Equatable {
    case dropped(String)
    case retry(String)

    var words: String {
        switch self { case .dropped(let words), .retry(let words): words }
    }
}

enum ShareCardRequest {
    static let timeout: TimeInterval = 15

    /// What Save says once Photos has answered: success only when the card really landed.
    static func saveWords(allowed: Bool, saved: Bool) -> String {
        guard allowed else { return "Couldn't save. Allow Photos access in Settings." }
        return saved ? "Saved to Photos" : "Couldn't save the card. Try again."
    }

    static func query(_ target: ShareTarget, format: CardFormat, theme: CardTheme) -> String {
        let base = "format=\(format.rawValue)&theme=\(theme.rawValue)"
        switch target {
        case .link: return "kind=link&" + base
        case .callout(let id, _): return "kind=callout&" + base + "&id=\(id)"
        }
    }

    /// 409 reasons are the website's: not_open, paused, closed, full, unavailable (BACKEND, 6 Dec).
    static func failure(status: Int, reason: String?, link: Bool = false) -> ShareCardFailure {
        if link, status == 409, reason == "paused" || reason == "not_open" { return .dropped("Your link is closed for tracks.") }
        return switch (status, reason) {
        case (409, "closed"): .dropped("This callout has closed, so there's no card to share.")
        case (409, "full"): .dropped("This callout is full, so there's no card to share.")
        case (409, "paused"): .dropped("This callout is paused. Open it again to share a card.")
        case (409, "invite-only"): .dropped("Cards are off while FloorTest is invite-only. Share the link instead.")
        case (409, _), (404, _), (400, _), (403, _): .dropped("This callout can't be shared right now.")
        case (429, _): .retry("Too many cards just now. Try again in a minute.")
        default: .retry("Couldn't make the card. Check your connection and try again.")
        }
    }

    /// WhatsApp's own link: it opens a new chat with the words and the link filled in (no image; More sends the card).
    static func whatsAppURL(_ text: String) -> URL? {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~'")
        guard let encoded = text.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "whatsapp://send?text=" + encoded)
    }

    /// What More says when the caption went to the clipboard, so it never happens silently.
    static let captionCopied = "Caption copied. Paste it with the card."

    static func linkCaption(_ link: String) -> String {
        "Send me your track here: \(link). You'll know when I've listened."
    }

    /// The words posted with the card; a callout's match the website's cardCaption. The link is the one printed on the card.
    static func caption(_ target: ShareTarget, link: String) -> String {
        switch target {
        case .link: linkCaption(link)
        case .callout(_, let name): "Sending me music for \(name)? Send the track here: \(link). You'll know when I've listened."
        }
    }
}

// MARK: Search

/// What the Search screen gets back (GET /api/v1/search): up to 6 tracks then up to 4 contacts, already in order.
/// `query` is the words searched, trimmed and lower-cased, so a late answer to older typing can be told apart.
struct SearchResults: Decodable, Equatable {
    /// One result as the server sends it; `title` and `detail` are already worded for the row.
    struct Item: Decodable, Identifiable, Equatable {
        let kind: String
        let id: Int
        let title: String
        let detail: String

        /// Enough of a track for the shared player; the audio link is asked for when it plays.
        var floorTrack: FloorTrack {
            FloorTrack(id: id, title: title, artist: "", genre: "", bpm: nil, duration: nil, setsOk: false,
                       createdAt: 0, sender: detail, collection: nil, audio: "/api/v1/tracks/\(id)/audio")
        }
    }

    let query: String
    let results: [Item]

    var tracks: [Item] { results.filter { $0.kind == "track" } }
    /// Text only: contacts don't open anything yet (the contacts screen is parked).
    var contacts: [Item] { results.filter { $0.kind == "contact" } }
    /// Kinds this app doesn't know are left out, so "empty" means nothing it can show.
    var isEmpty: Bool { tracks.isEmpty && contacts.isEmpty }

    /// True when this answer is for the words now in the field (replies to older typing are dropped).
    func answers(_ fieldText: String) -> Bool {
        query == fieldText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}

/// The chips under the search field (owner's reference, 6 Dec): all results, or one section only.
enum SearchScope: String, CaseIterable, Identifiable {
    case all = "All", tracks = "Tracks", contacts = "Contacts"
    var id: String { rawValue }

    func tracks(_ results: SearchResults) -> [SearchResults.Item] { self == .contacts ? [] : results.tracks }
    func contacts(_ results: SearchResults) -> [SearchResults.Item] { self == .tracks ? [] : results.contacts }
}

/// The Search screen's rules, kept out of the view so they can be tested (design spec, 6 Dec).
enum SearchQuery {
    /// Fewer letters than this ask nothing of the server.
    static let minimumLength = 2
    /// Wait after the last keystroke before asking (search-as-you-type is the one place a debounce is allowed).
    static let debounceNanoseconds: UInt64 = 300_000_000
    static let timeout: TimeInterval = 15
    /// The server refuses more than this after trimming ("Search is too long."), so the field stops here.
    static let maximumLength = 100

    /// The field text, cut to the longest search the server takes.
    static func capped(_ text: String) -> String { String(text.prefix(maximumLength)) }

    /// The words when a search fails: the server's own (busy, too many, too long) when it sent some, otherwise the
    /// connection wording.
    static func failureWords(_ error: Error) -> String {
        if case FloorTestError.message(let words) = error, !words.isEmpty, words != FloorTestError.noWords { return words }
        return "Search didn't load. Check your connection and try again."
    }

    /// The words to send, trimmed; nil when too short to search.
    static func cleaned(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.count >= minimumLength ? trimmed : nil
    }

    /// `q=` with everything but letters, digits and -._~ escaped, so "+" and "&" reach the server as typed.
    static func percentEncodedQuery(_ query: String) -> String {
        // ASCII only: CharacterSet.alphanumerics would leave "é" raw, and URLComponents refuses a raw "é".
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        return "q=" + (query.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")
    }

    /// Read out when results land.
    static func announcement(_ results: SearchResults) -> String {
        if results.isEmpty { return "No results" }
        func count(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }
        return "\(count(results.tracks.count, "track")), \(count(results.contacts.count, "contact"))"
    }

    /// Where the typed words appear in a row's text, case and accents ignored, so they can be shown in bold.
    static func matches(of query: String, in text: String) -> [Range<String.Index>] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        var found: [Range<String.Index>] = []
        var from = text.startIndex
        while from < text.endIndex,
              let hit = text.range(of: needle, options: [.caseInsensitive, .diacriticInsensitive], range: from..<text.endIndex) {
            found.append(hit)
            from = hit.upperBound
        }
        return found
    }

    static func noResults(_ query: String) -> String { "No tracks or contacts match \u{201C}\(query)\u{201D}." }
}

/// The artwork sizes the app asks for. `thumb` is a 192px WebP on every art route. `large` is the stored artwork (at
/// most 1000px) as WebP, answered directly (no redirect), but only on the project and callout cover routes so far
/// (board #411, piece 1); anywhere else an unknown size means the full route's redirect, which the app refuses.
enum ArtSize: String {
    /// A small copy made at list-row size, for small spots (owner, 8 Dec: 3b).
    case thumb
    /// A 1080 px copy made from the uploaded picture: as sharp as the original on a tile or a page header, a fraction
    /// of the bytes (owner, 8 Dec: option 1).
    case large
    /// The stored picture as uploaded, sent as it is, where it fills the screen (owner, 8 Dec: option 1).
    case original

    /// The size to send for `path`: `large` or `original` only on the art routes that serve them, otherwise `thumb`.
    static func served(_ wanted: ArtSize, for path: String) -> ArtSize {
        guard wanted != .thumb else { return .thumb }
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        // "", "api", "v1", "projects" | "collections" | "tracks", <id>, "art"
        guard parts.count == 6, parts[0].isEmpty, parts[1] == "api", parts[2] == "v1",
              parts[3] == "projects" || parts[3] == "collections" || parts[3] == "tracks",
              !parts[4].isEmpty, parts[4].allSatisfy(\.isNumber), parts[5] == "art"
        else { return .thumb }
        return wanted
    }
}

// MARK: Notifications (board #324)

/// One row of the Notifications list: a notice from the website bell. `href` is always a path on FloorTest.
struct AppNotice: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let detail: String
    let href: String
    /// When it happened, in milliseconds since 1970.
    let at: Double
    let unread: Bool
    /// "info" or "alert"; an alert is a live problem that stays until it is fixed.
    let tone: String

    var isAlert: Bool { tone == "alert" }
}

struct NoticesPage: Decodable, Sendable {
    let unread: Int
    let items: [AppNotice]
    /// The cursor for the next, older page; nil on the last page.
    var next: String? = nil
}

/// Where a notice opens in the app. The Queue opens at its top card (it can't yet jump to one track); a link the app
/// doesn't know, or one that isn't a plain FloorTest path, opens nothing.
enum NoticeLink: Equatable, Sendable {
    case queue, collection(Int), collections, floor, none

    static func destination(_ href: String) -> NoticeLink {
        guard href.hasPrefix("/"), !href.hasPrefix("//"), !href.contains("\\"),
              let parts = URLComponents(string: href), parts.scheme == nil, parts.host == nil
        else { return .none }
        let segments = parts.path.split(separator: "/").map(String.init)
        guard segments.first == "dashboard" else { return .none }
        switch Array(segments.dropFirst()) {
        case ["review"]: return .queue
        case ["floor"]: return .floor
        case ["collections"]: return .collections
        case let rest where rest.count == 2 && rest[0] == "collections":
            guard let id = Int(rest[1]), id > 0, rest[1].allSatisfy(\.isNumber) else { return .none }
            return .collection(id)
        default: return .none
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
    /// App Store subscriptions carry on after the account goes (board #486, words the owner picked 10 Dec). The app
    /// can't yet tell who bought one in the App Store, so everyone sees it.
    static let subscriptionNote = "Deleting your account doesn't cancel a subscription bought through the App Store. Cancel it with Apple, or you'll keep being charged."
    static let manageSubscriptions = "Manage subscriptions"
    static let manageSubscriptionsHint = "Opens the App Store"
    static let manageSubscriptionsURL = URL(string: "https://apps.apple.com/account/subscriptions")!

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

// MARK: Sign-in and security, Phase A (board #470)

/// GET /api/v1/settings/security. Dates are epoch milliseconds. Phase A uses the devices and sign-in alerts; the rest
/// waits for Phase B.
struct SecurityOverview: Decodable, Equatable, Sendable {
    let email: String
    let twoFactor: Bool
    let signinAlerts: Bool
    let devices: [SecurityDevice]
}

struct SecurityDevice: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let device: String
    let app: Bool
    let current: Bool
    let signedIn: Double
    let lastUsed: Double?
}

/// The password check every protected change sends: the password, and the two-step code when two-step is on.
struct StepUp: Encodable, Sendable {
    let password: String
    let code: String?
}

struct SignedOutOthers: Decodable, Sendable {
    let ended: Int
    let accessToken: String
    let refreshToken: String
    let expiresIn: Int
}

/// The screen's words and rules (spec v3, words approved by the owner, 10 Dec), kept out of the view so they can be
/// tested.
enum SecurityScreen {
    static let title = "Sign-in and security"
    static let rowSub = "Email, password and devices"
    static let loadFailed = "Can't load your sign-in settings."
    static let offline = "You're offline. Changes wait until you're back."
    static let onlyHere = "Only signed in on this iPhone."
    static let deviceGone = "That device wasn't found."
    static let signOutOthers = "Sign out other devices"
    static let signOutOthersTitle = "Sign out other devices?"
    static let signOutOthersMessage =
        "Every other phone and browser signed in to your account is signed out. This iPhone stays signed in."
    static let confirmTitle = "First, confirm it's you."
    static let alertsTitle = "Sign-in alerts"
    static let alertsSub = "An email each time your account is signed in to, with the device and time."
    static let alertsOffTitle = "Turn off sign-in alerts?"
    static let alertsOffButton = "Turn off alerts"
    /// Devices shown before "Show all {n}".
    static let shownDevices = 5

    static func isDeviceID(_ id: String) -> Bool {
        id.count == 32 && id.allSatisfy { ("0"..."9").contains($0) || ("a"..."f").contains($0) }
    }

    /// This iPhone first, then the rest as the server listed them (most recent first).
    static func ordered(_ devices: [SecurityDevice]) -> [SecurityDevice] {
        devices.filter(\.current) + devices.filter { !$0.current }
    }

    /// "Signed in 3 Dec, last used 9 Dec", the last part only when it is another day; app sign-ins say so first.
    static func detail(_ d: SecurityDevice, calendar: Calendar = .current, format: (Date) -> String = day) -> String {
        let signed = Date(timeIntervalSince1970: d.signedIn / 1000)
        var line = "Signed in \(format(signed))"
        if let used = d.lastUsed.map({ Date(timeIntervalSince1970: $0 / 1000) }), !calendar.isDate(used, inSameDayAs: signed) {
            line += ", last used \(format(used))"
        }
        return d.app && d.device != "FloorTest app" ? "FloorTest app, " + line.prefix(1).lowercased() + line.dropFirst() : line
    }

    static func day(_ date: Date) -> String {
        let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
        return sameYear ? date.formatted(.dateTime.day().month(.abbreviated))
                        : date.formatted(.dateTime.day().month(.abbreviated).year())
    }

    static func signedOutOne(_ device: String) -> String { "Signed out \(device)" }

    static func signedOutOthers(_ n: Int) -> String {
        n == 0 ? "No other devices were signed in" : n == 1 ? "Signed out 1 other device" : "Signed out \(n) other devices"
    }

    /// The server's one answer to a wrong password or code (told apart by its words, not the 403).
    static let stepUpRefused = "That password or code isn't right."
    /// Sign out other devices sent, but the answer never came back (owner's words, 10 Dec, board #470).
    static let unconfirmed = "We couldn't confirm it went through. If this iPhone asks you to sign in again, your other devices were signed out."
    /// Anything unexpected: fixed words, never a system error's text (owner's words, 10 Dec, board #470).
    static let somethingWrong = "Something went wrong. Try again."

    /// What the confirm sheet shows for a refusal: the approved "Nothing changed" words for a wrong password or code,
    /// otherwise the server's own words.
    static func confirmFailure(_ serverWords: String, twoStep: Bool) -> String {
        serverWords == stepUpRefused ? checkFailed(twoStep: twoStep) : serverWords
    }

    /// A wrong password or code: nothing changed.
    static func checkFailed(twoStep: Bool) -> String {
        twoStep ? "Nothing changed. Check your password and use a fresh code, then try again."
                : "Nothing changed. Check your password and try again."
    }

    /// "Too many tries. Wait {n} minutes and try again." from Retry-After seconds (an hour when it's missing).
    static func tooMany(retryAfter: Int?) -> String {
        let minutes = max(1, Int((Double(retryAfter ?? 3600) / 60).rounded(.up)))
        return "Too many tries. Wait \(minutes) minute\(minutes == 1 ? "" : "s") and try again."
    }
}

// MARK: Switch desk (board #472, spec v3, owner "Words ok" 10 Dec)

/// One desk the person can work on. Their own desk has role "owner".
struct Desk: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let name: String
    let role: String

    /// "Owner", "A&R / Admin" or "Member", in the website's words.
    var roleLabel: String {
        switch role {
        case "owner": "Owner"
        case "admin": "A&R / Admin"
        default: "Member"
        }
    }
}

/// Which desk the app works on: nil for the person's own. Only the desk's id is kept on the phone (to reopen on the
/// last desk used); nothing from a team desk is stored. Every desk request names it in the header, and the server
/// checks it fresh each time.
final class DeskChoice: @unchecked Sendable {
    static let shared = DeskChoice()
    static let header = "x-floortest-desk"
    static let key = "desk.current"
    private let lock = NSLock()
    private let defaults: UserDefaults
    private var id: Int?

    private let cache: DeskCache

    init(defaults: UserDefaults = .standard, cache: DeskCache = .shared) {
        self.defaults = defaults
        self.cache = cache
        id = Self.saved(in: defaults)
    }

    /// The open team desk. None in memory is looked up again: the app can start before the saved one can be read.
    var current: Int? {
        lock.lock(); defer { lock.unlock() }
        if id == nil { id = Self.saved(in: defaults) }
        return id
    }

    private static func saved(in defaults: UserDefaults) -> Int? {
        let saved = defaults.integer(forKey: key)
        return saved > 0 ? saved : nil
    }

    func set(_ desk: Int?) {
        lock.lock()
        id = desk
        if let desk { defaults.set(desk, forKey: Self.key) } else { defaults.removeObject(forKey: Self.key) }
        lock.unlock()
        // Every desk change and every sign-out comes through here: the copies kept on this phone go (Safety, board
        // #560). Outside this lock: the cache never takes it while holding its own, and neither does this.
        cache.wipe()
    }

    /// The header value for a request, or nil: never on the person's own desk, and never on person routes (sign-in,
    /// Terms, the desk list), which act on the person whatever desk is open.
    func header(for path: String) -> String? { Self.header(for: path, desk: current) }

    static func header(for path: String, desk: Int?) -> String? {
        guard let desk, !personOnly(path) else { return nil }
        return String(desk)
    }

    static func personOnly(_ path: String) -> Bool {
        path.hasPrefix("/api/v1/auth/") || path == "/api/v1/desks" || path == "/api/v1/terms"
    }
}

/// The desk a request is made on: the one open now, or the one its work started on.
enum RequestDesk: Sendable {
    case open
    case fixed(Int?)

    func header(for path: String) -> String? {
        switch self {
        case .open: return DeskChoice.shared.header(for: path)
        case .fixed(let desk): return DeskChoice.header(for: path, desk: desk)
        }
    }
}

/// The switcher's and the desk line's words (spec v3, approved).
enum DeskWords {
    static let switchDesk = "Switch desk"
    static let switchButton = "Switch"
    static let ownDesk = "Your own desk"
    static let loading = "Loading your desks"
    static let loadFailed = "Can't load your desks."
    static let offline = "You're offline. Switch when you're back."
    static let backHome = "Back on your own desk."

    static func deskName(_ name: String) -> String { "\(name)'s desk" }
    static func yours(_ name: String) -> String { "\(name) (yours)" }
    static func nowOn(_ name: String) -> String { "Now on \(name)'s desk." }
    static func cantOpen(current: String) -> String { "Can't open that desk right now. You're still on \(current)." }
    static func lost(_ name: String) -> String { "You're no longer on \(name)'s desk. You're back on your own desk." }

    /// The line on a team desk: "On {name}'s desk as a member" or "… as an A&R / Admin".
    static func line(_ desk: Desk) -> String {
        "On \(desk.name)'s desk as \(desk.role == "admin" ? "an A&R / Admin" : "a member")"
    }
}

/// One team comment on a track. The words stay plain text.
struct TeamComment: Decodable, Identifiable, Equatable, Sendable {
    let id: Int
    let body: String
    let author: String
}

// MARK: Played out list (board #473, spec v2, owner approved words and screens 10 Dec)

struct PlayedOutList: Decodable, Equatable, Sendable {
    struct Sender: Decodable, Equatable, Sendable {
        /// Groups tracks by sender within one answer (1, 2, 3...), never a stored id.
        let key: Int
        let name: String?
    }

    struct Track: Decodable, Equatable, Identifiable, Sendable {
        let id: Int
        let title: String
        let artist: String
        let bpm: Double?
        /// Nil for a copy added from Projects: no outside sender, nobody to tell.
        let sender: Sender?
    }

    /// The 14-day window, in ms.
    let from: Double
    let to: Double
    let tracks: [Track]
    let heldBack: [String]
    let senders: Int
    let promptOpen: Bool
}

struct PlayedOutResult: Decodable, Equatable, Sendable {
    struct Failed: Decodable, Equatable, Sendable {
        let id: Int
        let reason: String
    }

    let done: [Int]
    let failed: [Failed]
}

/// The screen's words (the website's own where it has them) and its counts.
enum PlayedOut {
    static let title = "What did you play?"
    static let row = "Played out"
    static let placeLabel = "Where (optional, the senders see it)"
    static let placeHint = "Sample Club, Saturday"
    static let placeLimit = 140
    static let counterFrom = 120
    static let tickWhatYouPlayed = "Tick what you played"
    static let confirmTitle = "Mark as played out?"
    static let confirmAction = "Mark played out"
    static let sending = "Telling them…"
    static let failed = "Couldn't tell the senders, so nothing changed. Try again."
    static let empty = "Nothing to mark. Tracks you keep show here for 14 days, so you can tell their senders when you play them out."
    static let loadFailed = "Can't load your kept tracks."
    static let offline = "You're offline. Tell them when you're back."
    static let tooMany = "Too many changes. Try again shortly."
    static let noneThisWeekend = "None this weekend"
    static let loading = "Loading your kept tracks"

    static func rowSub(_ count: Int) -> String {
        switch count {
        case 0: "No kept tracks to mark"
        case 1: "1 kept track still to mark"
        default: "\(count) kept tracks still to mark"
        }
    }

    static func window(from: Double, to: Double, calendar: Calendar = .current) -> String {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.setLocalizedDateFormatFromTemplate("d MMM")
        let a = f.string(from: Date(timeIntervalSince1970: from / 1000))
        let b = f.string(from: Date(timeIntervalSince1970: to / 1000))
        return "Kept in the last 14 days · \(a) to \(b)"
    }

    /// "{artist} · {bpm} BPM", or the artist alone when there's no BPM.
    static func line(_ t: PlayedOutList.Track) -> String {
        guard let bpm = t.bpm, bpm > 0 else { return t.artist }
        return "\(t.artist) · \(Int(bpm.rounded())) BPM"
    }

    static func heldBack(_ titles: [String]) -> String? {
        switch titles.count {
        case 0: return nil
        case 1: return "Not listed: \(titles[0]). Its sender asked for evaluation only, so ask before playing it out."
        default:
            return "Not listed: \(titles.joined(separator: ", ")). Their senders asked for evaluation only, so ask before playing them out."
        }
    }

    /// Senders who will actually get an email: two tracks from one sender count once; a track with no sender, none.
    static func senders(_ tracks: [PlayedOutList.Track]) -> Int {
        Set(tracks.compactMap { $0.sender?.key }).count
    }

    static func button(senders: Int) -> String {
        senders == 1 ? "Tell 1 sender: Played out" : "Tell \(senders) senders: Played out"
    }

    static func confirmMessage(_ ticked: [PlayedOutList.Track]) -> String {
        if ticked.count == 1 {
            let name = ticked[0].sender?.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return "We'll email \(name.isEmpty ? "the sender" : name) that you played their track. This can't be undone."
        }
        return "We'll email the senders of these \(ticked.count) tracks that you played them. This can't be undone."
    }

    static func done(senders: Int) -> String {
        senders == 1 ? "1 sender will see Played out" : "\(senders) senders will see Played out"
    }

    static func partial(marked: Int, failed: Int) -> String {
        "\(marked) marked. \(failed) couldn't be marked. Try those again."
    }

    /// The place, cut to the limit (the field also stops typing there).
    static func place(_ text: String) -> String { String(text.prefix(placeLimit)) }
}

