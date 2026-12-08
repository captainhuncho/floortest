import XCTest
@testable import FloorTestNativeCore

/// The Queue card rules: artwork links only on our own host, the held decision behind the bar's Undo, the scrubber's
/// math and times, sizes, and the words shown and spoken.
final class QueueCardTests: XCTestCase {
    private let api = APIClient(baseURL: URL(string: "https://floortest.app")!)

    private func track(_ id: Int, art: String? = nil) -> FloorTrack {
        FloorTrack(
            id: id, title: "Track \(id)", artist: "Artist", genre: "House", bpm: 124, duration: 220,
            setsOk: true, createdAt: 0, sender: "Sender", collection: nil, audio: "", art: art
        )
    }

    // MARK: Artwork link

    func testArtPathBecomesThumbOnOwnHost() {
        let url = api.artURL("/api/v1/tracks/12/art?v=abc123def456")
        XCTAssertEqual(url?.absoluteString, "https://floortest.app/api/v1/tracks/12/art?v=abc123def456&size=thumb")
    }

    func testArtPathWithoutQueryGetsThumb() {
        XCTAssertEqual(api.artURL("/api/v1/tracks/3/art")?.absoluteString, "https://floortest.app/api/v1/tracks/3/art?size=thumb")
    }

    func testArtSizeIsAlwaysThumb() {
        XCTAssertEqual(api.artURL("/api/v1/tracks/5/art?size=full")?.absoluteString, "https://floortest.app/api/v1/tracks/5/art?size=thumb")
    }

    func testArtRefusesOtherHostsAndOddPaths() {
        for bad in [
            nil, "", "api/v1/tracks/1/art", "//evil.example/x", "https://evil.example/x", "http://floortest.app/x",
            "/\\evil.example", "\\\\evil.example", "/a%5Cb", "/a b", "javascript:alert(1)", "data:image/png;base64,AA",
            " /api/v1/tracks/1/art", "/api/v1/tracks/1/art\n",
            "/x", "/api/v2/tracks/1/art", "/apiv1/x", "/api/v1/../dashboard", "/api/v1/%2e%2e/dashboard",
        ] {
            XCTAssertNil(api.artURL(bad), "should refuse \(String(describing: bad))")
        }
    }

    func testArtNeedsHttpsServer() {
        let local = APIClient(baseURL: URL(string: "http://localhost:3000")!)
        XCTAssertNil(local.artURL("/api/v1/tracks/1/art"))
    }

    func testArtKeepsServerPort() {
        let staging = APIClient(baseURL: URL(string: "https://floortest.test:8443")!)
        XCTAssertEqual(staging.artURL("/api/v1/tracks/9/art")?.absoluteString, "https://floortest.test:8443/api/v1/tracks/9/art?size=thumb")
    }

