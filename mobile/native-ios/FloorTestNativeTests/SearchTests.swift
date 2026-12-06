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

    func testDecodesTheContractAndGroupsByKind() throws {
        let json = #"{"query":"hosue","results":[{"kind":"track","id":42,"title":"Artist - Title","detail":"from Sender Name"},{"kind":"contact","id":7,"title":"Sender Name","detail":"sender@example.com"},{"kind":"collection","id":3,"title":"Later","detail":"x"}]}"#
        let found = try JSONDecoder().decode(SearchResults.self, from: Data(json.utf8))
        XCTAssertEqual(found.tracks.map(\.id), [42])
        XCTAssertEqual(found.contacts.map(\.title), ["Sender Name"])
        XCTAssertEqual(found.tracks.first?.detail, "from Sender Name")
        XCTAssertFalse(found.isEmpty)
    }

    func testBlankAnswerIsEmptyNotAnError() throws {
        let found = try JSONDecoder().decode(SearchResults.self, from: Data(#"{"query":"","results":[]}"#.utf8))
        XCTAssertTrue(found.isEmpty)
    }

    func testOnlyAnAnswerForTheCurrentFieldIsShown() {
        let found = SearchResults(query: "hosue", results: [])
        XCTAssertTrue(found.answers("  HoSue "))
        XCTAssertFalse(found.answers("hosu"))
        XCTAssertFalse(found.answers("hosue d"))
    }

    func testFieldStopsAtTheServerLimit() {
        XCTAssertEqual(SearchQuery.capped(String(repeating: "a", count: 140)).count, 100)
        XCTAssertEqual(SearchQuery.capped("dub"), "dub")
    }

    func testServerWordsShownOnFailureElseConnectionWords() {
        XCTAssertEqual(SearchQuery.failureWords(FloorTestError.message("Search is busy. Try again.")), "Search is busy. Try again.")
        XCTAssertEqual(SearchQuery.failureWords(FloorTestError.message(FloorTestError.noWords)),
                       "Search didn't load. Check your connection and try again.")
        XCTAssertEqual(SearchQuery.failureWords(URLError(.timedOut)),
                       "Search didn't load. Check your connection and try again.")
    }

    func testAnnouncementCountsEachSection() {
        let one = SearchResults(query: "t", results: [item("track", 1)])
        XCTAssertEqual(SearchQuery.announcement(one), "1 track, 0 contacts")
        let many = SearchResults(query: "t", results: [item("track", 1), item("track", 2), item("contact", 3)])
        XCTAssertEqual(SearchQuery.announcement(many), "2 tracks, 1 contact")
        XCTAssertEqual(SearchQuery.announcement(SearchResults(query: "t", results: [])), "No results")
    }

    func testNoResultsQuotesTheQuery() {
        XCTAssertEqual(SearchQuery.noResults("dub"), "No tracks or contacts match \u{201C}dub\u{201D}.")
    }

    func testMatchesFindTypedWordsIgnoringCaseAndAccents() {
        let text = "Kojo Tetteh - Night Market"
        XCTAssertEqual(SearchQuery.matches(of: "KOJO", in: text).map { String(text[$0]) }, ["Kojo"])
        XCTAssertEqual(SearchQuery.matches(of: "e", in: "Tetteh").count, 2)
        XCTAssertEqual(SearchQuery.matches(of: "beyonce", in: "Beyoncé").count, 1)
        XCTAssertTrue(SearchQuery.matches(of: "nigth", in: text).isEmpty)
        XCTAssertTrue(SearchQuery.matches(of: "  ", in: text).isEmpty)
    }

    func testScopeNarrowsToOneSection() {
        let found = SearchResults(query: "k", results: [item("track", 1), item("contact", 2)])
        XCTAssertEqual(SearchScope.all.tracks(found).count, 1)
        XCTAssertEqual(SearchScope.all.contacts(found).count, 1)
        XCTAssertTrue(SearchScope.tracks.contacts(found).isEmpty)
        XCTAssertTrue(SearchScope.contacts.tracks(found).isEmpty)
    }

    private func item(_ kind: String, _ id: Int) -> SearchResults.Item {
        SearchResults.Item(kind: kind, id: id, title: "T\(id)", detail: "from S")
    }
}
