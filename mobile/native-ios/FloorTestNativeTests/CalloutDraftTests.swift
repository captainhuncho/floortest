import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The New callout sheet (#366, owner's mock S1-create): name, where tracks go, when it stops, the brief for
/// senders, genres and private sharing, saved as the website's settings form saves them.
final class CalloutDraftTests: XCTestCase {
    private func json(_ s: CalloutSettings) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(s)) as! [String: Any]
    }

    func testEmptyDraftSendsEveryKeyWithNulls() throws {
        let d = CalloutDraft(name: "Villagers callout")
        let body = try json(d.settings(tzOffsetMinutes: 0, calendar: Calendar(identifier: .gregorian)))
        XCTAssertEqual(Set(body.keys), ["name", "closesOn", "tzOffsetMinutes", "stopAt", "wanted", "bpmMin", "bpmMax", "vibe", "genres", "sharePrivately"])
        XCTAssertTrue(body["closesOn"] is NSNull)
        XCTAssertTrue(body["stopAt"] is NSNull)
        XCTAssertTrue(body["bpmMin"] is NSNull)
        XCTAssertEqual(body["wanted"] as? String, "")
        XCTAssertEqual(body["genres"] as? [String], [])
        XCTAssertEqual(body["sharePrivately"] as? Bool, false)
    }

    func testFilledDraftSendsTheWebsiteShapes() throws {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Africa/Accra")!
        var d = CalloutDraft(name: "  Villagers callout ")
        d.closesOn = cal.date(from: DateComponents(year: 2026, month: 12, day: 11, hour: 15))
        d.stopAt = "250"
        d.wanted = "Deep house"
        d.bpmMin = "120"; d.bpmMax = "128"
        d.vibe = "Warm, late-night"
        d.genres = ["House", "Techno"]
        d.sharePrivately = true
        let body = try json(d.settings(tzOffsetMinutes: 0, calendar: cal))
        XCTAssertEqual(body["name"] as? String, "Villagers callout")
        XCTAssertEqual(body["closesOn"] as? String, "2026-12-11")
        XCTAssertEqual(body["stopAt"] as? Int, 250)
        XCTAssertEqual(body["bpmMin"] as? Int, 120)
        XCTAssertEqual(body["bpmMax"] as? Int, 128)
        XCTAssertEqual(body["genres"] as? [String], ["House", "Techno"])
        XCTAssertEqual(body["sharePrivately"] as? Bool, true)
    }

    func testProblemsAreNamedInPlainWords() {
        var d = CalloutDraft(name: "")
        XCTAssertEqual(d.problem, "Name the callout.")
        d.name = "Villagers"
        d.bpmMin = "20"
        XCTAssertEqual(d.problem, "BPM goes from 40 to 250.")
        d.bpmMin = "130"; d.bpmMax = "120"
        XCTAssertEqual(d.problem, "The lowest BPM is above the highest.")
        d.bpmMin = ""; d.bpmMax = ""
        d.stopAt = "0"
        XCTAssertEqual(d.problem, "Stop at takes a number from 1 to 100,000.")
        d.stopAt = ""
        XCTAssertNil(d.problem)
    }

    func testOffsetMatchesTheBrowsers() {
        XCTAssertEqual(CalloutDraft.browserOffset(TimeZone(secondsFromGMT: 3600)!), -60)
        XCTAssertEqual(CalloutDraft.browserOffset(TimeZone(secondsFromGMT: -5 * 3600)!), 300)
        XCTAssertEqual(CalloutDraft.browserOffset(TimeZone(identifier: "Africa/Accra")!), 0)
    }

    func testGenresStopAtTheMax() {
        var d = CalloutDraft(name: "x")
        for g in ["House", "Techno", "Afro"] { d.toggle(genre: g, max: 2) }
        XCTAssertEqual(d.genres, ["House", "Techno"])
        d.toggle(genre: "House", max: 2)
        XCTAssertEqual(d.genres, ["Techno"])
    }

    func testPageCarriesWhatThePersonMayChange() throws {
        let page = try JSONDecoder().decode(CollectionsPage.self, from: Data(#"{"collections":[],"canCreate":true,"canStopAt":false,"canShare":true,"genres":{"suggested":["House","Techno"],"max":5,"maxLength":30}}"#.utf8))
        XCTAssertEqual(page.canStopAt, false)
        XCTAssertEqual(page.canShare, true)
        XCTAssertEqual(page.genres?.suggested, ["House", "Techno"])
        XCTAssertEqual(page.genres?.max, 5)
    }
}