    func testQueueDecodesWithAndWithoutArt() throws {
        let row = #"{"id":1,"title":"T","artist":"A","genre":"G","bpm":null,"duration":null,"setsOk":false,"created_at":0,"sender":"S","collection":null,"audio":"/a"%@}"#
        let without = try JSONDecoder().decode(FloorTrack.self, from: Data(row.replacingOccurrences(of: "%@", with: "").utf8))
        XCTAssertNil(without.art)
        let withNull = try JSONDecoder().decode(FloorTrack.self, from: Data(row.replacingOccurrences(of: "%@", with: #","art":null"#).utf8))
        XCTAssertNil(withNull.art)
        let with = try JSONDecoder().decode(FloorTrack.self, from: Data(row.replacingOccurrences(of: "%@", with: #","art":"/api/v1/tracks/1/art?v=1""#).utf8))
        XCTAssertEqual(with.art, "/api/v1/tracks/1/art?v=1")
    }

    // MARK: Undo in the bar

    func testUndoStaysAvailableUntilTheNextDecision() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        XCTAssertNil(deck.decide("kept"))
        XCTAssertEqual(deck.pending?.track.id, 1) // still held: Undo shows
        let sent = deck.decide("passed")
        XCTAssertEqual(sent?.track.id, 1) // the next decision sends the first
        XCTAssertEqual(deck.pending?.track.id, 2)
        deck.undo()
        XCTAssertEqual(deck.current?.id, 2)
        XCTAssertNil(deck.pending) // nothing left to undo
    }

    func testUndoAfterTheLastTrack() {
        var deck = QueueDeck([track(1)])
        _ = deck.decide("kept")
        XCTAssertNil(deck.current)
        XCTAssertNotNil(deck.pending) // the bar stays for Undo with no card
        deck.undo()
        XCTAssertEqual(deck.current?.id, 1)
    }

    // MARK: Scrubber

    func testScrubberFraction() {
        XCTAssertEqual(QueueScrubber.fraction(elapsed: 55, duration: 220), 0.25)
        XCTAssertEqual(QueueScrubber.fraction(elapsed: 300, duration: 220), 1)
        XCTAssertEqual(QueueScrubber.fraction(elapsed: 10, duration: nil), 0)
        XCTAssertEqual(QueueScrubber.fraction(elapsed: 10, duration: 0), 0)
        XCTAssertEqual(QueueScrubber.fraction(elapsed: .nan, duration: 100), 0)
    }

    func testScrubberTouchStaysInsideTheTrack() {
        XCTAssertEqual(QueueScrubber.seconds(atX: 100, width: 200, duration: 220), 110)
        XCTAssertEqual(QueueScrubber.seconds(atX: -20, width: 200, duration: 220), 0)
        XCTAssertEqual(QueueScrubber.seconds(atX: 260, width: 200, duration: 220), 220)
        XCTAssertEqual(QueueScrubber.seconds(atX: 50, width: 0, duration: 220), 0)
    }

    func testScrubberVoiceOverSteps() {
        XCTAssertEqual(QueueScrubber.stepped(72, forward: true, duration: 220), 82)
        XCTAssertEqual(QueueScrubber.stepped(5, forward: false, duration: 220), 0)
        XCTAssertEqual(QueueScrubber.stepped(215, forward: true, duration: 220), 220)
    }

    func testScrubberTimes() {
        XCTAssertEqual(QueueScrubber.clock(72), "1:12")
        XCTAssertEqual(QueueScrubber.clock(5), "0:05")
        XCTAssertEqual(QueueScrubber.clock(3723), "1:02:03")
        XCTAssertEqual(QueueScrubber.clock(-3), "0:00")
        XCTAssertEqual(QueueScrubber.spoken(elapsed: 72, duration: 220), "1:12 of 3:40")
        XCTAssertEqual(QueueScrubber.spoken(elapsed: 72, duration: nil), "1:12")
    }

    // MARK: Sizes

    func testArtSideOnSmallAndLargeScreens() {
        // iPhone SE: 343 pt card, 554 pt container: 0.58 × 554 = 321.
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 343, containerHeight: 554, accessibilitySize: false), 321.32, accuracy: 0.01)
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 528, containerHeight: 1200, accessibilitySize: false), 440)
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 343, containerHeight: 554, accessibilitySize: true), 240)
    }

    func testButtonsMoveIntoTheScrollOnlyWhenTheBarIsTooTall() {
        XCTAssertFalse(QueueLayout.buttonsInScroll(barHeight: 260, screenHeight: 667, accessibilitySize: false))
        XCTAssertFalse(QueueLayout.buttonsInScroll(barHeight: 200, screenHeight: 667, accessibilitySize: true))
        XCTAssertTrue(QueueLayout.buttonsInScroll(barHeight: 230, screenHeight: 667, accessibilitySize: true))
    }

    // MARK: Words

    func testToastAndAnnouncement() {
        let held = QueueDeck.Pending(track: track(1), decision: "kept")
        XCTAssertEqual(QueueCopy.toast(held), "Kept: Track 1")
        XCTAssertEqual(QueueCopy.toast(.init(track: track(1), decision: "passed")), "Not for me: Track 1")
        XCTAssertEqual(QueueCopy.announcement(after: held, next: track(2)), "Kept: Track 1. Next: Track 2")
        XCTAssertEqual(QueueCopy.announcement(after: held, next: nil), "Kept: Track 1. All caught up")
    }

    func testCardLabelForVoiceOver() {
        XCTAssertEqual(QueueCopy.cardLabel(track(1)), "Track 1 by Artist, House, 124 BPM, sent by Sender")
        let bare = FloorTrack(id: 2, title: "T", artist: "A", genre: "", bpm: nil, duration: nil, setsOk: false,
                              createdAt: 0, sender: "", collection: nil, audio: "")
        XCTAssertEqual(QueueCopy.cardLabel(bare), "T by A")
    }

    func testWaitingCount() {
        XCTAssertNil(QueueCopy.waiting(1))
        XCTAssertEqual(QueueCopy.waiting(4), "4 waiting")
    }

    func testOfflineSaveFailure() {
        XCTAssertEqual(QueueCopy.saveFailed(URLError(.notConnectedToInternet)), QueueCopy.offlineSaveFailed)
        XCTAssertTrue(QueueCopy.saveFailed(FloorTestError.message("Not found")).hasPrefix("That decision didn't save, so the track is back on top."))
    }

    func testNoExclamationMarksInQueueWords() {
        let held = QueueDeck.Pending(track: track(1), decision: "kept")
        for words in [QueueCopy.offlineSaveFailed, QueueCopy.toast(held), QueueCopy.announcement(after: held, next: nil)] {
            XCTAssertFalse(words.contains("!"))
        }
    }

    /// Sam's check, 30 Nov: a drag on the scrubber kept a track. A drag that starts on a control is never the card's.
    func testDragStartingOnAControlNeverSwipesTheCard() {
        let scrubber = CGRect(x: 32, y: 600, width: 311, height: 44)
        let play = CGRect(x: 155, y: 200, width: 64, height: 64)
        let controls = [scrubber, play]
        XCTAssertFalse(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 100, y: 622), controls: controls), "on the scrubber")
        XCTAssertFalse(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 33, y: 601), controls: controls), "the 44pt edge counts")
        XCTAssertFalse(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 180, y: 230), controls: controls), "on the play button")
        XCTAssertTrue(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 60, y: 300), controls: controls), "artwork still swipes")
        XCTAssertTrue(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 100, y: 580), controls: controls), "just above the bar swipes")
        XCTAssertTrue(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 100, y: 622), controls: []), "no controls before play")
        XCTAssertTrue(QueueSwipe.cardOwnsDrag(start: CGPoint(x: 100, y: 622), controls: [.zero, .null]))
    }

    func testOriginalForCoversAndTrackArt() {
        XCTAssertEqual(api.artURL("/api/v1/projects/7/art?v=abc", size: .original)?.absoluteString,
                       "https://floortest.app/api/v1/projects/7/art?v=abc&size=original")
        XCTAssertEqual(api.artURL("/api/v1/collections/12/art", size: .original)?.absoluteString,
                       "https://floortest.app/api/v1/collections/12/art?size=original")
        XCTAssertEqual(api.artURL("/api/v1/tracks/5/art", size: .original)?.absoluteString,
                       "https://floortest.app/api/v1/tracks/5/art?size=original")
    }

    func testLargeForTilesHeadersAndQueueCards() {
        XCTAssertEqual(api.artURL("/api/v1/projects/7/art?v=abc", size: .large)?.absoluteString,
                       "https://floortest.app/api/v1/projects/7/art?v=abc&size=large")
        XCTAssertEqual(api.artURL("/api/v1/tracks/5/art", size: .large)?.query, "size=large")
        XCTAssertEqual(api.artURL("/api/v1/folders/3/art", size: .large)?.query, "size=thumb")
    }

    func testOriginalFallsBackToThumbWhereItIsNotServed() {
        for odd in ["/api/v1/projects/7/art/extra", "/api/v1/projects/x7/art", "/api/v1/projects//art", "/api/v1/folders/3/art",
                    "/api/v1/tracks/5/art/extra"] {
            XCTAssertEqual(api.artURL(odd, size: .original)?.query, "size=thumb", odd)
        }
        XCTAssertEqual(api.artURL("/api/v1/projects/7/art")?.query, "size=thumb", "small spots keep the thumb")
    }
}
