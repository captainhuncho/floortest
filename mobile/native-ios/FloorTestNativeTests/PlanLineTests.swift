import XCTest
@testable import FloorTestNativeCore

/// The plan line in Your link (owner, 5 Dec; board #309).
final class PlanLineTests: XCTestCase {
    private func line(_ name: String?, _ used: Int?, _ limit: Int?) -> PlanLine.Line? {
        PlanLine.line(Me(firstName: nil, joinedAt: nil, planName: name, used: used, limit: limit))
    }

    func testNamesThePlanAndTheCount() {
        XCTAssertEqual(line("Free", 2, 20), PlanLine.Line(words: "Free plan · 2 of 20 tracks", nearLimit: false))
        XCTAssertEqual(line("Pro plan", 0, 1)?.words, "Pro plan · 0 of 1 track", "a name already ending in plan isn't doubled")
    }

    func testTurnsAmberFromEightyPercent() {
        XCTAssertEqual(line("Free", 15, 20)?.nearLimit, false)
        XCTAssertEqual(line("Free", 16, 20)?.nearLimit, true)
        XCTAssertEqual(line("Free", 20, 20)?.nearLimit, true)
        XCTAssertEqual(line("Free", 23, 20)?.nearLimit, true, "over the limit after a plan change")
    }

    func testHiddenWithoutWhatItNeeds() {
        XCTAssertNil(PlanLine.line(nil))
        XCTAssertNil(line(nil, 2, 20))
        XCTAssertNil(line(" ", 2, 20))
        XCTAssertNil(line("Free", nil, 20))
        XCTAssertNil(line("Free", 2, nil))
        XCTAssertNil(line("Free", 2, 0))
    }

    func testMeReadsThePlanFields() throws {
        let json = #"{"firstName":"Kofi","sendMusic":false,"plan":"free","planName":"Free","used":2,"limit":20,"full":false}"#
        let me = try JSONDecoder().decode(Me.self, from: Data(json.utf8))
        XCTAssertEqual(me.planName, "Free")
        XCTAssertEqual(me.used, 2)
        XCTAssertEqual(me.limit, 20)
    }
}
