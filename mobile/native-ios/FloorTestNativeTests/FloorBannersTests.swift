import XCTest
@testable import FloorTestNativeCore

final class FloorBannersTests: XCTestCase {
    private func track(_ id: Int, in collection: String? = nil, played: Bool? = false) -> FloorTrack {
        FloorTrack(id: id, title: "T", artist: "A", genre: "House", bpm: nil, duration: 240, setsOk: false,
                   createdAt: 1_796_029_200_000, sender: "Ama", collection: collection, audio: "/a", played: played)
    }

    private func titles(_ queue: [FloorTrack]?) -> [String] {
        FloorBanners.banners(queue: queue).map(\.title)
    }

    func testNothingWithoutTheQueueOrWhenEverythingIsPlayed() {
        XCTAssertEqual(titles(nil), [])
        XCTAssertEqual(titles([]), [])
        XCTAssertEqual(titles([track(1, in: "X", played: true)]), [], "played tracks are not new")
        XCTAssertNil(FloorBanners.top(queue: [track(1, played: true)]))
    }

    func testATrackStaysNewUntilItIsPlayed() {
        let queue = [track(1, in: "Harmattan Callout"), track(2, in: "Harmattan Callout", played: true),
                     track(3, in: "Amapiano Friday")]
        XCTAssertEqual(titles(queue), ["1 new track in Amapiano Friday", "1 new track in Harmattan Callout"])
        XCTAssertEqual(FloorBanners.count(collection: "Harmattan Callout", queue: queue), 1)
        XCTAssertEqual(FloorBanners.count(collection: "Nope", queue: queue), 0)
    }

    func testAnOlderServerWithoutPlayedCountsEveryWaitingTrack() {
        XCTAssertEqual(titles([track(1, in: "X", played: nil)]), ["1 new track in X"])
    }

    func testTheFloorShowsOnlyTheBusiestPlace() {
        let queue = [track(1, in: "Harmattan Callout"), track(2, in: "Harmattan Callout"), track(3, in: "Harmattan Callout"),
                     track(4), track(5, in: " "), track(6, in: "Amapiano Friday")]
        let top = FloorBanners.top(queue: queue)
        XCTAssertEqual(top?.badge, "3 new")
        XCTAssertEqual(top?.place, "in Harmattan Callout")
        XCTAssertEqual(titles(queue), [
            "3 new tracks in Harmattan Callout",
            "1 new track in Amapiano Friday",
        ])
    }

    func testATieGoesByNameAndLinkTracksMakeNoBanner() {
        XCTAssertEqual(titles([track(1, in: "Zed"), track(2, in: "Alpha"), track(3)]),
                       ["1 new track in Alpha", "1 new track in Zed"])
        XCTAssertNil(FloorBanners.top(queue: [track(1), track(2, in: " ")]), "only collections get a banner")
    }

    func testPlayedDecodesAndIsAbsentOnOlderServers() throws {
        let with = #"{"id":1,"title":"T","artist":"A","genre":"","bpm":null,"duration":null,"setsOk":false,"created_at":1,"sender":"S","collection":null,"audio":"/a","played":true}"#
        let without = #"{"id":2,"title":"T","artist":"A","genre":"","bpm":null,"duration":null,"setsOk":false,"created_at":1,"sender":"S","collection":null,"audio":"/a"}"#
        XCTAssertEqual(try JSONDecoder().decode(FloorTrack.self, from: Data(with.utf8)).played, true)
        XCTAssertNil(try JSONDecoder().decode(FloorTrack.self, from: Data(without.utf8)).played)
    }

    func testWordsSayTrackNeverSong() {
        for title in titles([track(1, in: "X"), track(2)]) { XCTAssertFalse(title.lowercased().contains("song")) }
    }
}
