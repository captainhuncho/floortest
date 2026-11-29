import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Emailed-code sign-in (#151): the two calls to the server, the install id the code is tied to, and the 30-second
/// wait before a new code.
final class EmailCodeTests: XCTestCase {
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

    func testAskingForACodeSendsEmailAndInstallAndReturnsThePass() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/code")
            XCTAssertEqual(request.httpMethod, "POST")
            let json = try Self.json(request)
            XCTAssertEqual(json, ["email": "dj@example.com", "deviceId": String(repeating: "a", count: 32)])
            return Self.reply(request, 200, #"{"pass":"p1"}"#)
        }
        let pass = try await client.requestLoginCode(email: "dj@example.com", deviceId: device)
        XCTAssertEqual(pass, "p1")
    }

    func testAskingTooOftenThrowsNeedsHuman() async throws {
        MockURLProtocol.handler = { request in Self.reply(request, 403, #"{"error":"Confirm you're human.","needsHuman":true}"#) }
        do {
            _ = try await client.requestLoginCode(email: "dj@example.com", deviceId: device)
            XCTFail("expected needsHuman")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsHuman)
        }
    }

    func testRightCodeReturnsTokens() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/auth/code/verify")
            let json = try Self.json(request)
            XCTAssertEqual(json["pass"], "p1")
            XCTAssertEqual(json["code"], "123456")
            XCTAssertEqual(json["device"], "FloorTest native iPhone")
            XCTAssertNil(json["ticket"])
            return Self.reply(request, 200, #"{"accessToken":"a","refreshToken":"r","expiresIn":900}"#)
        }
        let tokens = try await client.verifyLoginCode(email: "dj@example.com", deviceId: device, pass: "p1", code: "123456")
        XCTAssertEqual(tokens, AppTokens(accessToken: "a", refreshToken: "r", expiresIn: 900))
    }

    func testWrongCodeKeepsTheServersWording() async throws {
        let wording = "That code didn't work or has expired. Check the latest email, or ask for a new code."
        MockURLProtocol.handler = { request in Self.reply(request, 401, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.verifyLoginCode(email: "dj@example.com", deviceId: device, pass: "p1", code: "000000")
            XCTFail("expected a message")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(wording))
        }
    }

    /// Two-step on: the right emailed code answers { needsCode, ticket }, and the authenticator code goes on the ticket.
    func testTwoStepCarriesTheTicketToTheAuthenticatorCode() async throws {
        MockURLProtocol.handler = { request in
            Self.reply(request, 401, #"{"error":"Enter the code from your authenticator app.","needsCode":true,"ticket":"t1"}"#)
        }
        do {
            _ = try await client.verifyLoginCode(email: "dj@example.com", deviceId: device, pass: "p1", code: "123456")
            XCTFail("expected needsTicketCode")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .needsTicketCode("Enter the code from your authenticator app.", ticket: "t1"))
        }
        MockURLProtocol.handler = { request in
            let json = try Self.json(request)
            XCTAssertEqual(json, ["ticket": "t1", "code": "654321", "device": "FloorTest native iPhone"])
            return Self.reply(request, 200, #"{"accessToken":"a","refreshToken":"r","expiresIn":900}"#)
        }
        let tokens = try await client.verifyLoginTicket("t1", code: "654321")
        XCTAssertEqual(tokens.accessToken, "a")
    }

    func testInstallIDIsMadeOnceAndMatchesTheServersRule() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "EmailCodeTests"))
        defaults.removePersistentDomain(forName: "EmailCodeTests")
        let first = InstallID.current(defaults)
        XCTAssertTrue(InstallID.isValid(first))
        XCTAssertEqual(InstallID.current(defaults), first)
        defaults.set("bad:id", forKey: InstallID.key)
        XCTAssertNotEqual(InstallID.current(defaults), "bad:id", "an id the server would refuse is replaced")
        XCTAssertFalse(InstallID.isValid(String(repeating: "a", count: 31)))
        XCTAssertFalse(InstallID.isValid(String(repeating: "a", count: 31) + ":"))
        defaults.removePersistentDomain(forName: "EmailCodeTests")
    }

    func testANewCodeWaitsThirtySeconds() {
        let sent = Date(timeIntervalSince1970: 1_000)
        XCTAssertEqual(CodeResend.secondsLeft(sentAt: sent, now: sent), 30)
        XCTAssertEqual(CodeResend.secondsLeft(sentAt: sent, now: sent.addingTimeInterval(0.4)), 30)
        XCTAssertEqual(CodeResend.secondsLeft(sentAt: sent, now: sent.addingTimeInterval(29.5)), 1)
        XCTAssertEqual(CodeResend.secondsLeft(sentAt: sent, now: sent.addingTimeInterval(30)), 0)
        XCTAssertEqual(CodeResend.secondsLeft(sentAt: sent, now: sent.addingTimeInterval(90)), 0)
    }

    private static func json(_ request: URLRequest) throws -> [String: String] {
        var data = request.httpBody
        if data == nil, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = Data(); var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable { let n = stream.read(&buffer, maxLength: buffer.count); if n <= 0 { break }; bytes.append(buffer, count: n) }
            data = bytes
        }
        return try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(data)) as? [String: String])
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ body: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
    }
}
