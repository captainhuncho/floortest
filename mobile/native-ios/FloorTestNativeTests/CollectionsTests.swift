import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The read-only Collections screens: the two GET calls, their shapes, and how errors come back.
final class CollectionsTests: XCTestCase {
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

    func testListIsAnAuthenticatedGetAndDecodes() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/collections")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            XCTAssertNil(request.httpBody)
            return Self.reply(request, 200, #"{"collections":[{"id":3,"name":"Friday set","active":true,"closed":false,"closesAt":1800000000000,"tracks":12,"waiting":3,"kept":4},{"id":4,"name":"Old call","active":false,"closed":true,"closesAt":null,"tracks":1,"waiting":0,"kept":1}]}"#)
        }

        let list = try await client.collections(token: "access")

        XCTAssertEqual(list.map(\.id), [3, 4])
        XCTAssertEqual(list[0].counts, "12 tracks · 3 waiting · 4 kept")
        XCTAssertEqual(list[1].counts, "1 track · 0 waiting · 1 kept")
        XCTAssertEqual(list.map(\.status), [.receiving, .closed])
        XCTAssertNil(list[1].closesAt)
    }

    func testNotTakingSendsSaysNotReceivingNeverPaused() {
        let c = Self.make(active: false)
        XCTAssertEqual(c.status, .notReceiving)
        XCTAssertEqual(c.status.label, "NOT RECEIVING")
        XCTAssertFalse(c.counts.contains("Paused"))
        XCTAssertEqual(Self.make(closed: true).status.label, "CLOSED")
        XCTAssertEqual(Self.make().status.label, "RECEIVING")
    }

    // MARK: Sleeve card logic

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)
    private static func ms(days: Double) -> Double { (now.timeIntervalSince1970 + days * 86_400) * 1000 }

    private static func make(id: Int = 1, name: String = "x", active: Bool = true, closed: Bool = false,
                             closesAt: Double? = nil, tracks: Int = 2, waiting: Int = 0) -> CollectionSummary {
        CollectionSummary(id: id, name: name, active: active, closed: closed, closesAt: closesAt, tracks: tracks, waiting: waiting, kept: 0)
    }

    func testCardShowsWaitingCountOnlyAboveZero() {
        XCTAssertEqual(Self.make(waiting: 3).cardNote(now: Self.now), .waiting(3))
        XCTAssertNil(Self.make(waiting: 0).cardNote(now: Self.now))
    }

    func testWaitingWinsOverAClosingDay() {
        let c = Self.make(closesAt: Self.ms(days: 2), waiting: 1)
        XCTAssertEqual(c.cardNote(now: Self.now), .waiting(1))
    }

    func testClosingDayOnlyWhenOpenAndWithinFourteenDays() {
        XCTAssertEqual(Self.make(closesAt: Self.ms(days: 5)).cardNote(now: Self.now), .closes(Self.ms(days: 5)))
        XCTAssertEqual(Self.make(closesAt: Self.ms(days: 14)).cardNote(now: Self.now), .closes(Self.ms(days: 14)))
        XCTAssertNil(Self.make(closesAt: Self.ms(days: 15)).cardNote(now: Self.now))
        XCTAssertNil(Self.make(closesAt: Self.ms(days: -1)).cardNote(now: Self.now))
        XCTAssertNil(Self.make(closed: true, closesAt: Self.ms(days: 3)).cardNote(now: Self.now))
    }

    func testCardIsOneSpokenElementWithTheClosingDay() {
        let c = Self.make(name: "Friday set", closesAt: Self.ms(days: 30), waiting: 3)
        XCTAssertEqual(c.spokenLabel(closesDay: "Fri 5 Dec"), "Friday set, receiving, 3 waiting, closes Fri 5 Dec. Opens its tracks.")
        let shut = Self.make(name: "Old", closed: true, closesAt: Self.ms(days: -3))
        XCTAssertEqual(shut.spokenLabel(closesDay: "Mon 1 Dec"), "Old, closed, 0 waiting. Opens its tracks.")
    }

    func testSortsKeepServerOrderOnTies() {
        let list = [
            Self.make(id: 1, name: "beta", closed: true, waiting: 5),
            Self.make(id: 2, name: "Alpha", active: false, waiting: 0),
            Self.make(id: 3, name: "gamma", waiting: 2),
            Self.make(id: 4, name: "alpha 2", waiting: 2),
        ]
        XCTAssertEqual(CollectionSort.receivingFirst.apply(list).map(\.id), [3, 4, 2, 1])
        XCTAssertEqual(CollectionSort.newest.apply(list).map(\.id), [4, 3, 2, 1])
        XCTAssertEqual(CollectionSort.mostWaiting.apply(list).map(\.id), [1, 3, 4, 2])
        XCTAssertEqual(CollectionSort.name.apply(list).map(\.id), [2, 4, 1, 3])
        XCTAssertEqual(CollectionSort.allCases.map(\.rawValue), ["Receiving first", "Newest", "Most waiting", "Name"])
    }

    func testGridColumnsForPhoneIPadAndLargeText() {
        let phone = CollectionsGrid(width: 390, accessibilitySize: false)
        XCTAssertEqual([phone.columns], [2]); XCTAssertEqual(phone.gutter, 16); XCTAssertEqual(phone.gap, 12)
        XCTAssertEqual(CollectionsGrid(width: 320, accessibilitySize: false).columns, 2)
        XCTAssertEqual(CollectionsGrid(width: 430, accessibilitySize: false).columns, 2)
        let pad = CollectionsGrid(width: 820, accessibilitySize: false)
        XCTAssertEqual(pad.columns, 3); XCTAssertEqual(pad.gutter, 24); XCTAssertEqual(pad.gap, 16)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: false).columns, 4)
        XCTAssertEqual(CollectionsGrid(width: 390, accessibilitySize: true).columns, 1)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: true).columns, 1)
    }

    func testWebsiteLinkIsAFixedPathOnTheServersHost() {
        XCTAssertEqual(CollectionsWebsite.url(host: "floortest.app").absoluteString, "https://floortest.app/dashboard/collections")
        XCTAssertEqual(CollectionsWebsite.url(host: nil).absoluteString, "https://floortest.app/dashboard/collections")
    }

    func testAddStaysHiddenUntilCreateRoutesExist() {
        XCTAssertFalse(CollectionsAdd.visible)
    }

    func testDetailDecodesWithNullPeaksAndExtraFields() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/collections/3")
            XCTAssertEqual(request.httpMethod, "GET")
            return Self.reply(request, 200, #"{"collection":{"id":3,"name":"Friday set"},"tracks":[{"id":9,"title":"Signal","artist":"Nova","sender":"A&R","collection":null,"genre":"House","duration":300,"bpm":124,"peaks":null,"played":true,"downloaded":false,"decision":"kept","hasMessage":false,"createdAt":1700000000000,"energy":null,"cueCount":0,"audio":"/api/v1/tracks/9/audio"},{"id":8,"title":"Dust","artist":"Ama","sender":"Label","collection":null,"genre":"Techno","duration":null,"bpm":null,"peaks":[0.1,0.5],"played":false,"downloaded":false,"decision":null,"hasMessage":true,"createdAt":1690000000000,"energy":2,"cueCount":1,"audio":"/api/v1/tracks/8/audio"}]}"#)
        }

        let detail = try await client.collection(id: 3, token: "access")

        XCTAssertEqual(detail.collection.name, "Friday set")
        XCTAssertEqual(detail.tracks.map(\.id), [9, 8])
        XCTAssertEqual(detail.tracks.map(\.decisionLabel), ["Kept", "Waiting"])
        XCTAssertEqual(detail.tracks[0].floorTrack.id, 9)
        XCTAssertNil(detail.tracks[0].floorTrack.collection)
    }

    func testPassedTrackReadsNotForMe() {
        let t = CollectionDetail.Track(id: 1, title: "a", artist: "b", sender: "c", genre: "d", duration: nil, bpm: nil, decision: "passed", createdAt: 0, audio: "")
        XCTAssertEqual(t.decisionLabel, "Not for me")
    }

    func testSomeoneElsesCollectionIsAPlainNotFound() async {
        MockURLProtocol.handler = { Self.reply($0, 404, #"{"error":"Not found"}"#) }
        do {
            _ = try await client.collection(id: 99, token: "access")
            XCTFail("Expected an error")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .message("Not found"))
        }
    }

    func testTermsAndSignedOutMapLikeTheOtherScreens() async {
        MockURLProtocol.handler = { Self.reply($0, 403, #"{"error":"Accept the Terms","termsNeeded":true}"#) }
        do { _ = try await client.collections(token: "access"); XCTFail("Expected termsNeeded") }
        catch { XCTAssertEqual(error as? FloorTestError, .termsNeeded) }

        MockURLProtocol.handler = { Self.reply($0, 401, #"{"error":"expired"}"#) }
        do { _ = try await client.collections(token: "expired"); XCTFail("Expected signedOut") }
        catch { XCTAssertEqual(error as? FloorTestError, .signedOut) }
    }
}
