import Foundation
import XCTest
@testable import FloorTestNativeCore

final class MockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class APIClientTests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(
            session: URLSession(configuration: configuration),
            baseURL: URL(string: "https://example.test")!
        )
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        client = nil
        super.tearDown()
    }

    func testLoginSendsNativeDeviceAndDecodesTokens() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/login")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "application/json")
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertEqual(json["email"], "receiver@example.com")
            XCTAssertEqual(json["password"], "secret")
            XCTAssertEqual(json["code"], "123456")
            XCTAssertEqual(json["device"], "FloorTest native iPhone")
            return Self.response(
                for: request,
                status: 200,
                json: #"{"accessToken":"access","refreshToken":"refresh","expiresIn":900}"#
            )
        }

        let tokens = try await client.login(
            email: "receiver@example.com",
            password: "secret",
            code: "123456"
        )

        XCTAssertEqual(tokens, AppTokens(accessToken: "access", refreshToken: "refresh", expiresIn: 900))
    }

    /// Two-step on: log in answers 401 { needsCode: true } and the app shows the code field; no sign-out, no new path.
    func testLoginAskingForTheCodeThrowsNeedsCode() async throws {
        MockURLProtocol.handler = { request in
            Self.response(
                for: request, status: 401,
                json: #"{"error":"Enter the code from your authenticator app.","needsCode":true}"#
            )
        }
        do {
            _ = try await client.login(email: "receiver@example.com", password: "secret", code: nil)
            XCTFail("expected needsCode")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsCode("Enter the code from your authenticator app."))
        }
    }

    func testWrongPasswordStaysAPlainMessage() async throws {
        MockURLProtocol.handler = { request in
            Self.response(for: request, status: 401, json: #"{"error":"Wrong email or password."}"#)
        }
        do {
            _ = try await client.login(email: "receiver@example.com", password: "nope", code: nil)
            XCTFail("expected message")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message("Wrong email or password."))
        }
    }

    /// After too many tries the app offers its own check; the fallback text never points at a check "below".
    func testLoginLockedForTooManyTriesThrowsNeedsHuman() async throws {
        MockURLProtocol.handler = { request in
            Self.response(
                for: request, status: 403,
                json: #"{"error":"Too many wrong tries. Confirm you're human below, then try again.","needsHuman":true}"#
            )
        }
        do {
            _ = try await client.login(email: "receiver@example.com", password: "nope", code: nil)
            XCTFail("expected needsHuman")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsHuman)
            XCTAssertEqual((error as? FloorTestError)?.errorDescription, APIClient.tooManyTriesMessage)
            XCTAssertFalse(APIClient.tooManyTriesMessage.contains("below"))
        }
    }

    func testRetryAfterTheCheckSendsTheSolvedCheckOnce() async throws {
        MockURLProtocol.handler = { request in
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertEqual(json["humanToken"], "solved-check")
            return Self.response(
                for: request, status: 200,
                json: #"{"accessToken":"access","refreshToken":"refresh","expiresIn":900}"#
            )
        }
        _ = try await client.login(email: "receiver@example.com", password: "secret", code: nil, humanToken: "solved-check")
    }

    /// Board #208: log-in sends this install's id, so an unconfirmed email gets a code (403 needsVerify), not "Update the app".
    func testLoginSendsTheInstallIdAndAnUnconfirmedEmailThrowsNeedsVerify() async throws {
        MockURLProtocol.handler = { request in
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertEqual(json["deviceId"], String(repeating: "a", count: 32))
            return Self.response(
                for: request, status: 403,
                json: #"{"error":"Confirm your email: we've sent you a 6-digit code.","needsVerify":true}"#
            )
        }
        do {
            _ = try await client.login(email: "receiver@example.com", password: "secret", code: nil,
                                       deviceId: String(repeating: "a", count: 32))
            XCTFail("expected needsVerify")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsVerify("Confirm your email: we've sent you a 6-digit code."))
        }
    }

    func testLoginWithoutAnInstallIdSendsNone() async throws {
        MockURLProtocol.handler = { request in
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertNil(json["deviceId"])
            return Self.response(for: request, status: 200, json: #"{"accessToken":"a","refreshToken":"r","expiresIn":900}"#)
        }
        _ = try await client.login(email: "receiver@example.com", password: "secret", code: nil)
    }

    func testPlainLoginSendsNoHumanToken() async throws {
        MockURLProtocol.handler = { request in
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertNil(json["humanToken"])
            return Self.response(
                for: request, status: 200,
                json: #"{"accessToken":"access","refreshToken":"refresh","expiresIn":900}"#
            )
        }
        _ = try await client.login(email: "receiver@example.com", password: "secret", code: nil)
    }

    // MARK: Human check rules

    func testCheckPageIsOurHostWithNoQuery() {
        let url = APIClient(baseURL: URL(string: "https://floortest.app")!).humanCheckURL
        XCTAssertEqual(url.absoluteString, "https://floortest.app/app/human-check")
    }

    func testTokenAcceptedOnlyFromOurMainFrame() {
        let ok = HumanCheck.token(from: "abc", isMainFrame: true, originProtocol: "https", originHost: "floortest.app", apiHost: "floortest.app")
        XCTAssertEqual(ok, "abc")
        XCTAssertNil(HumanCheck.token(from: "abc", isMainFrame: false, originProtocol: "https", originHost: "floortest.app", apiHost: "floortest.app"))
        XCTAssertNil(HumanCheck.token(from: "abc", isMainFrame: true, originProtocol: "https", originHost: "evil.example", apiHost: "floortest.app"))
        XCTAssertNil(HumanCheck.token(from: "abc", isMainFrame: true, originProtocol: "https", originHost: "challenges.cloudflare.com", apiHost: "floortest.app"))
        XCTAssertNil(HumanCheck.token(from: "abc", isMainFrame: true, originProtocol: "https", originHost: nil, apiHost: nil))
    }

    func testTokenRefusedFromAPlainHTTPPage() {
        XCTAssertNil(HumanCheck.token(from: "abc", isMainFrame: true, originProtocol: "http", originHost: "floortest.app", apiHost: "floortest.app"))
    }

    func testTokenMustBeAShortPlainString() {
        XCTAssertNil(HumanCheck.token(from: ["token": "abc"], isMainFrame: true, originProtocol: "https", originHost: "floortest.app", apiHost: "floortest.app"))
        XCTAssertNil(HumanCheck.token(from: "", isMainFrame: true, originProtocol: "https", originHost: "floortest.app", apiHost: "floortest.app"))
        let long = String(repeating: "a", count: HumanCheck.maxTokenLength + 1)
        XCTAssertNil(HumanCheck.token(from: long, isMainFrame: true, originProtocol: "https", originHost: "floortest.app", apiHost: "floortest.app"))
    }

    func testSheetLoadsOnlyOurPageAndTheCheck() {
        let host = "floortest.app"
        func page(_ s: String?) -> Bool { HumanCheck.allowsNavigation(to: s.flatMap(URL.init(string:)), isMainFrame: true, apiHost: host) }
        XCTAssertTrue(page("https://floortest.app/app/human-check"))
        XCTAssertTrue(page("https://challenges.cloudflare.com/x"))
        XCTAssertTrue(page("about:blank"))
        XCTAssertFalse(page("http://floortest.app/app/human-check"))
        XCTAssertFalse(page("https://evil.example/"))
        XCTAssertFalse(page("https://floortest.app.evil.example/"))
        XCTAssertFalse(page(nil))
    }

    /// Turnstile in a web view needs its frames to load about:blank and about:srcdoc; the page itself never may.
    func testCheckFramesMayLoadBlankAndSrcdocButThePageMayNot() {
        let host = "floortest.app"
        func frame(_ s: String) -> Bool { HumanCheck.allowsNavigation(to: URL(string: s), isMainFrame: false, apiHost: host) }
        func page(_ s: String) -> Bool { HumanCheck.allowsNavigation(to: URL(string: s), isMainFrame: true, apiHost: host) }
        for ok in ["about:srcdoc", "about:blank", "about:blank#top", "about:srcdoc?x=1", "https://challenges.cloudflare.com/cdn-cgi/x"] {
            XCTAssertTrue(frame(ok), ok)
        }
        for no in ["about:srcdoc", "about:blank#top", "about:srcdoc?x=1"] { XCTAssertFalse(page(no), no) }
        for no in ["about:srcdocs", "about:blankx", "about:config", "data:text/html,x", "javascript:alert(1)",
                   "blob:https://floortest.app/1", "http://challenges.cloudflare.com/x", "https://evil.example/"] {
            XCTAssertFalse(frame(no), no)
        }
    }

    func testCheckIsOfferedOncePerLogInTap() {
        var gate = HumanCheckGate()
        XCTAssertTrue(gate.offer())
        XCTAssertFalse(gate.offer(), "still asked after the retry: wait message, no second sheet")
        gate.reset()
        XCTAssertTrue(gate.offer(), "a fresh Log in tap may offer it again")
    }

    func testQueueUsesBearerTokenAndDecodesTrack() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/queue")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            return Self.response(
                for: request,
                status: 200,
                json: #"{"tracks":[{"id":7,"title":"Signal","artist":"Nova","genre":"Electronic","bpm":124,"duration":185,"setsOk":true,"created_at":1700000000,"sender":"A&R","collection":null,"audio":"ready"}]}"#
            )
        }

        let tracks = try await client.queue(token: "access")

        XCTAssertEqual(tracks.count, 1)
        XCTAssertEqual(tracks.first?.id, 7)
        XCTAssertEqual(tracks.first?.title, "Signal")
        XCTAssertEqual(tracks.first?.bpm, 124)
    }

    func testAuthenticatedUnauthorizedResponseRequiresSignIn() async {
        MockURLProtocol.handler = { request in
            Self.response(for: request, status: 401, json: #"{"error":"expired"}"#)
        }

        do {
            _ = try await client.queue(token: "expired")
            XCTFail("Expected signedOut")
        } catch FloorTestError.signedOut {
            // Expected: SessionStore can refresh once before surfacing sign-in.
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }

    func testServerErrorUsesSafeMessage() async {
        MockURLProtocol.handler = { request in
            Self.response(for: request, status: 429, json: #"{"error":"Try again later."}"#)
        }

        do {
            _ = try await client.login(email: "a@b.com", password: "secret", code: nil)
            XCTFail("Expected error")
        } catch {
            XCTAssertEqual(error.localizedDescription, "Try again later.")
        }
    }

    func testListenBeatUsesAuthenticatedServerCountedEndpoint() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/tracks/7/listened")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
            XCTAssertEqual(json, ["event": "beat"])
            return Self.response(for: request, status: 200, json: #"{"first":true}"#)
        }

        let first = try await client.reportListen(trackID: 7, event: "beat", token: "access")

        XCTAssertTrue(first)
    }

    private static func response(
        for request: URLRequest,
        status: Int,
        json: String
    ) -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: status,
            httpVersion: nil,
            headerFields: ["Content-Type": "application/json"]
        )!
        return (response, Data(json.utf8))
    }

    private static func bodyData(from request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count >= 0 else { return nil }
            if count == 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }
}
