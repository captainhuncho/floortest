import XCTest
@testable import FloorTestNativeCore

final class FloorBriefTests: XCTestCase {
    private let day = 86_400_000.0
    /// Monday 30 November 2026, 09:00 in UTC.
    private let now = 1_796_029_200_000.0
    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        c.locale = Locale(identifier: "en_GB")
        return c
    }

    private func track(_ id: Int, sender: String = "Ama", genre: String = "House", title: String = "T",
                       duration: Double? = 240, age: Double = 1) -> FloorTrack {
        FloorTrack(id: id, title: title, artist: "A", genre: genre, bpm: nil, duration: duration, setsOk: false,
                   createdAt: now - age * day, sender: sender, collection: nil, audio: "/a")
    }

    private func callout(_ name: String, closesIn days: Double?, waiting: Int = 3, kept: Int = 4,
                         active: Bool = true, closed: Bool = false) -> CollectionSummary {
        CollectionSummary(id: 9, name: name, active: active, closed: closed,
                          closesAt: days.map { now + $0 * day }, tracks: 9, waiting: waiting, kept: kept)
    }

    private func rows(_ stats: FloorStats, queue: [FloorTrack]? = nil, collections: [CollectionSummary]? = nil,
                      crate: Int = 0) -> [FloorBrief.Row] {
        FloorBrief.rows(stats: stats, queue: queue, collections: collections, crate: crate, now: now, calendar: utc)
    }

    func testRowsKeepTheOwnersOrderNewThenStaleThenCalloutThenCrate() {
        let queue = [track(1, sender: "Kwame Ofori", genre: "Afro House"), track(2, sender: "Kwame Ofori", genre: "Afro House"),
                     track(3, sender: "Tunde Bello", title: "Lagos Drift", age: 9)]
        let r = rows(FloorStats(waiting: 3, stale: 1, keptWeek: 3), queue: queue,
                     collections: [callout("Harmattan Callout", closesIn: 3)], crate: 11)
        XCTAssertEqual(r.map(\.title), ["2 waiting to review", "1 waiting over a week",
                                        "Harmattan Callout closes Thursday", "11 kept, ready for your set"])
    }

    func testStaleTracksCountOnlyInTheirOwnRow() {
        let queue = [track(1, sender: "Ama", genre: "Techno"), track(2, sender: "Kofi", genre: "House", age: 8),
                     track(3, sender: "Kofi", genre: "House", age: 10)]
        let r = rows(FloorStats(waiting: 3, stale: 2), queue: queue)
        XCTAssertEqual(r.map(\.title), ["1 waiting to review", "2 waiting over a week"])
        let allStale = rows(FloorStats(waiting: 2, stale: 2), queue: [track(2, age: 8), track(3, age: 10)])
        XCTAssertEqual(allStale.map(\.title), ["2 waiting over a week"], "no new row showing 0")
        XCTAssertEqual(FloorBrief.headline(allStale), "1 thing this week.")
    }

    func testRowsLeaveOutWhatIsNotThere() {
        XCTAssertEqual(rows(FloorStats()), [])
        XCTAssertEqual(rows(FloorStats(waiting: 2)).map(\.title), ["2 waiting to review"])
        XCTAssertEqual(rows(FloorStats(), crate: 1).map(\.title), ["1 kept, ready for your set"])
    }

    func testNewRowSaysOneTrack() {
        XCTAssertEqual(rows(FloorStats(waiting: 1), queue: [track(1, sender: "Tunde Bello")]).first?.title, "1 waiting to review")
    }

    func testCalloutRowOnlyForAnOpenCalloutClosingThisWeek() {
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 0.5)]).first?.title, "X closes today")
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 1)]).first?.title, "X closes tomorrow")
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 8)]), [])
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: -1)]), [])
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: nil)]), [])
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 2, closed: true)]), [])
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 2, active: false)]), [])
        let both = [callout("Later", closesIn: 5), callout("Sooner", closesIn: 2)]
        XCTAssertEqual(rows(FloorStats(), collections: both).first?.title, "Sooner closes Wednesday")
    }

    func testSummaryCountsThingsAndMinutesOnlyWhenEveryLengthIsKnown() {
        let queue = [track(1, duration: 600), track(2, duration: 900)]
        let r = rows(FloorStats(waiting: 2), queue: queue, crate: 4)
        XCTAssertEqual(FloorBrief.headline(r), "2 things this week.")
        XCTAssertEqual(FloorBrief.minutes(queue: queue, waiting: 2), 25)
        XCTAssertEqual(FloorBrief.minutesLine(25), "25 min to listen")
        XCTAssertEqual(FloorBrief.countLine(r), "2 things this week")
        XCTAssertEqual(FloorBrief.minutesLine(1), "1 min to listen")
        XCTAssertNil(FloorBrief.minutes(queue: [track(1), track(2, duration: nil)], waiting: 2))
        XCTAssertNil(FloorBrief.minutes(queue: queue, waiting: 3), "queue and count disagree")
        XCTAssertNil(FloorBrief.minutes(queue: nil, waiting: 2))
        XCTAssertNil(FloorBrief.minutes(queue: [], waiting: 0))
        XCTAssertEqual(FloorBrief.headline(Array(r.prefix(1))), "1 thing this week.")
        XCTAssertEqual(FloorBrief.headline([]), "Nothing waiting. You're caught up.")
    }

    func testDateLine() {
        XCTAssertEqual(FloorBrief.dateLine(now: now, calendar: utc), "MONDAY 30 NOVEMBER")
    }

    func testACalloutsCoversDecodeAndOlderServersSendNone() throws {
        let with = #"{"id":1,"name":"X","active":true,"closed":false,"closesAt":null,"tracks":1,"waiting":1,"kept":0,"covers":["/api/v1/collections/1/art?v=a"]}"#
        let without = #"{"id":2,"name":"Y","active":true,"closed":false,"closesAt":null,"tracks":1,"waiting":1,"kept":0}"#
        XCTAssertEqual(try JSONDecoder().decode(CollectionSummary.self, from: Data(with.utf8)).covers?.first, "/api/v1/collections/1/art?v=a")
        XCTAssertNil(try JSONDecoder().decode(CollectionSummary.self, from: Data(without.utf8)).covers)
    }

    func testCountRowsSplitTheirNumberFromTheWords() {
        let r = rows(FloorStats(waiting: 3, stale: 1), crate: 2)
        XCTAssertEqual(r.map(\.count), [2, 1, 2])
        XCTAssertEqual(r.map(\.words), ["waiting to review", "waiting over a week", "kept, ready for your set"])
        XCTAssertNil(rows(FloorStats(), collections: [callout("X", closesIn: 1)]).first?.count, "the callout row has no chip")
    }
}
