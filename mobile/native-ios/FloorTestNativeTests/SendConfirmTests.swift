import XCTest
@testable import FloorTestNativeCore

/// Board #581: once the file is in storage, a failed last step never claims "nothing was sent" unless the server says so.
final class SendOpenAnswerTests: XCTestCase {
    func testNoAnswerLeavesItOpen() {
        XCTAssertTrue(SendEntry.leavesItOpen(URLError(.timedOut)))
        XCTAssertTrue(SendEntry.leavesItOpen(URLError(.networkConnectionLost)))
        XCTAssertTrue(SendEntry.leavesItOpen(URLError(.notConnectedToInternet)))
        XCTAssertTrue(SendEntry.leavesItOpen(FloorTestError.unsupportedResponse))
        XCTAssertTrue(SendEntry.leavesItOpen(WordlessAnswer(status: 502)))
        XCTAssertTrue(SendEntry.leavesItOpen(WordlessAnswer(status: 504)))
        XCTAssertTrue(SendEntry.leavesItOpen(WordlessAnswer(status: 429)))
        XCTAssertTrue(SendEntry.leavesItOpen(FloorTestError.signedOut))
        XCTAssertTrue(SendEntry.leavesItOpen(FloorTestError.termsNeeded))
        XCTAssertTrue(SendEntry.leavesItOpen(FloorTestError.message(SendEntry.beingSaved)))
    }

    func testTheServersOwnWordsAreARealAnswer() {
        XCTAssertFalse(SendEntry.leavesItOpen(FloorTestError.message("This upload took too long and expired, so nothing was sent. Send the track again.")))
        XCTAssertFalse(SendEntry.leavesItOpen(FloorTestError.message("The file didn't finish uploading. Check your signal and send it again.")))
        XCTAssertFalse(SendEntry.leavesItOpen(FloorTestError.deskGone))
    }

    func testACancelIsNeitherOpenNorAnAnswer() {
        XCTAssertFalse(SendEntry.leavesItOpen(URLError(.cancelled)))
        XCTAssertTrue(SendEntry.isCancel(URLError(.cancelled)))
        XCTAssertTrue(SendEntry.isCancel(CancellationError()))
        XCTAssertFalse(SendEntry.isCancel(URLError(.timedOut)))
    }

    func testTheWordsNeverSayNothingWasSent() {
        for words in [SendEntry.notConfirmedChecking, SendEntry.notConfirmedIdle, SendEntry.notConfirmedLate,
                      SendEntry.unseenChecking, SendEntry.unseenIdle, SendEntry.unseenLate] {
            XCTAssertFalse(words.lowercased().contains("nothing was sent"))
            XCTAssertFalse(words.contains("!"))
        }
    }
}

/// The one decision after the upload: only a real server answer may say nothing was sent (Safety, board #581).
final class SendAfterUploadTests: XCTestCase {
    func testNoAnswerNeverBecomesNothingWasSent() {
        let open: [Error] = [URLError(.timedOut), URLError(.networkConnectionLost), WordlessAnswer(status: 503),
                             WordlessAnswer(status: 429), FloorTestError.signedOut, FloorTestError.termsNeeded,
                             FloorTestError.unsupportedResponse, FloorTestError.message(SendEntry.beingSaved)]
        for error in open { XCTAssertEqual(SendEntry.afterUpload(error, sameScope: true), .open, "\(error)") }
    }

    func testTheServersWordsAreTheOnlyRealAnswer() {
        XCTAssertEqual(SendEntry.afterUpload(FloorTestError.message("This upload took too long and expired, so nothing was sent. Send the track again."), sameScope: true), .answer)
        XCTAssertEqual(SendEntry.afterUpload(FloorTestError.deskGone, sameScope: true), .answer)
    }

    func testACancelKeepsItOpenForCheckAgain() {
        XCTAssertEqual(SendEntry.afterUpload(CancellationError(), sameScope: true), .cancelled)
        XCTAssertEqual(SendEntry.afterUpload(URLError(.cancelled), sameScope: true), .cancelled)
    }

