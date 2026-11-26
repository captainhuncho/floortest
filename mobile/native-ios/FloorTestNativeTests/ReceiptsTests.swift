import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The Sent list and receipt read GET /api/v1/sends and print its steps the way the website does.
final class ReceiptsTests: XCTestCase {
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

    private func send(listened: Double? = nil, downloaded: Double? = nil, replied: Double? = nil, playedOut: Double? = nil, notListened: Bool = false) -> SentTrack {
        SentTrack(token: "t", title: "Second Light", artist: "Kofi", receiver: "Max", handle: "max", sentAt: 1_000,
                  listenedAt: listened, downloadedAt: downloaded, repliedAt: replied, playedOutAt: playedOut, notListened: notListened)
    }

    func testSendsReadsTheServerListWithTheSignedInToken() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/sends")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            let body = #"{"sends":[{"token":"abc","title":"Second Light","artist":"Kofi","receiver":"Max","handle":"max","sentAt":1700000000000,"listenedAt":1700000100000,"downloadedAt":null,"repliedAt":null,"playedOutAt":null,"notListened":false}]}"#
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        let sends = try await client.sends(token: "access")
        XCTAssertEqual(sends.count, 1)
        XCTAssertEqual(sends[0].token, "abc")
        XCTAssertEqual(sends[0].listenedAt, 1_700_000_100_000)
        XCTAssertNil(sends[0].downloadedAt)
    }

    func testTheLatestStepIsTheStrongestOneReached() {
        XCTAssertEqual(Receipt.latest(send()).label, "Delivered")
        XCTAssertEqual(Receipt.latest(send(listened: 2)).label, "Listened")
        XCTAssertEqual(Receipt.latest(send(listened: 2, downloaded: 3)).label, "Downloaded")
        XCTAssertEqual(Receipt.latest(send(listened: 2, replied: 4)).label, "Replied")
        XCTAssertEqual(Receipt.latest(send(listened: 2, downloaded: 3, replied: 4, playedOut: 5)).label, "Played out")
        XCTAssertTrue(Receipt.latest(send()).lit)
    }

    func testAnUnheardTrackPastTheWindowStaysDim() {
        let step = Receipt.latest(send(notListened: true))
        XCTAssertEqual(step.label, "Not listened to in 90 days")
        XCTAssertFalse(step.lit)
    }

    func testTheReceiptHasTheFiveStepsInOrderWithTheWebsiteMeanings() {
        let steps = Receipt.steps(send(listened: 2))
        XCTAssertEqual(steps.map(\.label), ["Delivered", "Listened", "Downloaded", "Replied", "Played out"])
        XCTAssertEqual(steps.map { $0.at != nil }, [true, true, false, false, false])
        XCTAssertEqual(steps[1].means, "Played for at least 30 seconds, or a quarter of the track if it's shorter.")
    }

    func testTheCountsLineMatchesTheWebsite() {
        XCTAssertEqual(Receipt.counts([]), "0 tracks sent")
        XCTAssertEqual(Receipt.counts([send(listened: 2)]), "1 track sent · 1 listened to")
        XCTAssertEqual(Receipt.counts([send(), send(listened: 2)]), "2 tracks sent · 1 listened to")
    }
}
