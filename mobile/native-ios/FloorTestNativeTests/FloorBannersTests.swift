import XCTest
@testable import FloorTestNativeCore

final class FloorBannersTests: XCTestCase {
    private let day = 86_400_000.0
    private let now = 1_796_029_200_000.0

    private func track(_ id: Int, in collection: String? = nil, age: Double = 0.1) -> FloorTrack {
        FloorTrack(id: id, title: "T", artist: "A", genre: "House", bpm: nil, duration: 240, setsOk: false,
                   createdAt: now - age * day, sender: "Ama", collection: collection, audio: "/a")
    }

    /// Every place last opened a day ago, unless named in `seen` (key -> ms).
    private func since(_ seen: [String: Double] = [:]) -> (String) -> Double {
        { seen[$0] ?? self.now - self.day }
    }

    private func titles(_ queue: [FloorTrack]?, _ seen: [String: Double] = [:]) -> [String] {
        FloorBanners.banners(queue: queue, since: since(seen)).map(\.title)
    }

    func testNothingWithoutTheQueueOrWithNothingNew() {
        XCTAssertEqual(titles(nil), [])
        XCTAssertEqual(titles([]), [])
        XCTAssertEqual(titles([track(1, in: "X", age: 3)]), [], "arrived before the place was last opened")
        XCTAssertNil(FloorBanners.top(queue: [track(1, age: 3)], since: since()))
    }

    func testEachPlaceCountsFromWhenItWasLastOpened() {
        let queue = [track(1, in: "Harmattan Callout", age: 0.5), track(2, in: "Harmattan Callout", age: 0.2),
                     track(3, in: "Amapiano Friday", age: 0.5)]
        let opened = ["c:Harmattan Callout": now - 0.3 * day]
        XCTAssertEqual(titles(queue, opened), ["1 new track in Amapiano Friday", "1 new track in Harmattan Callout"])
        XCTAssertEqual(FloorBanners.count(collection: "Harmattan Callout", queue: queue, since: since(opened)), 1)
        XCTAssertEqual(FloorBanners.count(collection: "Harmattan Callout", queue: queue, since: since()), 2)
        XCTAssertEqual(FloorBanners.count(collection: "Nope", queue: queue, since: since()), 0)
    }

    func testTheFloorShowsOnlyTheBusiestPlace() {
        let queue = [track(1, in: "Harmattan Callout"), track(2, in: "Harmattan Callout"), track(3, in: "Harmattan Callout"),
                     track(4), track(5, in: " "), track(6, in: "Amapiano Friday")]
        let top = FloorBanners.top(queue: queue, since: since())
        XCTAssertEqual(top?.badge, "3 new")
        XCTAssertEqual(top?.place, "in Harmattan Callout")
        XCTAssertEqual(titles(queue), [
            "3 new tracks in Harmattan Callout",
            "2 new tracks on your link",
            "1 new track in Amapiano Friday",
        ])
    }

    func testATiePutsTheLinkFirstThenCollectionsByName() {
        XCTAssertEqual(titles([track(1, in: "Zed"), track(2, in: "Alpha"), track(3)]),
                       ["1 new track on your link", "1 new track in Alpha", "1 new track in Zed"])
    }

    func testOpeningTheQueueClearsOnlyTheLinkCount() {
        let queue = [track(1), track(2, in: "X")]
        XCTAssertEqual(titles(queue, [FloorBanners.linkKey: now]), ["1 new track in X"])
    }

    func testMarksStartFromTheFirstReadAndClearOnOpen() throws {
        let suite = "FloorBannersTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let marks = NewTrackMarks(defaults: defaults)
        let start = marks.since("c:X")
        XCTAssertEqual(marks.since("c:Y"), start, "a fresh install counts nothing as new")
        marks.markSeen("c:X", at: start + 5)
        XCTAssertEqual(marks.since("c:X"), start + 5)
        XCTAssertEqual(marks.since("c:Y"), start)
    }

    func testWordsSayTrackNeverSong() {
        for title in titles([track(1, in: "X"), track(2)]) { XCTAssertFalse(title.lowercased().contains("song")) }
    }
}