    func testAnotherDeskOrSignInDropsTheNoticeWhateverTheError() {
        for error: Error in [URLError(.timedOut), CancellationError(), FloorTestError.message("x"), WordlessAnswer(status: 502)] {
            XCTAssertEqual(SendEntry.afterUpload(error, sameScope: false), .stale, "\(error)")
        }
    }

    func testCheckAgainStopsBeforeTheServersTwoHours() {
        let since = Date(timeIntervalSince1970: 0)
        XCTAssertTrue(SendEntry.canCheckAgain(since: since, now: since.addingTimeInterval(99 * 60)))
        XCTAssertFalse(SendEntry.canCheckAgain(since: since, now: since.addingTimeInterval(100 * 60)))
        XCTAssertLessThan(SendEntry.checkAgainWindow, 2 * 60 * 60)
    }
}

/// Asking the same upload again: the open answers are asked again, a real answer or a cancel stops at once.
@MainActor
final class SendConfirmTests: XCTestCase {
    private final class Box { var count = 0; var waits: [UInt64] = [] }

    func testAskedAgainUntilTheReceiptComes() async throws {
        let calls = Box()
        let answer = try await SendEntry.confirm(keepGoing: { true }, sleep: { calls.waits.append($0) }) {
            calls.count += 1
            if calls.count < 3 { throw URLError(.timedOut) }
            return .sent(receipt: "r1")
        }
        XCTAssertEqual(answer, .sent(receipt: "r1"))
        XCTAssertEqual(calls.count, 3)
        XCTAssertEqual(calls.waits, [5, 15, 30].map { $0 * 1_000_000_000 })
    }

    func testAHeldTrackIsAnAnswer() async throws {
        let answer = try await SendEntry.confirm(keepGoing: { true }, sleep: { _ in }) { .held("held") }
        XCTAssertEqual(answer, .held("held"))
    }

