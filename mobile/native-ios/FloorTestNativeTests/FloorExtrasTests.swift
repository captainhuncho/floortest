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
