import XCTest
@testable import FloorTestNativeCore

final class FloorHomeTests: XCTestCase {
    func testDayPartBandsMatchTheWebsite() {
        XCTAssertEqual(FloorHome.dayPart(hour: 0), "Late night")
        XCTAssertEqual(FloorHome.dayPart(hour: 4), "Late night")
        XCTAssertEqual(FloorHome.dayPart(hour: 5), "Morning")
        XCTAssertEqual(FloorHome.dayPart(hour: 11), "Morning")
        XCTAssertEqual(FloorHome.dayPart(hour: 12), "Afternoon")
        XCTAssertEqual(FloorHome.dayPart(hour: 17), "Afternoon")
        XCTAssertEqual(FloorHome.dayPart(hour: 18), "Evening")
        XCTAssertEqual(FloorHome.dayPart(hour: 23), "Evening")
    }

    func testGreetingWelcomesANewAccountAndNamesThePerson() {
        let fresh = FloorStats(fresh: true)
        let busy = FloorStats(waiting: 3)
        XCTAssertEqual(FloorHome.greeting(stats: fresh, firstName: "Ama", hour: 9), "Welcome, Ama")
        XCTAssertEqual(FloorHome.greeting(stats: busy, firstName: "Ama", hour: 9), "Morning, Ama")
        XCTAssertEqual(FloorHome.greeting(stats: fresh, firstName: "  ", hour: 9), "Welcome")
        XCTAssertEqual(FloorHome.greeting(stats: busy, firstName: nil, hour: 20), "Evening")
    }

    func testSummaryForEachState() {
        XCTAssertEqual(FloorHome.summary(FloorStats(fresh: true)), "Your link is ready. Share it and tracks land here.")
        XCTAssertEqual(FloorHome.summary(FloorStats(waiting: 1)), "1 track waiting for you.")
        XCTAssertEqual(FloorHome.summary(FloorStats(waiting: 4)), "4 tracks waiting for you.")
        XCTAssertEqual(FloorHome.summary(FloorStats()), "You're all caught up.")
    }

    func testStaleLineOnlyWhenSomethingIsOverSevenDays() {
        XCTAssertNil(FloorHome.staleLine(FloorStats(waiting: 3, stale: 0)))
        XCTAssertEqual(FloorHome.staleLine(FloorStats(waiting: 3, stale: 2)), "2 over 7 days")
    }

    func testWaitingTileReadsAsOneSentence() {
        XCTAssertEqual(FloorHome.waitingLabel(FloorStats(waiting: 3, stale: 0)), "3 waiting")
        XCTAssertEqual(FloorHome.waitingLabel(FloorStats(waiting: 3, stale: 1)), "3 waiting, 1 over 7 days")
        XCTAssertEqual(FloorHome.waitingLabel(FloorStats()), "Nothing waiting")
    }

    func testCrateLine() {
        XCTAssertNil(FloorHome.crateLine(0))
        XCTAssertEqual(FloorHome.crateLine(1), "1 in your crate")
        XCTAssertEqual(FloorHome.crateLine(12), "12 in your crate")
    }

    func testFloorStatsDecodeAndToleratesMissingFields() throws {
        let full = #"{"waiting":5,"stale":2,"keptWeek":1,"receivedWeek":7,"fresh":false,"activeCollection":null}"#
        let stats = try JSONDecoder().decode(FloorStats.self, from: Data(full.utf8))
        XCTAssertEqual(stats, FloorStats(waiting: 5, stale: 2, keptWeek: 1, receivedWeek: 7, fresh: false))
        let thin = try JSONDecoder().decode(FloorStats.self, from: Data(#"{"waiting":1}"#.utf8))
        XCTAssertEqual(thin, FloorStats(waiting: 1))
    }

    func testMeReadsTheHandleWhenPresent() throws {
        let me = try JSONDecoder().decode(Me.self, from: Data(#"{"firstName":"Ama","handle":"ama-dj","sendMusic":true}"#.utf8))
        XCTAssertEqual(me.handle, "ama-dj")
        let old = try JSONDecoder().decode(Me.self, from: Data(#"{"firstName":"Ama"}"#.utf8))
        XCTAssertNil(old.handle)
    }

    func testHowItWorksHasTheFiveTourStepsAndTheFinish() {
        XCTAssertEqual(HowItWorks.steps.count, 5)
        XCTAssertEqual(HowItWorks.steps.first?.title, "Your link is your inbox")
        XCTAssertEqual(HowItWorks.finish.title, "Share your link")
        for step in HowItWorks.steps {
            XCTAssertFalse(step.lines.joined().contains("!"), "brand voice: no exclamation marks")
            XCTAssertFalse(step.lines.joined().contains("keyboard"), "no keyboard tips on a phone")
        }
    }

    /// Sam's check, 29 Nov: a timeout showed the system's own words. The failure screen says what happened and what to do.
    func testLoadFailureWordsFollowTheBrandVoice() {
        XCTAssertEqual(FloorHome.loadFailedTitle, "Couldn't load your Floor")
        XCTAssertEqual(FloorHome.loadFailed, "Check your connection and try again.")
        XCTAssertEqual(FloorHome.stillLoading, "Still loading…")
        for words in [FloorHome.loadFailedTitle, FloorHome.loadFailed, FloorHome.stillLoading] {
            XCTAssertFalse(words.contains("!"))
        }
    }
}
