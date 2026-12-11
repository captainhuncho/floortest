import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Welcome back follows a sign-in made in the app (never a launch); the launch reads the Keychain before any request.
final class WelcomeBackTests: XCTestCase {
    private let saved = AppTokens(accessToken: "old", refreshToken: "r-old", expiresIn: 900)
    private let fresh = #"{"accessToken":"new","refreshToken":"r-new","expiresIn":900}"#
    private let joined = Date(timeIntervalSince1970: 1_791_028_800) // 3 Oct 2026, 12:00 UTC
    private var api: APIClient!
    private var log: RequestLog!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        api = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        log = RequestLog()
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        super.tearDown()
    }

    /// Refresh works; /me answers with `status` and `json`.
    private func server(meStatus status: Int, _ json: String, refreshStatus: Int = 200) {
        MockURLProtocol.handler = { [log, fresh] request in
            let path = request.url!.path
            log!.add(path)
            if path == "/api/v1/auth/refresh" {
                return Self.reply(request, refreshStatus, refreshStatus == 200 ? fresh : #"{"error":"ended"}"#)
            }
            return Self.reply(request, status, json)
        }
    }

    func testAfterASignInItGreetsWithNameAndJoinDate() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 200, #"{"id":1,"firstName":"Ama","name":"Ama Mensah","joinedAt":1791028800000}"#)
        _ = await core.loadSaved()

        let greeting = try await WelcomeBack.afterSignIn(core, api)

        XCTAssertEqual(greeting, WelcomeBack.Greeting(firstName: "Ama", joinedAt: joined))
        XCTAssertEqual(log.count("/api/v1/me"), 1)
    }

    func testMeFailingSkipsTheGreeting() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 500, #"{"error":"down"}"#)
        _ = await core.loadSaved()

        let greeting = try await WelcomeBack.afterSignIn(core, api)

        XCTAssertNil(greeting, "the greeting comes only from a successful /me")
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
    }

    func testTermsNeededIsPassedOnSoTheTermsComeFirst() async {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 403, #"{"error":"Accept the Terms","termsNeeded":true}"#)
        _ = await core.loadSaved()

        do {
            _ = try await WelcomeBack.afterSignIn(core, api)
            XCTFail("expected termsNeeded")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .termsNeeded)
        }
    }

    /// The launch's first step reads only the Keychain: no request, so the Floor can open before the network answers.
    func testLoadingTheSavedSignInMakesNoRequest() async {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 200, "{}")

        let found = await core.loadSaved()

        XCTAssertTrue(found)
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 0)
        XCTAssertEqual(log.count("/api/v1/me"), 0)
    }

    func testNothingSavedOpensTheStartScreen() async {
        let core = SessionCore(api: api, store: MemoryTokenStore())

        let found = await core.loadSaved()

        XCTAssertFalse(found)
        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
    }

    /// The second step, behind the Floor: a refused refresh signs out (the start screen follows); offline keeps it.
    func testARefusedRefreshAfterLaunchSignsOut() async {
        let store = MemoryTokenStore(saved)
        let core = SessionCore(api: api, store: store)
        server(meStatus: 200, "{}", refreshStatus: 401)
        _ = await core.loadSaved()

        await core.refreshSaved()

        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
        XCTAssertNil(store.current)
    }

    func testAServerErrorOnTheRefreshAfterLaunchKeepsTheSignIn() async {
        let store = MemoryTokenStore(saved)
        let core = SessionCore(api: api, store: store)
        server(meStatus: 200, "{}", refreshStatus: 500)
        _ = await core.loadSaved()

        await core.refreshSaved()

        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
        XCTAssertEqual(store.current, saved)
    }

    func testOfflineAtLaunchKeepsTheTokens() async {
        let store = MemoryTokenStore(saved)
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { [log] request in
            log!.add(request.url!.path)
            throw URLError(.notConnectedToInternet)
        }
        _ = await core.loadSaved()

        await core.refreshSaved()

        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
        XCTAssertEqual(store.current, saved)
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 1, "tried once, no retry")
    }

    /// The launch refresh and a Floor call meeting a 401 at the same moment send the refresh token once.
    func testAFloor401AndTheLaunchRefreshShareOneRefresh() async throws {
        let store = MemoryTokenStore(saved)
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { [log, fresh] request in
            log!.add(request.url!.path)
            if request.url!.path == "/api/v1/auth/refresh" { return Self.reply(request, 200, fresh) }
            let bearer = request.value(forHTTPHeaderField: "Authorization")
            return bearer == "Bearer new" ? Self.reply(request, 200, #"{"firstName":"Ama"}"#) : Self.reply(request, 401, #"{"error":"expired"}"#)
        }
        _ = await core.loadSaved()

        async let background: Void = core.refreshSaved()
        async let floor = core.access { [api] in try await api!.me(token: $0) }
        let (_, me) = try await (background, floor)

        XCTAssertEqual(me.firstName, "Ama")
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 1, "never two refreshes with the same token")
        XCTAssertEqual(store.current?.refreshToken, "r-new")
    }

    func testTheAPISessionKeepsNoCache() {
        let configuration = APIClient.uncachedSession().configuration
        XCTAssertNil(configuration.urlCache, "no /api/v1 response is cached in memory or on disk")
        XCTAssertEqual(configuration.requestCachePolicy, .reloadIgnoringLocalCacheData)
    }

    func testSignedFilesAreFetchedWithoutACache() {
        let configuration = APIClient.fileSession.configuration
        XCTAssertNil(configuration.urlCache, "a desk's track file never stays in a cache after a switch or a lost desk")
        XCTAssertEqual(configuration.requestCachePolicy, .reloadIgnoringLocalCacheData)
        XCTAssertFalse(APIClient.fileSession === URLSession.shared)
    }

    func testJoinedAtReadsMillisecondsStringsAndISODates() throws {
        func decode(_ json: String) throws -> Me { try JSONDecoder().decode(Me.self, from: Data(json.utf8)) }
        XCTAssertEqual(try decode(#"{"joinedAt":1791028800000}"#).joinedAt, joined)
        XCTAssertEqual(try decode(#"{"joinedAt":"1791028800000"}"#).joinedAt, joined)
        XCTAssertEqual(try decode(#"{"joinedAt":"2026-10-03T12:00:00Z"}"#).joinedAt, joined)
        XCTAssertEqual(try decode(#"{"joinedAt":"2026-10-03T12:00:00.000Z"}"#).joinedAt, joined)
    }

    func testAnOlderServerWithoutJoinedAtStillDecodes() throws {
        func decode(_ json: String) throws -> Me { try JSONDecoder().decode(Me.self, from: Data(json.utf8)) }
        XCTAssertEqual(try decode(#"{"id":1,"firstName":"Ama"}"#), Me(firstName: "Ama", joinedAt: nil))
        XCTAssertEqual(try decode(#"{"joinedAt":null,"firstName":null}"#), Me(firstName: nil, joinedAt: nil))
        XCTAssertNil(try decode(#"{"joinedAt":"soon"}"#).joinedAt)
        XCTAssertNil(try decode(#"{"joinedAt":0}"#).joinedAt)
    }

    func testWords() {
        let utc = TimeZone(identifier: "UTC")!
        let en = Locale(identifier: "en_US")
        XCTAssertEqual(WelcomeBack.title(.init(firstName: "Ama", joinedAt: nil)), "Welcome back, Ama")
        XCTAssertEqual(WelcomeBack.title(.init(firstName: "  ", joinedAt: nil)), "Welcome back")
        XCTAssertEqual(WelcomeBack.title(.init(firstName: nil, joinedAt: nil)), "Welcome back")
        XCTAssertEqual(WelcomeBack.memberSince(.init(firstName: nil, joinedAt: joined), locale: en, timeZone: utc), "Member since October 2026")
        XCTAssertNil(WelcomeBack.memberSince(.init(firstName: "Ama", joinedAt: nil)))
        for words in [WelcomeBack.title(.init(firstName: "Ama", joinedAt: nil)), "Continue"] {
            XCTAssertFalse(words.contains("!"), "brand voice: no exclamation marks")
        }
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(json.utf8))
    }

    func testSendMusicShowsOnlyWhenTheServerSaysSo() throws {
        func decode(_ json: String) throws -> Me { try JSONDecoder().decode(Me.self, from: Data(json.utf8)) }
        XCTAssertTrue(try decode(#"{"firstName":"Ama","sendMusic":true}"#).sendMusic)
        XCTAssertFalse(try decode(#"{"firstName":"Ama","sendMusic":false}"#).sendMusic)
        // An older server that doesn't say keeps Send hidden, as the website does while the switch is off.
        XCTAssertFalse(try decode(#"{"firstName":"Ama"}"#).sendMusic)
        XCTAssertFalse(try decode(#"{"sendMusic":"yes"}"#).sendMusic)
    }
}
