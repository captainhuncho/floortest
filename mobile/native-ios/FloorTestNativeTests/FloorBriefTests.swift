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
        XCTAssertEqual(r.map(\.title), ["2 new tracks to hear", "1 waiting over a week",
                                        "Harmattan Callout closes Thursday", "11 kept, ready for your set"])
        XCTAssertEqual(r.map(\.detail), ["Kwame Ofori sent 2. Mostly Afro House.", "Oldest: Lagos Drift, Tunde Bello, 9 days",
                                         "3 still to hear, 4 kept so far", "3 kept this week"])
    }

    func testStaleTracksCountOnlyInTheirOwnRow() {
        let queue = [track(1, sender: "Ama", genre: "Techno"), track(2, sender: "Kofi", genre: "House", age: 8),
                     track(3, sender: "Kofi", genre: "House", age: 10)]
        let r = rows(FloorStats(waiting: 3, stale: 2), queue: queue)
        XCTAssertEqual(r.map(\.title), ["1 new track to hear", "2 waiting over a week"])
        XCTAssertEqual(r.first?.detail, "From Ama.", "detail reads only the new tracks")
        let allStale = rows(FloorStats(waiting: 2, stale: 2), queue: [track(2, age: 8), track(3, age: 10)])
        XCTAssertEqual(allStale.map(\.title), ["2 waiting over a week"], "no new row showing 0")
        XCTAssertEqual(FloorBrief.headline(allStale), "One thing this week.")
    }

    func testRowsLeaveOutWhatIsNotThere() {
        XCTAssertEqual(rows(FloorStats()), [])
        XCTAssertEqual(rows(FloorStats(waiting: 2)).map(\.title), ["2 new tracks to hear"])
        XCTAssertEqual(rows(FloorStats(waiting: 2)).map(\.detail), [nil], "no queue read: no detail line")
        XCTAssertEqual(rows(FloorStats(), crate: 1).map(\.title), ["1 kept, ready for your set"])
        XCTAssertEqual(rows(FloorStats(), crate: 1).map(\.detail), [nil])
    }

    func testNewRowDetail() {
        XCTAssertEqual(rows(FloorStats(waiting: 1), queue: [track(1, sender: "Tunde Bello")]).first?.title, "1 new track to hear")
        XCTAssertEqual(rows(FloorStats(waiting: 1), queue: [track(1, sender: "Tunde Bello")]).first?.detail, "From Tunde Bello.")
        let mixed = [track(1, sender: "A", genre: "House"), track(2, sender: "B", genre: "Techno"), track(3, sender: "C", genre: "Amapiano")]
        XCTAssertNil(rows(FloorStats(waiting: 3), queue: mixed).first?.detail, "no repeat sender, no main genre")
        let genre = [track(1, sender: "A", genre: "Techno"), track(2, sender: "B", genre: "Techno"), track(3, sender: "C", genre: "House")]
        XCTAssertEqual(rows(FloorStats(waiting: 3), queue: genre).first?.detail, "Mostly Techno.")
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
        XCTAssertEqual(rows(FloorStats(), collections: [callout("X", closesIn: 2, waiting: 0, kept: 2)]).first?.detail,
                       "2 kept so far")
    }

    func testSummaryCountsThingsAndMinutesOnlyWhenEveryLengthIsKnown() {
        let queue = [track(1, duration: 600), track(2, duration: 900)]
        let r = rows(FloorStats(waiting: 2), queue: queue, crate: 4)
        XCTAssertEqual(FloorBrief.headline(r), "Two things this week.")
        XCTAssertEqual(FloorBrief.minutes(queue: queue, waiting: 2), 25)
        XCTAssertEqual(FloorBrief.minutesLine(25), "About 25 minutes of listening.")
        XCTAssertEqual(FloorBrief.minutesLine(1), "About 1 minute of listening.")
        XCTAssertNil(FloorBrief.minutes(queue: [track(1), track(2, duration: nil)], waiting: 2))
        XCTAssertNil(FloorBrief.minutes(queue: queue, waiting: 3), "queue and count disagree")
        XCTAssertNil(FloorBrief.minutes(queue: nil, waiting: 2))
        XCTAssertNil(FloorBrief.minutes(queue: [], waiting: 0))
        XCTAssertEqual(FloorBrief.headline(Array(r.prefix(1))), "One thing this week.")
        XCTAssertEqual(FloorBrief.headline([]), "Nothing waiting. You're caught up.")
    }

    func testDateLine() {
        XCTAssertEqual(FloorBrief.dateLine(now: now, calendar: utc), "MONDAY 30 NOVEMBER")
    }

    func testRowLabelReadsAsOneSentence() {
        let r = FloorBrief.Row(kind: .stale, title: "2 waiting over a week", detail: "Oldest: X, Y, 9 days")
        XCTAssertEqual(r.label, "2 waiting over a week. Oldest: X, Y, 9 days")
        XCTAssertEqual(FloorBrief.Row(kind: .crate, title: "1 kept, ready for your set", detail: nil).label,
                       "1 kept, ready for your set")
    }
}
