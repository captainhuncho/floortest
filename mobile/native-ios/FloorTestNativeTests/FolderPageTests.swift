import XCTest
@testable import FloorTestNativeCore

/// The project and callout page try (board #327/#405): the words under the big cover, each row's length and the
/// page's search.
final class FolderPageTests: XCTestCase {
    private func callout(active: Bool = true, closed: Bool = false, tracks: Int = 12, waiting: Int = 3, kept: Int = 4) -> CollectionSummary {
        CollectionSummary(id: 1, name: "Summer Edits", active: active, closed: closed, closesAt: nil,
                          tracks: tracks, waiting: waiting, kept: kept)
    }

    func testEmptySearchShowsEveryTrack() {
        XCTAssertTrue(FolderSearch.matches("", title: "Deep Cuts", artist: "Ana"))
        XCTAssertTrue(FolderSearch.matches("   ", title: "Deep Cuts", artist: "Ana"))
    }

    func testSearchFindsTitleOrArtistIgnoringCaseAndAccents() {
        XCTAssertTrue(FolderSearch.matches("deep", title: "Deep Cuts", artist: "Ana"))
        XCTAssertTrue(FolderSearch.matches("ANA", title: "Deep Cuts", artist: "Ana Lua"))
        XCTAssertTrue(FolderSearch.matches("cafe", title: "Café Night", artist: "Ana"))
        XCTAssertFalse(FolderSearch.matches("house", title: "Deep Cuts", artist: "Ana"))
    }

    func testLengthReadsAsMinutesAndSeconds() {
        XCTAssertEqual(TrackLength.text(252), "4:12")
        XCTAssertEqual(TrackLength.text(59.6), "1:00")
        XCTAssertNil(TrackLength.text(nil))
        XCTAssertNil(TrackLength.text(0))
    }

    func testCalloutLinesSayItsStateInWordsAndItsCounts() {
        XCTAssertEqual(callout().stateWords, "Receiving")
        XCTAssertEqual(callout(active: false).stateWords, "Not receiving")
        XCTAssertEqual(callout(closed: true).stateWords, "Closed")
        XCTAssertEqual(callout().countsLine, "12 tracks · 3 waiting · 4 kept")
        XCTAssertEqual(callout(tracks: 1).countsLine, "1 track · 3 waiting · 4 kept")
    }
}
