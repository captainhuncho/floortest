import XCTest
@testable import FloorTestNativeCore

/// The Floor's getting-started card and Your link.
final class FloorExtrasTests: XCTestCase {
    func testPublicLinkIsHttpsHostAndHandle() {
        let url = PublicLink.url(host: "floortest.app", handle: "dj_kofi-2")
        XCTAssertEqual(url?.absoluteString, "https://floortest.app/dj_kofi-2")
        XCTAssertEqual(url.map(PublicLink.display), "floortest.app/dj_kofi-2")
    }

    func testPublicLinkRefusesAnythingButAPlainHandle() {
        for bad in ["", "Kofi", "kofi/../admin", "kofi?x=1", "kofi#a", "a b", "@kofi", String(repeating: "a", count: 31), "kofi.app"] {
            XCTAssertNil(PublicLink.url(host: "floortest.app", handle: bad), bad)
        }
    }

    func testStepsDecodeAndCountDone() throws {
        let json = #"{"steps":[{"id":"profile","done":true,"label":"Add a photo","hint":"h"},{"id":"share","done":false,"label":"Share your link","hint":"h"}]}"#
        struct Card: Decodable { let steps: [StartStep]? }
        let card = try JSONDecoder().decode(Card.self, from: Data(json.utf8))
        XCTAssertEqual(card.steps.map(StartCard.progress), "1 of 2 done")
    }

    func testNoCardDecodesAsNil() throws {
        struct Card: Decodable { let steps: [StartStep]? }
        XCTAssertNil(try JSONDecoder().decode(Card.self, from: Data(#"{"steps":null}"#.utf8)).steps)
    }
}

/// Prepare's crate lines, as the website's.
final class CrateTests: XCTestCase {
    private func track(_ id: Int, duration: Double?, downloaded: Bool = false) -> CrateTrack {
        CrateTrack(id: id, title: "T\(id)", artist: "A", sender: "S", genre: "House", duration: duration, bpm: 124,
                   downloaded: downloaded)
    }

    func testEmptyCrateSaysNothingKept() {
        XCTAssertEqual(Crate.lines([]), ["Nothing kept yet"])
    }

    func testCountLengthAndDownloaded() {
        let tracks = [track(1, duration: 360, downloaded: true), track(2, duration: 420)]
        XCTAssertEqual(Crate.lines(tracks), ["2 kept tracks · 13 min", "1 downloaded"])
        XCTAssertEqual(Crate.lines([track(1, duration: 300)]), ["1 kept track · 5 min"])
    }

    func testLengthLeftOutWhenATrackHasNone() {
        XCTAssertEqual(Crate.lines([track(1, duration: 300), track(2, duration: nil)]), ["2 kept tracks"])
    }

    func testLengthMatchesTheWebsite() {
        XCTAssertEqual(Crate.length(48 * 60), "48 min")
        XCTAssertEqual(Crate.length(65 * 60), "1 h 05 min")
        XCTAssertEqual(Crate.length(120 * 60), "2 h 00 min")
        XCTAssertEqual(Crate.length(29), "0:29")
        XCTAssertEqual(Crate.length(30), "1 min")
    }

    func testCrateTracksDecodeAndPlayAsFloorTracks() throws {
        let json = #"{"tracks":[{"id":7,"title":"Night","artist":"Kofi","sender":"Ama","genre":"Afro House","duration":301.5,"bpm":122,"downloaded":false}]}"#
        struct Body: Decodable { let tracks: [CrateTrack] }
        let t = try XCTUnwrap(JSONDecoder().decode(Body.self, from: Data(json.utf8)).tracks.first)
        XCTAssertEqual(t.floorTrack.id, 7)
        XCTAssertEqual(t.floorTrack.audio, "/api/v1/tracks/7/audio")
    }
}
