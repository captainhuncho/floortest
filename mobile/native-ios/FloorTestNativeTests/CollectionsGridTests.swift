import XCTest
@testable import FloorTestNativeCore

/// The Collections grid's card words, status, sort and columns.
final class CollectionsGridTests: XCTestCase {
    private func c(_ id: Int, _ name: String, active: Bool = true, closed: Bool = false, closesAt: Double? = nil,
                   tracks: Int = 0, waiting: Int = 0) -> CollectionSummary {
        CollectionSummary(id: id, name: name, active: active, closed: closed, closesAt: closesAt,
                          tracks: tracks, waiting: waiting, kept: 0)
    }
    private let day: (Double) -> String = { _ in "Fri 11 Dec" }

    func testStatusSaysReceivingNotReceivingOrClosed() {
        XCTAssertEqual(c(1, "A").status, .receiving)
        XCTAssertEqual(c(1, "A", active: false).status, .notReceiving)
        XCTAssertEqual(c(1, "A", closed: true).status, .closed)
        XCTAssertEqual(c(1, "A", active: true, closed: true).status.label, "CLOSED")
    }

    func testInitialsTakeTwoWordsOrTwoLetters() {
        XCTAssertEqual(c(1, "Summer Edits").initials, "SE")
        XCTAssertEqual(c(1, "villagers callout 2026").initials, "VC")
        XCTAssertEqual(c(1, "Warehouse").initials, "WA")
        XCTAssertEqual(c(1, "— Late / night").initials, "LN")
        XCTAssertEqual(c(1, "").initials, "")
    }

    func testCardNoteShowsClosingDayWhileOpenElseTrackCount() {
        XCTAssertEqual(c(1, "A", closesAt: 1, tracks: 4).cardNote(day: day), "Closes Fri 11 Dec")
        XCTAssertEqual(c(1, "A", closed: true, closesAt: 1, tracks: 4).cardNote(day: day), "4 tracks")
        XCTAssertEqual(c(1, "A", tracks: 1).cardNote(day: day), "1 track")
    }

    func testSpokenLabelSaysStatusWaitingNewAndNote() {
        XCTAssertEqual(c(1, "Summer Edits", tracks: 3, waiting: 2).spokenLabel(new: 1, day: day),
                       "Summer Edits, receiving, 2 waiting, 1 new, 3 tracks")
        XCTAssertEqual(c(1, "Old", closed: true).spokenLabel(new: 0, day: day), "Old, closed, 0 waiting, 0 tracks")
    }

    func testSortKeepsServerOrderOnTies() {
        let list = [c(1, "b", active: false), c(2, "a", closed: true), c(3, "c", waiting: 5), c(4, "d")]
        XCTAssertEqual(CollectionSort.receivingFirst.apply(list).map(\.id), [3, 4, 1, 2])
        XCTAssertEqual(CollectionSort.newest.apply(list).map(\.id), [4, 3, 2, 1])
        XCTAssertEqual(CollectionSort.mostWaiting.apply(list).map(\.id), [3, 1, 2, 4])
        XCTAssertEqual(CollectionSort.name.apply(list).map(\.id), [2, 1, 3, 4])
    }

    func testGridColumnsFollowWidthAndTextSize() {
        XCTAssertEqual(CollectionsGrid(width: 390, accessibilitySize: false).columns, 2)
        XCTAssertEqual(CollectionsGrid(width: 820, accessibilitySize: false).columns, 3)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: false).columns, 4)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: true).columns, 1)
    }

    func testWebsiteLinkIsFixedPathOnServerHost() {
        XCTAssertEqual(CollectionsWebsite.url(host: "floortest.app").absoluteString, "https://floortest.app/dashboard/collections")
        XCTAssertEqual(CollectionsWebsite.url(host: nil).host, "floortest.app")
    }

    func testCreateStaysOffUntilTheAppCanMakeACallout() {
        XCTAssertFalse(CollectionsCreate.enabled)
    }
}
