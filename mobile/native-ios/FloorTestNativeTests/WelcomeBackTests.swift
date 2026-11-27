import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Welcome back shows only on a cold launch with a saved sign-in, and is skipped whenever /me can't be read.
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

    func testColdLaunchWithASavedSignInGreetsWithNameAndJoinDate() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 200, #"{"id":1,"firstName":"Ama","name":"Ama Mensah","joinedAt":1791028800000}"#)

        let greeting = try await WelcomeBack.onLaunch(core, api)

        XCTAssertEqual(greeting, WelcomeBack.Greeting(firstName: "Ama", joinedAt: joined))
        XCTAssertEqual(log.count("/api/v1/me"), 1)
    }

    func testNoSavedSignInSkipsItAndNeverAsks() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore())
        server(meStatus: 200, #"{"firstName":"Ama","joinedAt":1791028800000}"#)

        let greeting = try await WelcomeBack.onLaunch(core, api)

        XCTAssertNil(greeting)
        XCTAssertEqual(log.count("/api/v1/me"), 0)
    }

    func testAnEndedSavedSignInSkipsItAndSignsOut() async throws {
        let store = MemoryTokenStore(saved)
        let core = SessionCore(api: api, store: store)
        server(meStatus: 200, #"{"firstName":"Ama"}"#, refreshStatus: 401)

        let greeting = try await WelcomeBack.onLaunch(core, api)

        XCTAssertNil(greeting)
        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn, "the existing signed-out path follows")
        XCTAssertNil(store.current)
        XCTAssertEqual(log.count("/api/v1/me"), 0)
    }

    func testMeFailingSkipsItButKeepsTheSignIn() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 500, #"{"error":"down"}"#)

        let greeting = try await WelcomeBack.onLaunch(core, api)

        XCTAssertNil(greeting)
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
    }

    func testTermsNeededSkipsItSoTheTermsComeFirst() async {
        let core = SessionCore(api: api, store: MemoryTokenStore(saved))
        server(meStatus: 403, #"{"error":"Accept the Terms","termsNeeded":true}"#)

        do {
            _ = try await WelcomeBack.onLaunch(core, api)
            XCTFail("expected termsNeeded")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .termsNeeded)
        }
    }

    func testNeverAfterAFreshLogIn() async throws {
        let core = SessionCore(api: api, store: MemoryTokenStore())
        server(meStatus: 200, fresh) // the login answer; /me is never reached
        try await core.signIn(email: "a@b.com", password: "pw", code: nil)

        let greeting = try await WelcomeBack.onLaunch(core, api)

        XCTAssertNil(greeting)
        XCTAssertEqual(log.count("/api/v1/me"), 0)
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
}
