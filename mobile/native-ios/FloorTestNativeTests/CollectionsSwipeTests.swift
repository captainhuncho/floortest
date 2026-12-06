import XCTest
@testable import FloorTestNativeCore

/// Swiping across Collections moves between Callouts and Projects (#379), only on a clear sideways swipe.
final class CollectionsSwipeTests: XCTestCase {
    func testSwipeLeftOnCalloutsGoesToProjects() {
        XCTAssertEqual(CollectionsSwipe.target(from: .callouts, dx: -120, dy: 10, startX: 200), .projects)
    }

    func testSwipeRightOnProjectsGoesToCallouts() {
        XCTAssertEqual(CollectionsSwipe.target(from: .projects, dx: 120, dy: -8, startX: 120), .callouts)
    }

    func testSwipePastTheEndStays() {
        XCTAssertNil(CollectionsSwipe.target(from: .callouts, dx: 120, dy: 0, startX: 120))
        XCTAssertNil(CollectionsSwipe.target(from: .projects, dx: -120, dy: 0, startX: 200))
    }

    func testShortSwipeStays() {
        XCTAssertNil(CollectionsSwipe.target(from: .callouts, dx: -40, dy: 0, startX: 200))
    }

    func testMostlyVerticalDragIsAScroll() {
        XCTAssertNil(CollectionsSwipe.target(from: .callouts, dx: -90, dy: 80, startX: 200))
    }

    func testDragFromTheLeftEdgeIsLeftToTheSystem() {
        XCTAssertNil(CollectionsSwipe.target(from: .projects, dx: 160, dy: 0, startX: 12))
    }
}
