import XCTest
@testable import FloorTestNativeCore

/// The Your link switch and callout line (owner, 4 Dec; board #308).
final class LinkSwitchTests: XCTestCase {
    private let day = 86_400_000.0
    /// Monday 30 November, 09:00 UTC.
    private let now = 1_796_029_200_000.0
    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func callout(_ name: String, closesIn days: Double?, active: Bool = true, closed: Bool = false) -> CollectionSummary {
        CollectionSummary(id: name.count, name: name, active: active, closed: closed,
                          closesAt: days.map { now + $0 * day }, tracks: 1, waiting: 0, kept: 0)
    }

    private func line(_ collections: [CollectionSummary]?) -> String? {
        LinkSwitch.calloutLine(collections, now: now, calendar: utc)
    }

    func testTheCalloutClosingSoonestNamesItsDay() {
        XCTAssertEqual(line([callout("Amapiano Friday", closesIn: 6), callout("Harmattan Callout", closesIn: 4)]),
                       "Harmattan Callout open until Friday")
        XCTAssertEqual(line([callout("Harmattan Callout", closesIn: 1)]), "Harmattan Callout open until tomorrow")
        XCTAssertEqual(line([callout("Harmattan Callout", closesIn: 0.25)]), "Harmattan Callout closes today")
    }

    func testOverAWeekAwayGivesTheDate() {
        XCTAssertEqual(line([callout("Harmattan Callout", closesIn: 10)]), "Harmattan Callout open until 10 December")
    }

    func testNoLineWithoutAnOpenCalloutThatCloses() {
        XCTAssertNil(line(nil))
        XCTAssertNil(line([]))
        XCTAssertNil(line([callout("No date", closesIn: nil)]))
        XCTAssertNil(line([callout("Paused", closesIn: 3, active: false)]))
        XCTAssertNil(line([callout("Closed", closesIn: 3, closed: true)]))
        XCTAssertNil(line([callout("Past", closesIn: -1)]))
    }

    func testClosedLine() {
        XCTAssertNil(LinkSwitch.closedLine(LinkReceiving(paused: false), now: now, calendar: utc))
        XCTAssertEqual(LinkSwitch.closedLine(LinkReceiving(paused: true), now: now, calendar: utc),
                       "Closed. Senders see you're not taking music right now.")
        XCTAssertEqual(LinkSwitch.closedLine(LinkReceiving(paused: true, pauseUntil: now + 12 * day), now: now, calendar: utc),
                       "Closed until 12 December.")
        XCTAssertEqual(LinkSwitch.closedLine(LinkReceiving(paused: true, pauseUntil: now - day), now: now, calendar: utc),
                       "Closed. Senders see you're not taking music right now.", "a past end date reads as no end date")
    }

    func testReceivingDecodesTheServerAnswerAndIgnoresTheRest() throws {
        let json = #"{"rerouteClosed":false,"paused":true,"pauseUntil":null,"pauseMessage":"","blocked":[{"id":1,"name":"S","blockedAt":2}]}"#
        let r = try JSONDecoder().decode(LinkReceiving.self, from: Data(json.utf8))
        XCTAssertEqual(r, LinkReceiving(paused: true, pauseUntil: nil))
    }

    func testAFailureShowsTheServersWordsWhenItSentSome() {
        XCTAssertEqual(LinkSwitch.failure(FloorTestError.message("Too many tries. Try again shortly.")),
                       "Too many tries. Try again shortly.")
        XCTAssertEqual(LinkSwitch.failure(FloorTestError.message(FloorTestError.noWords)), LinkSwitch.failed)
        XCTAssertEqual(LinkSwitch.failure(FloorTestError.message("")), LinkSwitch.failed)
        XCTAssertEqual(LinkSwitch.failure(URLError(.notConnectedToInternet)), LinkSwitch.failed)
    }

    func testOpeningSaysWaitingSendersWereEmailed() {
        XCTAssertEqual(LinkSwitch.openedNote, "Link open. Anyone waiting will get an email.")
    }

    func testTheStatusLineIsAlwaysThereSoTheButtonsDontJump() {
        let now = 1_765_000_000_000.0
        var utc = Calendar(identifier: .gregorian); utc.timeZone = TimeZone(identifier: "UTC")!
        let open = LinkReceiving(paused: false), closed = LinkReceiving(paused: true)
        XCTAssertEqual(LinkSwitch.statusLine(open, justOpened: true, now: now, calendar: utc), LinkSwitch.openedNote)
        XCTAssertEqual(LinkSwitch.statusLine(open, justOpened: false, now: now, calendar: utc), LinkSwitch.openLine)
        XCTAssertEqual(LinkSwitch.statusLine(closed, justOpened: false, now: now, calendar: utc),
                       LinkSwitch.closedLine(closed, now: now, calendar: utc))
        // A "no" from the server puts the link back closed; the closed line wins over the opened note.
        XCTAssertEqual(LinkSwitch.statusLine(closed, justOpened: true, now: now, calendar: utc),
                       LinkSwitch.closedLine(closed, now: now, calendar: utc))
    }

    func testTheSwitchNamesTheStateItIsIn() {
        XCTAssertEqual(LinkSwitch.label(open: true), "Open for tracks")
        XCTAssertEqual(LinkSwitch.label(open: false), "Closed for tracks")
    }

    func testDontAskAgainShowsFromTheSecondAsk() {
        XCTAssertFalse(LinkSwitch.offersDontAsk(timesAsked: 0))
        XCTAssertTrue(LinkSwitch.offersDontAsk(timesAsked: 1))
        XCTAssertTrue(LinkSwitch.offersDontAsk(timesAsked: 5))
    }

    func testWordsHaveNoExclamationMarks() {
        for words in [LinkSwitch.openLabel, LinkSwitch.closedLabel, LinkSwitch.confirmTitle, LinkSwitch.confirmMessage,
                      LinkSwitch.confirmButton, LinkSwitch.dontAskButton,
                      LinkSwitch.openLine, LinkSwitch.openedNote, LinkSwitch.failed] {
            XCTAssertFalse(words.contains("!"), words)
        }
    }
}
