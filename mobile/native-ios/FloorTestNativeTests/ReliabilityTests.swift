import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Board #144: a choice sent on the way out runs inside one ask for time, handed back exactly once.
@MainActor
final class BackgroundWorkTests: XCTestCase {
    private var begun: [String] = []
    private var ended: [Int] = []
    private var expire: (@MainActor () -> Void)?

    override func setUp() {
        super.setUp()
        begun = []
        ended = []
        expire = nil
        BackgroundWork.begin = { [unowned self] name, expired in
            self.begun.append(name)
            self.expire = expired
            return 42
        }
        BackgroundWork.end = { [unowned self] id in self.ended.append(id) }
    }

    override func tearDown() {
        BackgroundWork.begin = { _, _ in 0 }
        BackgroundWork.end = { _ in }
        super.tearDown()
    }

    func testTheWorkRunsInsideOneAskAndHandsItBackOnce() async {
        var ran = false
        await BackgroundWork.run("Queue choice") { ran = true }.value
        XCTAssertTrue(ran)
        XCTAssertEqual(begun, ["Queue choice"])
        XCTAssertEqual(ended, [42])
    }

    func testWhenTimeRunsOutTheWorkIsCancelledAndTheTimeHandedBackOnce() async {
        var sawCancel = false
        let task = BackgroundWork.run("Queue choice") {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            sawCancel = Task.isCancelled
        }
        await Task.yield()
        expire?()
        await task.value
        XCTAssertTrue(sawCancel)
        XCTAssertEqual(ended, [42])
    }
}

/// Board #146: a sign-in that ends stops whatever registered, once, and an owner that has gone is skipped.
@MainActor
final class SignInEndedTests: XCTestCase {
    private final class Owner {}

    func testFiresEachLiveOwnerOnce() {
        let a = Owner()
        let b = Owner()
        var calls: [String] = []
        SignInEnded.register(a) { calls.append("a") }
        SignInEnded.register(b) { calls.append("b") }
        SignInEnded.register(a) { calls.append("a2") }
        SignInEnded.fire()
        XCTAssertEqual(calls, ["b", "a2"])
    }

    func testAnOwnerThatHasGoneIsSkipped() {
        var calls = 0
        var owner: Owner? = Owner()
        SignInEnded.register(owner!) { calls += 1 }
        owner = nil
        SignInEnded.fire()
        XCTAssertEqual(calls, 0)
        XCTAssertNil(owner)
    }
}

/// Board #468: "already being saved" is asked again after a wait and gets the same track; other refusals are not.
final class SendCompleteRetryTests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        client = nil
        super.tearDown()
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
    }

    private final class Counter: @unchecked Sendable {
        private let lock = NSLock()
        private var value = 0
        private var waits: [UInt64] = []
        func next() -> Int { lock.lock(); defer { lock.unlock() }; value += 1; return value }
        func wait(_ n: UInt64) { lock.lock(); waits.append(n); lock.unlock() }
        var count: Int { lock.lock(); defer { lock.unlock() }; return value }
        var slept: [UInt64] { lock.lock(); defer { lock.unlock() }; return waits }
    }

    func testBeingSavedIsAskedAgainAndGetsTheSameTrack() async throws {
        let calls = Counter()
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/sends/complete")
            if calls.next() < 3 { return Self.reply(request, 409, #"{"error":"This file is already being saved."}"#) }
            return Self.reply(request, 200, #"{"token":"receipt-1"}"#)
        }
        let outcome = try await client.completeSend(to: "dj", uploadId: "u1", token: "t") { calls.wait($0) }
        XCTAssertEqual(outcome, .sent(receipt: "receipt-1"))
        XCTAssertEqual(calls.count, 3)
        XCTAssertEqual(calls.slept, [2_000_000_000, 4_000_000_000])
    }

    func testAfterTheLastWaitTheServerWordsShow() async {
        let calls = Counter()
        MockURLProtocol.handler = { request in
            _ = calls.next()
            return Self.reply(request, 409, #"{"error":"This file is already being saved."}"#)
        }
        do {
            _ = try await client.completeSend(to: "dj", uploadId: "u1", token: "t") { calls.wait($0) }
            XCTFail("expected the refusal")
        } catch FloorTestError.message(let words) {
            XCTAssertEqual(words, SendEntry.beingSaved)
        } catch {
            XCTFail("unexpected \(error)")
        }
        XCTAssertEqual(calls.count, SendEntry.beingSavedWaits.count + 1)
    }

    func testOtherRefusalsAreNotAskedAgain() async {
        let calls = Counter()
        MockURLProtocol.handler = { request in
            _ = calls.next()
            return Self.reply(request, 410, #"{"error":"This upload took too long and expired, so nothing was sent. Send the track again."}"#)
        }
        _ = try? await client.completeSend(to: "dj", uploadId: "u1", token: "t") { calls.wait($0) }
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls.slept, [])
    }
}
