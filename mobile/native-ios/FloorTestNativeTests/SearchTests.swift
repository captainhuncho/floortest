import XCTest
@testable import FloorTestNativeCore

final class SearchQueryTests: XCTestCase {
    func testShortOrBlankQueriesAskNothing() {
        XCTAssertNil(SearchQuery.cleaned(""))
        XCTAssertNil(SearchQuery.cleaned("   "))
        XCTAssertNil(SearchQuery.cleaned(" a "))
        XCTAssertEqual(SearchQuery.cleaned("  ab \n"), "ab")
    }

    func testQueryReachesServerAsTyped() {
        XCTAssertEqual(SearchQuery.percentEncodedQuery("a+b & c"), "q=a%2Bb%20%26%20c")
        XCTAssertEqual(SearchQuery.percentEncodedQuery("Beyoncé"), "q=Beyonc%C3%A9")
        XCTAssertEqual(SearchQuery.percentEncodedQuery("x=1#y"), "q=x%3D1%23y")
    }

    func testEncodedQueryIsAValidURLQuery() {
        var parts = URLComponents(string: "https://example.test/api/v1/search")!
        parts.percentEncodedQuery = SearchQuery.percentEncodedQuery("dub / tech?ño")
        XCTAssertEqual(parts.queryItems?.first { $0.name == "q" }?.value, "dub / tech?ño")
    }

    func testAnnouncementCountsEachSection() {
        let one = SearchResults(tracks: [track(1)], contacts: [])
        XCTAssertEqual(SearchQuery.announcement(one), "1 track, 0 contacts")
        let many = SearchResults(tracks: [track(1), track(2)], contacts: [SearchResults.Contact(email: "a@b.c", name: nil)])
        XCTAssertEqual(SearchQuery.announcement(many), "2 tracks, 1 contact")
        XCTAssertEqual(SearchQuery.announcement(SearchResults(tracks: [], contacts: [])), "No results")
    }

    func testNoResultsQuotesTheQuery() {
        XCTAssertEqual(SearchQuery.noResults("dub"), "No tracks or contacts match \u{201C}dub\u{201D}.")
    }

    func testTrackSecondLineFallsBackToSender() {
        XCTAssertEqual(track(1, artist: "Kode9").secondLine, "Kode9")
        XCTAssertEqual(track(1, artist: "  ").secondLine, "sender@example.test")
    }

    func testContactShowsNameThenEmail() {
        let named = SearchResults.Contact(email: "a@b.c", name: "Ama")
        XCTAssertEqual(named.firstLine, "Ama")
        XCTAssertEqual(named.secondLine, "a@b.c")
        let bare = SearchResults.Contact(email: "a@b.c", name: " ")
        XCTAssertEqual(bare.firstLine, "a@b.c")
        XCTAssertNil(bare.secondLine)
    }

    private func track(_ id: Int, artist: String = "Artist") -> SearchResults.Track {
        SearchResults.Track(id: id, title: "T\(id)", artist: artist, sender: "sender@example.test")
    }
}
