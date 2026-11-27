import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Joining the waitlist from the app (#168 slice 2): what the server gets and the words that come back.
final class WaitlistTests: XCTestCase {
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

    func testSendsTheTrimmedEmailAndInstallAndReturnsTheServersWords() async throws {
        let words = "You're on the list. We'll email you when there's a place."
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/waitlist")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(try Self.json(request), ["email": "dj@example.com", "deviceId": String(repeating: "a", count: 32)])
            return Self.reply(request, 202, #"{"ok":true,"message":"\#(words)"}"#)
        }
        let message = try await client.joinWaitlist(email: "  dj@example.com ", deviceId: device)
        XCTAssertEqual(message, words)
    }

    func testBadEmailKeepsTheServersWording() async throws {
        try await expectError(400, "Enter a valid email.")
    }

    func testTooBigKeepsTheServersWording() async throws {
        try await expectError(413, "That request is too big.")
    }

    func testCapKeepsTheServersWording() async throws {
        try await expectError(429, "Too many tries. Try again tomorrow.")
    }

    func testOfflineIsAnErrorNotASuccess() async throws {
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }
        do {
            _ = try await client.joinWaitlist(email: "dj@example.com", deviceId: device)
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet)
        }
    }

    // MARK: helpers

    private func expectError(_ status: Int, _ wording: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        MockURLProtocol.handler = { request in Self.reply(request, status, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.joinWaitlist(email: "dj@example.com", deviceId: device)
            XCTFail("expected an error", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message(wording), file: file, line: line)
        }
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

/// The form's own rules: when the button is on, and which words show when it fails.
final class WaitlistEntryTests: XCTestCase {
    func testButtonNeedsSomethingEitherSideOfTheAt() {
        XCTAssertTrue(WaitlistEntry.looksValid("dj@example.com"))
        XCTAssertTrue(WaitlistEntry.looksValid("  dj@example.com "))
        XCTAssertFalse(WaitlistEntry.looksValid(""))
        XCTAssertFalse(WaitlistEntry.looksValid("dj"))
        XCTAssertFalse(WaitlistEntry.looksValid("@example.com"))
        XCTAssertFalse(WaitlistEntry.looksValid("dj@"))
        XCTAssertFalse(WaitlistEntry.looksValid("dj@example"))
        XCTAssertFalse(WaitlistEntry.looksValid("dj@example."))
        XCTAssertFalse(WaitlistEntry.looksValid("d j@example.com"))
        XCTAssertFalse(WaitlistEntry.looksValid("dj@@example.com"))
    }

    func testServerWordsShowAsTheyCame() {
        XCTAssertEqual(WaitlistEntry.message(for: FloorTestError.message("Too many tries with this email. Try again tomorrow.")),
                       "Too many tries with this email. Try again tomorrow.")
    }

    func testNoConnectionGetsEverydayWords() {
        XCTAssertEqual(WaitlistEntry.message(for: URLError(.notConnectedToInternet)), WaitlistEntry.offline)
        XCTAssertEqual(WaitlistEntry.message(for: URLError(.timedOut)), WaitlistEntry.offline)
    }

    func testNoExclamationMarksOrBrackets() {
        for line in [WaitlistEntry.intro, WaitlistEntry.offline, WaitlistEntry.doneTitle] {
            XCTAssertFalse(line.contains("!"), line)
            XCTAssertFalse(line.contains("["), line)
        }
    }
}