    func testGivesUpWithTheLastOpenErrorAfterTheWaits() async {
        let calls = Box()
        do {
            _ = try await SendEntry.confirm(keepGoing: { true }, sleep: { _ in }) {
                calls.count += 1
                throw URLError(.timedOut)
            }
            XCTFail("expected the open error")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .timedOut)
            XCTAssertTrue(SendEntry.leavesItOpen(error))
        }
        XCTAssertEqual(calls.count, SendEntry.confirmWaits.count)
    }

    func testARealAnswerStopsAtOnce() async {
        let calls = Box()
        let expired = "This upload took too long and expired, so nothing was sent. Send the track again."
        do {
            _ = try await SendEntry.confirm(keepGoing: { true }, sleep: { _ in }) {
                calls.count += 1
                throw FloorTestError.message(expired)
            }
            XCTFail("expected the server's words")
        } catch FloorTestError.message(let words) {
            XCTAssertEqual(words, expired)
        } catch {
            XCTFail("unexpected \(error)")
        }
        XCTAssertEqual(calls.count, 1)
    }

    func testStopsWhenTheDeskOrSignInChanges() async {
        let calls = Box()
        do {
            _ = try await SendEntry.confirm(keepGoing: { false }, sleep: { _ in }) {
                calls.count += 1
                return .sent(receipt: "r1")
            }
            XCTFail("expected a stop")
        } catch {
            XCTAssertTrue(SendEntry.isCancel(error))
        }
        XCTAssertEqual(calls.count, 0)
    }

    func testACancelledAskStopsAtOnce() async {
        let calls = Box()
        do {
            _ = try await SendEntry.confirm(keepGoing: { true }, sleep: { _ in }) {
                calls.count += 1
                throw URLError(.cancelled)
            }
            XCTFail("expected a cancel")
        } catch {
            XCTAssertTrue(SendEntry.isCancel(error))
        }
        XCTAssertEqual(calls.count, 1)
    }

    override func tearDown() { MockURLProtocol.handler = nil; super.tearDown() }

    private final class Bodies: @unchecked Sendable {
        private let lock = NSLock()
        private var all: [String] = []
        func add(_ s: String) -> Int { lock.lock(); defer { lock.unlock() }; all.append(s); return all.count }
        var list: [String] { lock.lock(); defer { lock.unlock() }; return all }
    }

    private static func body(_ request: URLRequest) -> String {
        if let body = request.httpBody { return String(decoding: body, as: UTF8.self) }
        guard let stream = request.httpBodyStream else { return "" }
        stream.open(); defer { stream.close() }
        var data = Data(); var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return String(decoding: data, as: UTF8.self)
    }

    private func client() -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        return APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
    }

    /// The notice claims the file is uploaded only when that's known.
    func testTheNoticeSaysUploadedOnlyWhenKnown() {
        for (checking, canCheck) in [(true, true), (false, true), (false, false)] {
            XCTAssertTrue(SendEntry.notice(uploaded: true, checking: checking, canCheck: canCheck).contains("is uploaded"))
            XCTAssertFalse(SendEntry.notice(uploaded: false, checking: checking, canCheck: canCheck).contains("uploaded"))
        }
    }

    /// Resumed after the server's window: the next ask never goes out.
    func testNoAskGoesOutPastTheWindow() async {
        let started = SendClock.Stamp(wall: Date(timeIntervalSince1970: 0), monotonic: 0, boot: "b")
        let record = PendingSend(handle: "dj", uploadId: "u", signInMark: "m", desk: nil, fileName: "f",
                                 started: started, phase: .open)
        let calls = Box()
        var clock: TimeInterval = 10
        do {
            _ = try await SendEntry.confirm(keepGoing: {
                record.mayBeAsked(mark: "m", desk: nil, now: .init(wall: started.wall, monotonic: clock, boot: "b"))
            }, sleep: { _ in clock = calls.count == 0 ? 20 : 3 * 3_600 }) {
                calls.count += 1
                throw URLError(.networkConnectionLost)
            }
            XCTFail("expected a stop")
        } catch {
            XCTAssertTrue(SendEntry.isCancel(error))
        }
        XCTAssertEqual(calls.count, 1)
    }

    /// A gateway page with no words says nothing about the track, whatever its status.
    func testAWordlessPageCarriesItsStatus() async {
        for (status, open) in [(502, true), (403, true), (429, true)] {
            MockURLProtocol.handler = { request in
                (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "text/html"])!,
                 Data("<html>blocked</html>".utf8))
            }
            do {
                _ = try await client().completeSend(to: "dj", uploadId: "u-1", token: "t")
                XCTFail("expected a refusal")
            } catch {
                XCTAssertEqual(error as? WordlessAnswer, WordlessAnswer(status: status))
                XCTAssertEqual(SendEntry.leavesItOpen(error), open)
            }
        }
    }

    /// Found being saved, then refused with no words: still open.
    func testAWordlessAnswerAfterBeingSavedStaysOpen() async {
        let bodies = Bodies()
        MockURLProtocol.handler = { request in
            let first = bodies.add(Self.body(request)) == 1
            return (HTTPURLResponse(url: request.url!, statusCode: first ? 409 : 403, httpVersion: nil, headerFields: nil)!,
                    first ? Data(#"{"error":"This file is already being saved."}"#.utf8) : Data())
        }
        do {
            _ = try await client().completeSend(to: "dj", uploadId: "u-1", token: "t", sleep: { _ in })
            XCTFail("expected no answer")
        } catch {
            XCTAssertEqual(PendingSend.phase(after: .failure(error)), .open)
        }
        XCTAssertEqual(bodies.list.count, 2)
    }

    /// The real call: the same upload id asked again comes back with the same receipt.
    func testTheSameUploadIsAskedAgain() async throws {
        let bodies = Bodies()
        MockURLProtocol.handler = { request in
            if bodies.add(Self.body(request)) == 1 { throw URLError(.timedOut) }
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
                    Data(#"{"token":"same-receipt"}"#.utf8))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        let client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        let ask = { try await client.completeSend(to: "dj", uploadId: "u-1", token: "t") }
        do {
            _ = try await ask()
            XCTFail("expected the timeout")
        } catch {
            XCTAssertTrue(SendEntry.leavesItOpen(error))
        }
        let answer = try await SendEntry.confirm(keepGoing: { true }, sleep: { _ in }, ask: ask)
        XCTAssertEqual(answer, .sent(receipt: "same-receipt"))
        XCTAssertEqual(bodies.list.count, 2)
        XCTAssertEqual(bodies.list[0], bodies.list[1])
        XCTAssertTrue(bodies.list[1].contains("u-1"))
    }
}
