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

    func testSendsEveryAnswerTrimmedAndReturnsTheServersWords() async throws {
        let words = "You're on the list. We'll email you when there's a place."
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/waitlist")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
            XCTAssertEqual(try Self.json(request), [
                "email": "dj@example.com", "name": "DJ Kofi", "role": "Label / A&R", "handle": "djkofi_1",
                "link": "soundcloud.com/kofi", "deviceId": String(repeating: "a", count: 32),
            ])
            return Self.reply(request, 202, #"{"ok":true,"message":"\#(words)"}"#)
        }
        let form = WaitlistForm(email: "  dj@example.com ", name: " DJ Kofi ", role: "Label / A&R",
                                handle: "DJ Kofi_1!", link: " soundcloud.com/kofi ", deviceId: device)
        let message = try await client.joinWaitlist(form)
        XCTAssertEqual(message, words)
    }

    func testEmptyAnswersAreLeftOut() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(try Self.json(request), ["email": "dj@example.com"])
            return Self.reply(request, 202, #"{"ok":true,"message":"ok"}"#)
        }
        _ = try await client.joinWaitlist(WaitlistForm(email: "dj@example.com", name: "   "))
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
            _ = try await client.joinWaitlist(WaitlistForm(email: "dj@example.com", deviceId: device))
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet)
        }
    }

    // MARK: helpers

    private func expectError(_ status: Int, _ wording: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        MockURLProtocol.handler = { request in Self.reply(request, status, #"{"error":"\#(wording)"}"#) }
        do {
            _ = try await client.joinWaitlist(WaitlistForm(email: "dj@example.com", deviceId: device))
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

    func testOnlyTheWebsitesRolesAreSent() {
        XCTAssertEqual(WaitlistForm(email: "a@b.co", role: "Curator / radio").cleaned.role, "Curator / radio")
        XCTAssertEqual(WaitlistForm(email: "a@b.co", role: "Admin").cleaned.role, "")
        XCTAssertEqual(WaitlistEntry.roles, ["DJ", "Label / A&R", "Curator / radio", "Artist / producer", "Other"])
    }

    func testLinkNameIsCleanedLikeTheWebsite() {
        XCTAssertEqual(WaitlistEntry.cleanHandle("DJ Kofi_1!-é"), "djkofi_1-")
        XCTAssertEqual(WaitlistEntry.cleanHandle(String(repeating: "a", count: 40)).count, 30)
    }

    func testLongAnswersAreCutToTheWebsitesLengths() {
        let long = WaitlistForm(email: "a@b.co", name: String(repeating: "n", count: 150), link: String(repeating: "l", count: 300)).cleaned
        XCTAssertEqual(long.name.count, 100)
        XCTAssertEqual(long.link.count, 200)
    }

    func testLinkNameMustFitTheServersRule() {
        XCTAssertTrue(WaitlistEntry.handleFits(""))
        XCTAssertTrue(WaitlistEntry.handleFits("djkofi_1-"))
        XCTAssertTrue(WaitlistEntry.handleFits("ab"))
        XCTAssertFalse(WaitlistEntry.handleFits("a"))
        XCTAssertFalse(WaitlistEntry.handleFits("_kofi"))
        XCTAssertFalse(WaitlistEntry.handleFits("-kofi"))
    }

    func testLinkMustBeAWebAddressLikeTheServerReadsIt() {
        for good in ["", "soundcloud.com/kofi", "https://instagram.com/djkofi", "http://kofi.example", "example.com:8080/x"] {
            XCTAssertTrue(WaitlistEntry.linkFits(good), good)
        }
        for bad in ["@djkofi", "djkofi", "javascript:alert(1)", "mailto:a@b.co", "soundcloud.com/ko fi", "https://me:pw@example.com", #"example.com\x"#] {
            XCTAssertFalse(WaitlistEntry.linkFits(bad), bad)
        }
    }

    func testADetailThatWouldNotFitGetsWordsForItsOwnField() {
        let both = WaitlistEntry.detailIssues(WaitlistForm(email: "dj@example.com", handle: "_kofi", link: "@djkofi"))
        XCTAssertEqual(both.handle, WaitlistEntry.handleIssue)
        XCTAssertEqual(both.link, WaitlistEntry.linkIssue)
        let fine = WaitlistEntry.detailIssues(WaitlistForm(email: "dj@example.com", handle: "DJ Kofi", link: " soundcloud.com/kofi "))
        XCTAssertNil(fine.handle)
        XCTAssertNil(fine.link)
    }

    func testNameIsCutByCodePointsLikeTheServer() {
        let name = String(repeating: "🇬🇭", count: 60) // 120 code points, 60 characters
        XCTAssertEqual(WaitlistForm(email: "a@b.co", name: name).cleaned.name.unicodeScalars.count, 100)
    }

    func testNoExclamationMarksOrBrackets() {
        for line in [WaitlistEntry.title, WaitlistEntry.intro, WaitlistEntry.offline, WaitlistEntry.doneTitle,
                     WaitlistEntry.handleIssue, WaitlistEntry.linkIssue] {
            XCTAssertFalse(line.contains("!"), line)
            XCTAssertFalse(line.contains("["), line)
        }
    }
}
