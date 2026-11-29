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
        XCTAssertEqual(list[0].summary, "12 tracks · 3 waiting · 4 kept")
        XCTAssertEqual(list[1].summary, "Closed · 1 track · 0 waiting · 1 kept")
        XCTAssertNil(list[1].closesAt)
    }

    func testPausedCollectionSaysSo() {
        let c = CollectionSummary(id: 1, name: "x", active: false, closed: false, closesAt: nil, tracks: 2, waiting: 1, kept: 0)
        XCTAssertEqual(c.summary, "Paused · 2 tracks · 1 waiting · 0 kept")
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
