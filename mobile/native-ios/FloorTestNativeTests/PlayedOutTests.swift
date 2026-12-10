import XCTest
@testable import FloorTestNativeCore

/// Played out list (board #473, spec v2): the answer's shape, the counts and the words.
final class PlayedOutTests: XCTestCase {
    private let json = """
    {"from":1764000000000,"to":1765209600000,"senders":2,"promptOpen":true,
     "heldBack":["Quiet One"],
     "tracks":[
      {"id":1,"title":"Dusk","artist":"Ama K","bpm":124,"sender":{"key":1,"name":"Ama K"}},
      {"id":2,"title":"Dawn","artist":"Ama K","bpm":null,"sender":{"key":1,"name":"Ama K"}},
      {"id":3,"title":"Noon","artist":"Kofi","bpm":118.6,"sender":{"key":2,"name":null}},
      {"id":4,"title":"Copy","artist":"Me","bpm":120,"sender":null}
     ]}
    """

    private func list() throws -> PlayedOutList { try JSONDecoder().decode(PlayedOutList.self, from: Data(json.utf8)) }

    func testDecodesTheList() throws {
        let l = try list()
        XCTAssertEqual(l.tracks.count, 4)
        XCTAssertEqual(l.heldBack, ["Quiet One"])
        XCTAssertTrue(l.promptOpen)
        XCTAssertNil(l.tracks[3].sender)
    }

    func testButtonCountsSendersNotTracks() throws {
        let t = try list().tracks
        XCTAssertEqual(PlayedOut.senders([t[0], t[1]]), 1)
        XCTAssertEqual(PlayedOut.button(senders: 1), "Tell 1 sender: Played out")
        XCTAssertEqual(PlayedOut.senders(t), 2, "a Projects copy has nobody to tell")
        XCTAssertEqual(PlayedOut.button(senders: 2), "Tell 2 senders: Played out")
    }

    func testRowLineAndSettingsRow() throws {
        let t = try list().tracks
        XCTAssertEqual(PlayedOut.line(t[0]), "Ama K · 124 BPM")
        XCTAssertEqual(PlayedOut.line(t[1]), "Ama K")
        XCTAssertEqual(PlayedOut.line(t[2]), "Kofi · 119 BPM")
        XCTAssertEqual(PlayedOut.rowSub(0), "No kept tracks to mark")
        XCTAssertEqual(PlayedOut.rowSub(1), "1 kept track still to mark")
        XCTAssertEqual(PlayedOut.rowSub(3), "3 kept tracks still to mark")
    }

    func testConfirmNamesTheSenderOrSaysTheSender() throws {
        let t = try list().tracks
        XCTAssertEqual(PlayedOut.confirmMessage([t[0]]), "We'll email Ama K that you played their track. This can't be undone.")
        XCTAssertEqual(PlayedOut.confirmMessage([t[2]]), "We'll email the sender that you played their track. This can't be undone.")
        XCTAssertEqual(PlayedOut.confirmMessage([t[0], t[2]]),
                       "We'll email the senders of these 2 tracks that you played them. This can't be undone.")
    }

    func testHeldBackDoneAndPartialWords() {
        XCTAssertNil(PlayedOut.heldBack([]))
        XCTAssertEqual(PlayedOut.heldBack(["A"]), "Not listed: A. Its sender asked for evaluation only, so ask before playing it out.")
        XCTAssertEqual(PlayedOut.heldBack(["A", "B"]),
                       "Not listed: A, B. Their senders asked for evaluation only, so ask before playing them out.")
        XCTAssertEqual(PlayedOut.done(senders: 1), "1 sender will see Played out")
        XCTAssertEqual(PlayedOut.done(senders: 3), "3 senders will see Played out")
        XCTAssertEqual(PlayedOut.partial(marked: 2, failed: 1), "2 marked. 1 couldn't be marked. Try those again.")
    }

    func testPlaceIsCutAt140() {
        XCTAssertEqual(PlayedOut.place(String(repeating: "a", count: 200)).count, 140)
        XCTAssertEqual(PlayedOut.place("Sample Club"), "Sample Club")
    }

    func testWindowLine() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        cal.locale = Locale(identifier: "en_GB")
        let line = PlayedOut.window(from: 1_764_000_000_000, to: 1_765_209_600_000, calendar: cal)
        XCTAssertTrue(line.hasPrefix("Kept in the last 14 days · "))
        XCTAssertTrue(line.contains(" to "))
    }
}
