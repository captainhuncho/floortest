import XCTest
@testable import FloorTestNativeCore

final class ShareCardTests: XCTestCase {
    private let day = 86_400_000.0
    private let now = 1_800_000_000_000.0

    private func callout(_ id: Int, _ name: String, closesIn days: Double?, active: Bool = true, closed: Bool = false) -> CollectionSummary {
        CollectionSummary(id: id, name: name, active: active, closed: closed,
                          closesAt: days.map { now + $0 * day }, tracks: 3, waiting: 1, kept: 1)
    }

    func testWithNoOpenCalloutTheOnlyCardIsTheLink() {
        let targets = ShareCard.targets([callout(1, "Closed one", closesIn: 3, closed: true)], now: now)
        XCTAssertEqual(targets, [.link])
        XCTAssertEqual(ShareCard.start(targets), .link)
    }

    func testNoCollectionsYetStillOffersTheLink() {
        XCTAssertEqual(ShareCard.targets(nil, now: now), [.link])
    }

    func testThePickerListsTheLinkThenOpenCalloutsClosingSoonestFirst() {
        let targets = ShareCard.targets([
            callout(1, "No end date", closesIn: nil),
            callout(2, "Later", closesIn: 9),
            callout(3, "Sooner", closesIn: 2),
        ], now: now)
        XCTAssertEqual(targets, [.link, .callout(id: 3, name: "Sooner"), .callout(id: 2, name: "Later"), .callout(id: 1, name: "No end date")])
    }

    func testThePreviewStartsOnTheCalloutClosingSoonest() {
        let targets = ShareCard.targets([callout(2, "Later", closesIn: 9), callout(3, "Sooner", closesIn: 2)], now: now)
        XCTAssertEqual(ShareCard.start(targets), .callout(id: 3, name: "Sooner"))
    }

    func testClosedPausedAndPastCalloutsAreNeverOffered() {
        let targets = ShareCard.targets([
            callout(1, "Closed", closesIn: 3, closed: true),
            callout(2, "Paused", closesIn: 3, active: false),
            callout(3, "Past date", closesIn: -1),
            callout(4, "Open", closesIn: 3),
        ], now: now)
        XCTAssertEqual(targets, [.link, .callout(id: 4, name: "Open")])
    }
}
