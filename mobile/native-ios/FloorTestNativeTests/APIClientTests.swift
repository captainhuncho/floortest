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

    // MARK: Settings (settings-spec.md PR 2)

    func testAlertsChangeSendsOnlyTheChangedKeyPlusTimeZone() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/settings/notifications")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t")
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(Self.bodyData(from: request))) as? [String: Any])
            XCTAssertEqual(Set(json.keys), ["product", "tz"])
            XCTAssertEqual(json["product"] as? Bool, false)
            XCTAssertEqual(json["tz"] as? String, "Africa/Accra")
            return Self.response(for: request, status: 200, json: #"{"mode":"digest","digestHour":9,"quietStart":null,"quietEnd":null,"tz":"Africa/Accra","alerts":true,"product":false,"marketing":false,"email":"x@y.z"}"#)
        }
        let a = try await client.saveAlerts(.product(false), timeZone: "Africa/Accra", token: "t")
        XCTAssertEqual(a.mode, "digest")
        XCTAssertFalse(a.quiet)
    }

    func testAlertsOptimisticChangeMatchesWhatIsSent() {
        let base = SettingsAlerts(mode: "instant", digestHour: 9, quietStart: nil, quietEnd: nil, tz: nil, alerts: true, product: false, marketing: false)
        let on = base.applying(.quiet(true))
        XCTAssertEqual(on.quietStart, 23)
        XCTAssertEqual(on.quietEnd, 9)
        XCTAssertTrue(on.quiet)
        XCTAssertFalse(on.applying(.quiet(false)).quiet)
        XCTAssertEqual(AlertsChange.quietHours(start: 22, end: 8).body(timeZone: "UTC"),
                       AlertsChange.Body(quiet: true, quietStart: 22, quietEnd: 8, tz: "UTC"))
    }

    func testPauseSendsMessageDayAndOffsetAndDecodesReceiving() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/settings/pause")
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(Self.bodyData(from: request))) as? [String: Any])
            XCTAssertEqual(json["message"] as? String, "On tour")
            XCTAssertEqual(json["until"] as? String, "")
            XCTAssertEqual(json["tzOffsetMinutes"] as? Int, -60)
            return Self.response(for: request, status: 200, json: #"{"rerouteClosed":false,"paused":true,"pauseUntil":null,"pauseMessage":"On tour","blocked":[{"id":4,"name":"Kofi","blockedAt":1764000000000}]}"#)
        }
        let r = try await client.pauseLink(message: "On tour", until: nil, tzOffsetMinutes: -60, token: "t")
        XCTAssertTrue(r.paused)
        XCTAssertEqual(r.blocked.map(\.name), ["Kofi"])
        XCTAssertEqual(Settings.pauseLine(r), "Senders see you're away")
    }

    func testPauseLineSaysBreakOrBackOnDate() {
        var r = SettingsReceiving(rerouteClosed: false, paused: false, pauseUntil: nil, pauseMessage: "", blocked: [])
        XCTAssertEqual(Settings.pauseLine(r), "Senders see you're on a break")
        r.paused = true
        r.pauseUntil = 1_765_756_800_000 // 15 Dec 2025, 00:00 UTC
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        XCTAssertEqual(Settings.pauseLine(r, calendar: cal, locale: Locale(identifier: "en_GB")), "Back on 15 Dec · senders see you're away")
    }

    func testTimeZoneOffsetAndDayFollowTheServerRules() {
        XCTAssertEqual(Settings.tzOffsetMinutes(TimeZone(identifier: "Africa/Lagos")!), -60)
        XCTAssertEqual(Settings.tzOffsetMinutes(TimeZone(identifier: "America/New_York")!, at: Date(timeIntervalSince1970: 1_765_756_800)), 300)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        XCTAssertEqual(Settings.day(Date(timeIntervalSince1970: 1_765_756_800), calendar: cal), "2025-12-15")
    }

    func testSettingsFailuresUseTheSpecWords() async {
        MockURLProtocol.handler = { request in Self.response(for: request, status: 429, json: #"{"error":"Too many requests. Try again shortly."}"#) }
        do {
            _ = try await client.saveRerouteClosed(true, token: "t")
            XCTFail("expected a failure")
        } catch {
            XCTAssertEqual(Settings.failureMessage(error), Settings.tooManyTries)
        }
        XCTAssertEqual(Settings.failureMessage(URLError(.notConnectedToInternet)), Settings.didntSave)
        XCTAssertEqual(Settings.failureMessage(FloorTestError.message("Add your first name and surname.")), "Add your first name and surname.")
    }

    func testProfileNamesSaveAndDisplayNameFallsBackToHandle() async throws {
        MockURLProtocol.handler = { request in
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(Self.bodyData(from: request))) as? [String: String])
            XCTAssertEqual(json, ["firstName": "Ama", "lastName": "Mensah", "name": ""])
            return Self.response(for: request, status: 200, json: #"{"firstName":"Ama","lastName":"Mensah","name":"","handle":"ama","kind":null,"kindNote":"","roleLine":"","pageStyle":"classic","links":[],"verified":false,"imageUrl":null}"#)
        }
        let p = try await client.saveProfileNames(firstName: "Ama", lastName: "Mensah", name: "", token: "t")
        XCTAssertEqual(p.displayName, "ama")
    }

    func testProfileInitialsComeFromTheCardName() {
        func p(_ name: String, _ handle: String) -> SettingsProfile {
            SettingsProfile(firstName: "", lastName: "", name: name, handle: handle, verified: false, imageUrl: nil)
        }
        XCTAssertEqual(p("Kwame Mensah", "km").initials, "KM")
        XCTAssertEqual(p("DJ Ama Gold", "x").initials, "DA")
        XCTAssertEqual(p("  ", "ama_beats").initials, "AB")
        XCTAssertEqual(p("", "").initials, "?")
    }

    func testEmailDetailAndUnblockUseTheirRoutes() async throws {
        MockURLProtocol.handler = { request in
            switch request.url?.path {
            case "/api/v1/settings/emails/7":
                return Self.response(for: request, status: 200, json: #"{"id":7,"subject":"Your code","body":"HIDDEN","status":"sent","sentAt":1}"#)
            case "/api/v1/settings/receiving/unblock":
                let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(Self.bodyData(from: request))) as? [String: Int])
                XCTAssertEqual(json, ["senderId": 4], "the route reads body.senderId")
                return Self.response(for: request, status: 200, json: #"{"ok":true}"#)
            default:
                XCTFail("unexpected \(request.url?.path ?? "")")
                return Self.response(for: request, status: 404, json: "{}")
            }
        }
        let mail = try await client.settingsEmail(id: 7, token: "t")
        XCTAssertEqual(mail.body, "HIDDEN")
        try await client.unblock(senderID: 4, token: "t")
    }

    func testProfilePictureUploadsOneMultipartFileAndRemoveUsesDelete() async throws {
        let jpeg = Data([0xFF, 0xD8, 0xFF, 0xD9])
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/settings/link-image")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t")
            if request.httpMethod == "DELETE" {
                return Self.response(for: request, status: 200, json: #"{"imageUrl":null}"#)
            }
            XCTAssertEqual(request.httpMethod, "POST")
            let type = try XCTUnwrap(request.value(forHTTPHeaderField: "Content-Type"))
            XCTAssertTrue(type.hasPrefix("multipart/form-data; boundary="))
            let body = try XCTUnwrap(Self.bodyData(from: request))
            let text = String(decoding: body, as: UTF8.self)
            XCTAssertTrue(text.contains(#"Content-Disposition: form-data; name="file"; filename="profile.jpg""#))
            XCTAssertTrue(text.contains("Content-Type: image/jpeg"))
            XCTAssertNotNil(body.range(of: jpeg), "the JPEG bytes go in unchanged")
            return Self.response(for: request, status: 200, json: #"{"imageUrl":"/api/cover/ama?v=abc"}"#)
        }
        let url = try await client.uploadProfilePicture(jpeg: jpeg, token: "t")
        XCTAssertEqual(url, "/api/cover/ama?v=abc")
        try await client.removeProfilePicture(token: "t")
    }

    func testProfilePictureURLStaysOnOurOwnHost() {
        let host = client.websiteURL(.privacy).host
        let ok = client.profilePictureURL("/api/cover/ama?v=abc")
        XCTAssertEqual(ok?.scheme, "https")
        XCTAssertEqual(ok?.host, host)
        XCTAssertEqual(ok?.path, "/api/cover/ama")
        XCTAssertNil(client.profilePictureURL(nil))
        XCTAssertNil(client.profilePictureURL("https://evil.example/x.png"))
        XCTAssertNil(client.profilePictureURL("//evil.example/x.png"))
        XCTAssertNil(client.profilePictureURL("/\\evil.example/x.png"))
        XCTAssertNil(client.profilePictureURL("javascript:alert(1)"))
    }

    func testProfilePictureCropsTheCentreSquareAtMost1600() {
        let wide = ProfilePicture.squareCrop(width: 4000, height: 3000)
        XCTAssertEqual(wide.x, 500); XCTAssertEqual(wide.y, 0); XCTAssertEqual(wide.side, 3000)
        let tall = ProfilePicture.squareCrop(width: 1000, height: 1400)
        XCTAssertEqual(tall.x, 0); XCTAssertEqual(tall.y, 200); XCTAssertEqual(tall.side, 1000)
        XCTAssertEqual(ProfilePicture.outputSide(for: 3000), 1600)
        XCTAssertEqual(ProfilePicture.outputSide(for: 800), 800, "never scaled up")
        XCTAssertEqual(ProfilePicture.quality, 0.85)
        XCTAssertEqual(ProfilePicture.maxBytes, 8 * 1024 * 1024)
    }

    func testDeleteButtonWorksOnlyForTheExactPhrase() {
        XCTAssertFalse(DeleteAccount.matches(""))
        XCTAssertFalse(DeleteAccount.matches("delete floortest"), "capitals matter, as on the server")
        XCTAssertFalse(DeleteAccount.matches("DELETE FLOORTES"))
        XCTAssertFalse(DeleteAccount.matches("DELETE  FLOORTEST"))
        XCTAssertTrue(DeleteAccount.matches("DELETE FLOORTEST"))
        XCTAssertTrue(DeleteAccount.matches("  DELETE FLOORTEST "), "only spaces around it are ignored")
    }

    func testDeleteAccountSendsThePhraseAndAsksForTheCodeWhenTwoStepIsOn() async throws {
        var calls: [[String: String]] = []
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/me/delete")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer t")
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(Self.bodyData(from: request))) as? [String: String])
            calls.append(json)
            if json["code"] == nil {
                return Self.response(for: request, status: 403, json: #"{"error":"That two-step code didn't work.","needsCode":true}"#)
            }
            return Self.response(for: request, status: 200, json: #"{"deleted":true,"restoreUntil":1}"#)
        }
        do {
            try await client.deleteAccount(confirm: "DELETE FLOORTEST", code: nil, token: "t")
            XCTFail("expected needsCode")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsCode("That two-step code didn't work."))
        }
        try await client.deleteAccount(confirm: "DELETE FLOORTEST", code: "123456", token: "t")
        XCTAssertEqual(calls, [["confirm": "DELETE FLOORTEST"], ["confirm": "DELETE FLOORTEST", "code": "123456"]],
                       "no code key until the server asks for one")
    }

    func testDeleteFailuresSayNothingWasDeleted() {
        XCTAssertEqual(DeleteAccount.failureMessage(FloorTestError.unsupportedResponse), DeleteAccount.failed)
        XCTAssertEqual(DeleteAccount.failureMessage(URLError(.timedOut)), DeleteAccount.unconfirmed,
                       "a dropped connection can't promise nothing was deleted")
        XCTAssertTrue(DeleteAccount.failed.hasPrefix("Nothing has been deleted"))
        XCTAssertEqual(DeleteAccount.failureMessage(FloorTestError.message(FloorTestError.noWords)), DeleteAccount.failed)
        XCTAssertEqual(DeleteAccount.failureMessage(FloorTestError.message("Type DELETE FLOORTEST to confirm. Nothing has been deleted.")),
                       "Type DELETE FLOORTEST to confirm. Nothing has been deleted.")
        XCTAssertEqual(DeleteAccount.failureMessage(FloorTestError.message("Too many tries. Wait an hour and try again.")),
                       "Too many tries. Wait an hour and try again. Nothing has been deleted.")
        XCTAssertEqual(DeleteAccount.failureMessage(FloorTestError.needsCode("That two-step code didn't work.")),
                       "That two-step code didn't work.")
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
