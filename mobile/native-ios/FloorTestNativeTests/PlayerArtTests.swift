import XCTest
@testable import FloorTestNativeCore

/// Board #450: the players show a cover at once from the large copy the screens already hold, then the original.
final class PlayerArtTests: XCTestCase {
    func testCalloutCoverLoadsLargeFirstThenOriginal() {
        XCTAssertEqual(PlayerArt.sizes(for: "/api/v1/collections/1/art?v=e418a8f991e3"), [.large, .original])
    }

    func testProjectAndTrackArtLoadLargeFirstThenOriginal() {
        XCTAssertEqual(PlayerArt.sizes(for: "/api/v1/projects/7/art"), [.large, .original])
        XCTAssertEqual(PlayerArt.sizes(for: "/api/v1/tracks/42/art"), [.large, .original])
    }

    func testARouteWithOnlyTheSmallCopyIsFetchedOnce() {
        XCTAssertEqual(PlayerArt.sizes(for: "/api/v1/tracks/42/cover"), [.thumb])
    }
}
