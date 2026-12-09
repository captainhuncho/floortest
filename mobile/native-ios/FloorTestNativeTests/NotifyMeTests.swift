import XCTest
@testable import FloorTestNativeCore

final class NotifyMeTests: XCTestCase {
    private var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        c.locale = Locale(identifier: "en_US")
        c.firstWeekday = 2
        return c
    }

    /// Wednesday 9 Dec 2026, 14:00 UTC.
    private let now = Date(timeIntervalSince1970: 1_796_824_800)

    private func notice(_ id: String, daysAgo: Double, alert: Bool = false) -> AppNotice {
        AppNotice(id: id, title: id, detail: "", href: "/dashboard/review", at: (now.timeIntervalSince1970 - daysAgo * 86_400) * 1000,
                  unread: false, tone: alert ? "alert" : "info")
    }

    func testNoticesGroupByDayWeekMonthMonthNameAndYear() {
        let items = [notice("today", daysAgo: 0.1), notice("monday", daysAgo: 2), notice("dec1", daysAgo: 8),
                     notice("nov", daysAgo: 20), notice("oct", daysAgo: 60), notice("lastYear", daysAgo: 400)]
        let sections = NoticeSections.group(items, now: now, calendar: calendar)
        XCTAssertEqual(sections.map(\.title), ["Today", "This week", "This month", "November", "October", "2025"])
        XCTAssertEqual(sections.map { $0.items.map(\.id) }, [["today"], ["monday"], ["dec1"], ["nov"], ["oct"], ["lastYear"]])
    }

    func testLiveAlertsSitOnTopWhateverTheirTime() {
        let items = [notice("today", daysAgo: 0.1), notice("old alert", daysAgo: 30, alert: true)]
        let sections = NoticeSections.group(items, now: now, calendar: calendar)
        XCTAssertEqual(sections.map(\.title), [NoticeSections.liveTitle, "Today"])
    }

    func testNewestFirstOrderStaysInsideAGroup() {
        let items = [notice("a", daysAgo: 0.01), notice("b", daysAgo: 0.2), notice("c", daysAgo: 0.3)]
        XCTAssertEqual(NoticeSections.group(items, now: now, calendar: calendar).first?.items.map(\.id), ["a", "b", "c"])
    }

    func testThePageCursorDecodesAndIsOptional() throws {
        let withNext = try JSONDecoder().decode(NoticesPage.self, from: Data(#"{"unread":0,"next":"1796.e.41","items":[]}"#.utf8))
        XCTAssertEqual(withNext.next, "1796.e.41")
        let last = try JSONDecoder().decode(NoticesPage.self, from: Data(#"{"unread":0,"next":null,"items":[]}"#.utf8))
        XCTAssertNil(last.next)
    }

    private let settingsJSON = #"""
    {"mode":"digest","digestHour":9,"quietStart":null,"quietEnd":null,"tz":"Africa/Accra","alerts":true,"product":false,
     "marketing":false,"email":"m@example.com","kinds":{"submissions":"email","plays":"in_app","security":"email","brand_new":"in_app"},
     "kindChoices":{"submissions":["in_app","email","off"],"plays":["in_app","email","off"],"security":["email"],"brand_new":["in_app","off"]}}
    """#

    func testSettingsDecodeAsTheServerSendsThem() throws {
        let s = try JSONDecoder().decode(NotifySettings.self, from: Data(settingsJSON.utf8))
        XCTAssertEqual(s.mode, "digest")
        XCTAssertFalse(s.quietOn)
        XCTAssertEqual(s.kindChoices["security"], ["email"])
    }

    func testOnlyOfferedKnownKindsShowInTheFixedOrder() throws {
        let s = try JSONDecoder().decode(NotifySettings.self, from: Data(settingsJSON.utf8))
        let groups = NotifyCatalog.groups(for: s.kindChoices)
        XCTAssertEqual(groups.map(\.title), ["Tracks", "FloorTest"])
        XCTAssertEqual(groups.flatMap(\.kinds).map(\.key), ["submissions", "plays", "security"])
        XCTAssertEqual(s.email, "m@example.com")
    }

    func testChoiceLabelsUseTheSpecWords() {
        XCTAssertEqual(NotifyCatalog.label("in_app"), "In app")
        XCTAssertEqual(NotifyCatalog.label("email"), "Email")
        XCTAssertEqual(NotifyCatalog.label("off"), "Off")
        XCTAssertEqual(NotifyCatalog.hourLabel(7), "07:00")
        XCTAssertEqual(NotifyCatalog.modes.map(\.value), ["instant", "digest", "off"])
    }

    func testSendAtShowsForTheDigestOrPlaysAndDownloadsByEmail() throws {
        var s = try JSONDecoder().decode(NotifySettings.self, from: Data(settingsJSON.utf8))
        XCTAssertTrue(NotifyCatalog.showsSendAt(s))
        s.mode = "instant"
        XCTAssertFalse(NotifyCatalog.showsSendAt(s))
        s.kinds["plays"] = "email"
        XCTAssertTrue(NotifyCatalog.showsSendAt(s))
    }

    func testAChangeSendsOnlyItsOwnFields() throws {
        let data = try JSONEncoder().encode(NotifyChange(kinds: ["plays": "off"]))
        let sent = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        XCTAssertEqual(sent?.keys.sorted(), ["kinds"])
        let off = try JSONSerialization.jsonObject(with: JSONEncoder().encode(NotifyChange(quiet: false))) as? [String: Any]
        XCTAssertEqual(off?["quiet"] as? Bool, false)
    }

    func testAChangeShowsLocallyBeforeTheServerAnswers() throws {
        let s = try JSONDecoder().decode(NotifySettings.self, from: Data(settingsJSON.utf8))
        let quiet = NotifyChange(quiet: true, quietStart: 22, quietEnd: 7).applied(to: s)
        XCTAssertTrue(quiet.quietOn)
        XCTAssertFalse(NotifyChange(quiet: false).applied(to: quiet).quietOn)
        let plays = NotifyChange(kinds: ["plays": "off"]).applied(to: s)
        XCTAssertEqual(plays.kinds["plays"], "off")
        XCTAssertEqual(plays.kinds["submissions"], "email")
    }
}
