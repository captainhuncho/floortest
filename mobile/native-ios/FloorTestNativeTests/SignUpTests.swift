import Foundation
import XCTest
@testable import FloorTestNativeCore

/// App sign-up (#168): whether it's open, the form the server gets, its answers, and the emailed code that signs in.
final class SignUpTests: XCTestCase {
    private var client: APIClient!
    private let device = String(repeating: "a", count: 32)

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        super.tearDown()
    }

    private func filled() -> SignUpForm {
        var f = SignUpForm()
        f.firstName = " Ama "
        f.lastName = "Mensah"
        f.email = " dj@example.com "
        f.password = "long enough pass phrase"
        f.handle = " DJ-Ama "
        f.agree = true
        f.tz = "Africa/Accra"
        f.deviceId = device
        return f
    }

    // MARK: open or not

    func testOpenOnlyWhenTheServerSaysSo() async {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/signup")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            return Self.reply(request, 200, #"{"open":true}"#)
        }
        let open = await client.signupOpen()
        XCTAssertTrue(open)
    }

    func testClosedWhenTheServerSaysNo() async {
        MockURLProtocol.handler = { request in Self.reply(request, 200, #"{"open":false}"#) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testClosedWhenTheRouteIsMissing() async {
        MockURLProtocol.handler = { request in Self.reply(request, 405, #"{"error":"Method not allowed"}"#) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testClosedWhenTheAnswerIsOdd() async {
        MockURLProtocol.handler = { request in Self.reply(request, 200, #"{"open":"yes"}"#) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testClosedWhenTheRouteDoesNotExistYet() async {
        MockURLProtocol.handler = { request in Self.reply(request, 404, "Not found") }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testClosedOnAServerError() async {
        MockURLProtocol.handler = { request in Self.reply(request, 500, #"{"error":"Something went wrong."}"#) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testClosedOnATimeout() async {
        MockURLProtocol.handler = { _ in throw URLError(.timedOut) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    func testAsksBrieflySoTheStartScreenNeverWaits() async {
        MockURLProtocol.handler = { request in
            XCTAssertLessThanOrEqual(request.timeoutInterval, 4)
            return Self.reply(request, 404, "Not found")
        }
        _ = await client.signupOpen()
    }

    func testClosedWhenOffline() async {
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }
        let open = await client.signupOpen()
        XCTAssertFalse(open)
    }

    // MARK: the form

    func testSendsTheCleanedFormAndReturnsTheServersWords() async throws {
        let words = "Check your email for a 6-digit code to finish signing up."
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/signup")
            XCTAssertEqual(request.httpMethod, "POST")
            let json = try Self.object(request)
            XCTAssertEqual(json["firstName"] as? String, "Ama")
            XCTAssertEqual(json["lastName"] as? String, "Mensah")
            XCTAssertEqual(json["email"] as? String, "dj@example.com")
            XCTAssertEqual(json["handle"] as? String, "dj-ama")
            XCTAssertEqual(json["password"] as? String, "long enough pass phrase")
            XCTAssertEqual(json["agree"] as? Bool, true)
            XCTAssertEqual(json["updates"] as? Bool, false)
            XCTAssertEqual(json["offers"] as? Bool, false)
            XCTAssertEqual(json["tz"] as? String, "Africa/Accra")
            XCTAssertEqual(json["deviceId"] as? String, String(repeating: "a", count: 32))
            return Self.reply(request, 202, #"{"verify":true,"message":"\#(words)"}"#)
        }
        let message = try await client.signUp(filled().cleaned)
        XCTAssertEqual(message, words)
    }

    func testInviteOnlyKeepsTheServersWording() async throws {
        let wording = "FloorTest is invite-only during the beta. Use the sign-up link in your invite email, with the email it went to."
        MockURLProtocol.handler = { request in Self.reply(request, 400, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.signUp(filled().cleaned)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(wording))
        }
    }

    func testTooManyTriesKeepsTheServersWording() async throws {
        let wording = "Too many sign-ups from this connection. Try again tomorrow."
        MockURLProtocol.handler = { request in Self.reply(request, 429, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.signUp(filled().cleaned)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(wording))
        }
    }

    func testAFilledFormHasNoProblem() {
        XCTAssertNil(filled().problem)
    }

    func testProblemsComeInTheServersWords() {
        var f = filled(); f.lastName = "  "
        XCTAssertEqual(f.problem, SignUpForm.missing)
        f = filled(); f.email = "not-an-email"
        XCTAssertEqual(f.problem, SignUpForm.badEmail)
        f = filled(); f.handle = "a"
        XCTAssertEqual(f.problem, SignUpForm.badHandle)
        f = filled(); f.handle = "-dj"
        XCTAssertEqual(f.problem, SignUpForm.badHandle)
        f = filled(); f.handle = "dj ama"
        XCTAssertEqual(f.problem, SignUpForm.badHandle)
        f = filled(); f.password = ""
        XCTAssertEqual(f.problem, SignUpForm.noPassword)
        f = filled(); f.agree = false
        XCTAssertEqual(f.problem, SignUpForm.notAgreed)
    }

    // MARK: the emailed code

    func testRightCodeSignsIn() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/verify")
            XCTAssertEqual(request.httpMethod, "POST")
            let json = try Self.object(request)
            XCTAssertEqual(json["email"] as? String, "dj@example.com")
            XCTAssertEqual(json["code"] as? String, "123456")
            XCTAssertEqual(json["deviceId"] as? String, String(repeating: "a", count: 32))
            XCTAssertEqual(json["device"] as? String, "FloorTest native iPhone")
            return Self.reply(request, 200, #"{"accessToken":"a","refreshToken":"r","expiresIn":900}"#)
        }
        let tokens = try await client.confirmSignUp(email: "dj@example.com", code: "123456", deviceId: device)
        XCTAssertEqual(tokens, AppTokens(accessToken: "a", refreshToken: "r", expiresIn: 900))
    }

    // MARK: send a new code (board #207)

    func testANewCodeIsALogInFromThisInstallAndKeepsTheServersWords() async throws {
        let words = "Confirm your email: we've sent you a 6-digit code."
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/login")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            let json = try Self.object(request)
            XCTAssertEqual(json["email"] as? String, "dj@example.com")
            XCTAssertEqual(json["password"] as? String, "long enough pass phrase")
            XCTAssertEqual(json["deviceId"] as? String, String(repeating: "a", count: 32))
            return Self.reply(request, 403, #"{"error":"\#(words)","needsVerify":true}"#)
        }
        let answer = try await client.resendSignUpCode(email: "dj@example.com", password: "long enough pass phrase", deviceId: device)
        XCTAssertEqual(answer, .sent(words))
    }

    func testANewCodeForAnEmailAlreadyConfirmedSignsIn() async throws {
        MockURLProtocol.handler = { request in Self.reply(request, 200, #"{"accessToken":"a","refreshToken":"r","expiresIn":900}"#) }
        let answer = try await client.resendSignUpCode(email: "dj@example.com", password: "long enough pass phrase", deviceId: device)
        XCTAssertEqual(answer, .signedIn(AppTokens(accessToken: "a", refreshToken: "r", expiresIn: 900)))
    }

    func testANewCodeKeepsTheServersWordsWhenItSaysNo() async {
        for (status, words) in [(429, "Too many tries from this connection. Try again in a few minutes."),
                                (401, "Wrong email or password.")] {
            MockURLProtocol.handler = { request in Self.reply(request, status, #"{"error":"\#(words)"}"#) }
            do {
                _ = try await client.resendSignUpCode(email: "dj@example.com", password: "x", deviceId: device)
                XCTFail("expected an error")
            } catch {
                XCTAssertEqual(error as? FloorTestError, .message(words))
                XCTAssertEqual(WaitlistEntry.message(for: error), words)
            }
        }
    }

    func testANewCodeWithTwoStepOnPointsToSigningIn() async {
        MockURLProtocol.handler = { request in
            Self.reply(request, 401, #"{"error":"Enter the code from your authenticator app.","needsCode":true}"#)
        }
        do {
            _ = try await client.resendSignUpCode(email: "dj@example.com", password: "x", deviceId: device)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(WaitlistEntry.message(for: error), SignUpEntry.alreadyHasAccount)
        }
    }

    func testANewCodeWaitsUntilTheLastOneRunsOut() {
        let sent = Date(timeIntervalSince1970: 1_000)
        XCTAssertEqual(SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent), 600)
        XCTAssertEqual(SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent.addingTimeInterval(599.2)), 1)
        XCTAssertEqual(SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent.addingTimeInterval(600)), 0)
        XCTAssertEqual(SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent.addingTimeInterval(4_000)), 0)
        XCTAssertEqual(SignUpEntry.clock(600), "10:00")
        XCTAssertEqual(SignUpEntry.clock(61), "1:01")
        XCTAssertEqual(SignUpEntry.clock(9), "0:09")
    }

    func testAlreadyHasAccountWordsFollowTheBrandVoice() {
        for line in [SignUpEntry.alreadyHasAccount, SignUpEntry.noEmailHint] {
            XCTAssertFalse(line.contains("!"), line)
            XCTAssertFalse(line.contains("["), line)
        }
    }

    func testTheNoEmailHintShowsOnlyWhileTheCountdownRuns() {
        let sent = Date(timeIntervalSince1970: 1_000)
        let during = SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent.addingTimeInterval(30))
        let after = SignUpEntry.newCodeSecondsLeft(sentAt: sent, now: sent.addingTimeInterval(600))
        XCTAssertTrue(SignUpEntry.showsNoEmailHint(secondsLeft: during))
        XCTAssertFalse(SignUpEntry.showsNoEmailHint(secondsLeft: after))
        XCTAssertFalse(SignUpEntry.showsNoEmailHint(secondsLeft: 0))
    }

    func testWrongCodeKeepsTheServersWordingAndIsNotASignOut() async throws {
        let wording = "That code didn't work or has expired. Sign in again for a new code."
        MockURLProtocol.handler = { request in Self.reply(request, 401, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.confirmSignUp(email: "dj@example.com", code: "000000", deviceId: device)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(wording))
        }
    }

    // MARK: helpers

    // MARK: I have an invite

    func testInviteCheckSendsTheCleanedCodeAndEmail() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/invite/check")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            let json = try Self.object(request)
            XCTAssertEqual(json["invite"] as? String, "FLOOR-ABCD1234")
            XCTAssertEqual(json["email"] as? String, "dj@example.com")
            XCTAssertEqual(json["deviceId"] as? String, String(repeating: "a", count: 32))
            return Self.reply(request, 200, #"{"ok":true}"#)
        }
        try await client.checkInvite(" floor-abcd1234 ", email: " dj@example.com ", deviceId: String(repeating: "a", count: 32))
    }

    func testWrongInviteKeepsTheServersWordsAndDoesNotOfferTheWebsite() async {
        let words = "That invite code doesn't match this email."
        MockURLProtocol.handler = { request in Self.reply(request, 400, #"{"error":"\#(words)"}"#) }
        do {
            try await client.checkInvite("FLOOR-ABCD1234", email: "dj@example.com", deviceId: "")
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(words))
            XCTAssertFalse(InviteEntry.serverFailed(error))
        }
    }

    func testMissingRouteOrServerErrorOffersTheWebsite() async {
        for (status, body) in [(404, "Not found"), (405, ""), (500, #"{"oops":1}"#)] {
            MockURLProtocol.handler = { request in Self.reply(request, status, body) }
            do {
                try await client.checkInvite("FLOOR-ABCD1234", email: "dj@example.com", deviceId: "")
                XCTFail("expected an error for \(status)")
            } catch {
                XCTAssertTrue(InviteEntry.serverFailed(error), "status \(status)")
            }
        }
    }

    func testOfflineDoesNotOfferTheWebsite() async {
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }
        do {
            try await client.checkInvite("FLOOR-ABCD1234", email: "dj@example.com", deviceId: "")
            XCTFail("expected an error")
        } catch {
            XCTAssertFalse(InviteEntry.serverFailed(error))
        }
    }

    func testSignUpCarriesTheInviteOnlyWhenThereIsOne() async throws {
        var form = filled()
        form.invite = " floor-abcd1234 "
        MockURLProtocol.handler = { request in
            XCTAssertEqual(try Self.object(request)["invite"] as? String, "FLOOR-ABCD1234")
            return Self.reply(request, 202, #"{"verify":true,"message":"ok"}"#)
        }
        _ = try await client.signUp(form.cleaned)
        MockURLProtocol.handler = { request in
            XCTAssertNil(try Self.object(request)["invite"])
            return Self.reply(request, 202, #"{"verify":true,"message":"ok"}"#)
        }
        _ = try await client.signUp(filled().cleaned)
    }

    func testInviteCodeIsCleanedLikeTheServer() {
        XCTAssertEqual(InviteEntry.cleanCode("  floor-ab12  "), "FLOOR-AB12")
        XCTAssertEqual(InviteEntry.cleanCode(String(repeating: "a", count: 40)).count, 32)
        XCTAssertTrue(InviteEntry.looksValid("floor-ab"))
        XCTAssertFalse(InviteEntry.looksValid(" abc "))
    }

    private static func object(_ request: URLRequest) throws -> [String: Any] {
        var data = request.httpBody
        if data == nil, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = Data(); var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n <= 0 { break }; bytes.append(buffer, count: n) }
            data = bytes
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(data)) as? [String: Any])
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ body: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
    }
}

/// The form's own words, field by field, and where the server's words go.
final class SignUpEntryTests: XCTestCase {
    private var filled: SignUpForm {
        SignUpForm(firstName: "Kofi", lastName: "Mensah", email: "dj@example.com", password: "longenough",
                   handle: "djkofi", agree: true)
    }

    func testAFilledFormHasNoIssues() {
        XCTAssertEqual(filled.issues, [:])
    }

    func testEmptyFormNamesEveryRequiredField() {
        let issues = SignUpForm().issues
        XCTAssertEqual(issues[.firstName], "Add your first name.")
        XCTAssertEqual(issues[.lastName], "Add your surname.")
        XCTAssertEqual(issues[.handle], "Choose a username.")
        XCTAssertEqual(issues[.email], "Enter your email.")
        XCTAssertEqual(issues[.password], "Choose a password of 8 characters or more.")
        XCTAssertEqual(issues[.agree], "Tick this to continue.")
    }

    func testWrongValuesGetTheirOwnWords() {
        var form = filled
        form.handle = "a"; form.email = "dj@example"; form.password = "short"
        XCTAssertEqual(form.issues[.handle], "Use 2–30 letters, numbers, - or _.")
        XCTAssertEqual(form.issues[.email], "That doesn't look like an email address.")
        XCTAssertEqual(form.issues[.password], "At least 8 characters.")
    }

    func testUsernameIsCleanedLikeTheWebsitesSignUp() {
        XCTAssertEqual(SignUpEntry.cleanHandle("DJ Kofi_1!"), "dj-kofi_1")
        XCTAssertEqual(SignUpEntry.cleanHandle(String(repeating: "a", count: 40)).count, 30)
    }

    func testServerWordsGoToTheirField() {
        XCTAssertEqual(SignUpEntry.field(forServerError: "That link is taken."), .handle)
        XCTAssertEqual(SignUpEntry.field(forServerError: "That link name is reserved."), .handle)
        XCTAssertEqual(SignUpEntry.field(forServerError: SignUpForm.badHandle), .handle)
        XCTAssertEqual(SignUpEntry.field(forServerError: SignUpForm.badEmail), .email)
        XCTAssertEqual(SignUpEntry.field(forServerError: "Use a permanent email address."), .email)
        XCTAssertNil(SignUpEntry.field(forServerError: "Too many tries. Try again later."))
        // Board #206: the server's password and name words go under their own field.
        for words in ["Choose a password.", "Choose a stronger password.", "Use at least 8 characters.",
                      "Use 200 characters or fewer.", "That's one of the most common passwords. Pick something only you would use.",
                      "Don't use your name, email or link name in your password.", "Avoid sequences and repeats like abcd, 1234 or aaaa.",
                      "Make it longer. A few unrelated words work well.", "Mix in capitals, numbers or symbols.",
                      "Make it longer or less predictable.",
                      "This password has turned up in a data breach on another site, so it's one of the first that attackers try. Choose a different one."] {
            XCTAssertEqual(SignUpEntry.field(forServerError: words), .password, words)
        }
        XCTAssertEqual(SignUpEntry.field(forServerError: "Fill in your first name, surname, username and email."), .firstName)
        XCTAssertNil(SignUpEntry.field(forServerError: "Please confirm you're 18 or over and agree to the Terms to create an account."))
    }

    func testInviteOnlyIsRecognised() {
        XCTAssertTrue(SignUpEntry.isInviteOnly("FloorTest is invite-only during the beta. Join the waitlist."))
        XCTAssertFalse(SignUpEntry.isInviteOnly("Enter a valid email."))
    }

    func testNoExclamationMarksOrBrackets() {
        for line in [SignUpEntry.beta, SignUpEntry.intro, SignUpEntry.agreement, SignUpEntry.updates, SignUpEntry.offers] {
            XCTAssertFalse(line.contains("!"), line)
            XCTAssertFalse(line.contains("["), line)
        }
    }
}
