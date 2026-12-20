import AppKit
import SwiftUI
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

    // MARK: Later

    func testLaterMovesTheTrackToTheEndAndSendsNothing() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        XCTAssertNil(deck.putOff())
        XCTAssertEqual(deck.tracks.map(\.id), [2, 3, 1])
        XCTAssertTrue(deck.laterIDs.contains(1))
        XCTAssertEqual(deck.pending?.decision, QueueDeck.later)
        let released = deck.decide("kept") // the next choice releases Later, which is never sent
        XCTAssertEqual(released?.track.id, 1)
        XCTAssertEqual(released?.needsSending, false)
        XCTAssertEqual(deck.tracks.map(\.id), [3, 1])
    }

    func testUndoLaterPutsTheTrackBackOnTop() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        _ = deck.putOff()
        deck.undo()
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2, 3])
        XCTAssertTrue(deck.laterIDs.isEmpty)
        XCTAssertNil(deck.pending)
    }

    func testTappedRowBecomesTheCardAndTheOldCardGoesSecond() {
        var deck = QueueDeck([track(1), track(2), track(3), track(4)])
        deck.playFirst(3)
        XCTAssertEqual(deck.tracks.map(\.id), [3, 1, 2, 4])
        XCTAssertNil(deck.pending) // nothing decided, nothing to send
    }

    func testEndedCardGoesToTheBottomUndecidedAndTheNextBecomesTheCard() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        XCTAssertTrue(deck.moveEndedToBottom(1))
        XCTAssertEqual(deck.tracks.map(\.id), [2, 3, 1])
        XCTAssertNil(deck.pending) // no Keep, no Not for me, nothing to send or undo
        XCTAssertFalse(deck.laterIDs.contains(1)) // not marked Later either
    }

    func testEndedTrackStaysWhenItIsTheOnlyOneOrNotTheCard() {
        var single = QueueDeck([track(1)])
        XCTAssertFalse(single.moveEndedToBottom(1))
        XCTAssertEqual(single.tracks.map(\.id), [1])
        var deck = QueueDeck([track(1), track(2)])
        XCTAssertFalse(deck.moveEndedToBottom(2)) // an old track ending never moves the card
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2])
    }

    func testTappedLaterTrackLosesItsMark() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        _ = deck.putOff()
        _ = deck.commit()
        deck.playFirst(1)
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2, 3])
        XCTAssertTrue(deck.laterIDs.isEmpty)
    }

    func testTappingTheCardOrAnUnknownTrackChangesNothing() {
        var deck = QueueDeck([track(1), track(2)])
        deck.playFirst(1)
        deck.playFirst(99)
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2])
    }

    func testLaterTracksStayAtTheEndAfterARefresh() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        _ = deck.putOff()
        _ = deck.commit()
        deck.replace(with: [track(1), track(2), track(3), track(4)])
        XCTAssertEqual(deck.tracks.map(\.id), [2, 3, 4, 1])
        deck.replace(with: [track(2), track(3)]) // decided elsewhere: the mark goes too
        XCTAssertTrue(deck.laterIDs.isEmpty)
    }

    func testSwipeUpMeansLaterOnlyWhenLongAndMostlyUp() {
        let required = QueueSwipe.laterDistance(artSide: 440) // about half the card: 285 pt
        XCTAssertEqual(required, 285)
        XCTAssertTrue(QueueSwipe.later(dx: 10, dy: -290, required: required))
        XCTAssertFalse(QueueSwipe.later(dx: 0, dy: -150, required: required)) // a scroll-sized drag: not Later
        XCTAssertFalse(QueueSwipe.later(dx: 300, dy: -290, required: required)) // more sideways than up
        XCTAssertFalse(QueueSwipe.later(dx: 0, dy: 300, required: required)) // down
        XCTAssertEqual(QueueSwipe.laterDistance(artSide: 0), QueueSwipe.commitDistance) // never shorter than a decision
    }

    func testCoverFallsBackToTheCalloutCover() {
        let callouts = [
            CollectionSummary(id: 1, name: "Afterlife", active: true, closed: false, closesAt: nil, tracks: 3, waiting: 1, kept: 0, covers: ["/api/v1/collections/1/art"]),
            CollectionSummary(id: 2, name: "Twin", active: true, closed: false, closesAt: nil, tracks: 1, waiting: 1, kept: 0, covers: ["/a"]),
            CollectionSummary(id: 3, name: "Twin", active: true, closed: false, closesAt: nil, tracks: 1, waiting: 1, kept: 0, covers: ["/b"]),
        ]
        func t(art: String?, callout: String?) -> FloorTrack {
            FloorTrack(id: 1, title: "T", artist: "A", genre: "", bpm: nil, duration: nil, setsOk: false,
                       createdAt: 0, sender: "", collection: callout, audio: "", art: art)
        }
        XCTAssertEqual(QueueCover.path(for: t(art: "/own", callout: "Afterlife"), callouts: callouts), "/own") // own art first
        XCTAssertEqual(QueueCover.path(for: t(art: nil, callout: "Afterlife"), callouts: callouts), "/api/v1/collections/1/art")
        XCTAssertNil(QueueCover.path(for: t(art: nil, callout: "Twin"), callouts: callouts)) // two share the name: no guess
        XCTAssertNil(QueueCover.path(for: t(art: nil, callout: nil), callouts: callouts))
    }

    func testCalloutCoversAreFetchedAheadOncePerCallout() {
        let callouts = [
            CollectionSummary(id: 1, name: "Afterlife", active: true, closed: false, closesAt: nil, tracks: 3, waiting: 3, kept: 0, covers: ["/c1"]),
            CollectionSummary(id: 2, name: "Dawn", active: true, closed: false, closesAt: nil, tracks: 1, waiting: 1, kept: 0, covers: ["/c2"]),
        ]
        func t(_ id: Int, art: String?, callout: String?) -> FloorTrack {
            FloorTrack(id: id, title: "T", artist: "A", genre: "", bpm: nil, duration: nil, setsOk: false,
                       createdAt: 0, sender: "", collection: callout, audio: "", art: art)
        }
        let tracks = [
            t(1, art: nil, callout: "Afterlife"), t(2, art: "/own2", callout: "Afterlife"), t(3, art: nil, callout: "Afterlife"),
            t(4, art: "/own4", callout: "Dawn"), t(5, art: nil, callout: "Afterlife"), t(6, art: nil, callout: "Dawn"),
        ]
        // Next three first (the shared callout cover once), then callout covers further down, never a track's own art there.
        XCTAssertEqual(QueueCover.prefetchPaths(tracks, callouts: callouts, ahead: 3, calloutLimit: 6), ["/c1", "/own2", "/c2"])
        XCTAssertEqual(QueueCover.prefetchPaths(tracks, callouts: callouts, ahead: 3, calloutLimit: 0), ["/c1", "/own2"])
        XCTAssertEqual(QueueCover.prefetchPaths([], callouts: callouts, ahead: 3, calloutLimit: 6), [])
    }

    func testFloatingButtonTouches() {
        XCTAssertEqual(QueueRailGesture.outcome(dx: 3, dy: -4), .tap)
        XCTAssertEqual(QueueRailGesture.outcome(dx: 40, dy: 2), .tuck) // a swipe right never Keeps
        XCTAssertEqual(QueueRailGesture.outcome(dx: -35, dy: 5), .bringBack)
        XCTAssertEqual(QueueRailGesture.outcome(dx: 20, dy: 0), .none)
        XCTAssertEqual(QueueRailGesture.outcome(dx: 5, dy: 60), .none)
    }

    func testLongTitleRestsThenSlidesAndComesRound() {
        // 200 pt to slide at 40 pt/s after a 2 s rest: one pass is 7 s.
        XCTAssertEqual(MarqueeMotion.offset(elapsed: 1, width: 200, speed: 40, pause: 2), 0)
        XCTAssertEqual(MarqueeMotion.offset(elapsed: 3, width: 200, speed: 40, pause: 2), 40)
        XCTAssertEqual(MarqueeMotion.offset(elapsed: 7.5, width: 200, speed: 40, pause: 2), 0) // round again, resting
        XCTAssertEqual(MarqueeMotion.offset(elapsed: 5, width: 0, speed: 40, pause: 2), 0)
        XCTAssertEqual(MarqueeMotion.offset(elapsed: .nan, width: 200, speed: 40, pause: 2), 0)
    }

    func testLaterWords() {
        let held = QueueDeck.Pending(track: track(1), decision: QueueDeck.later)
        XCTAssertEqual(QueueCopy.toast(held), "Later: Track 1")
        XCTAssertFalse(QueueCopy.toast(held).contains("!"))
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
        // iPhone SE: 343 pt card, 603 pt container (height plus bottom bars): 0.38 × 603 = 229.
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 343, containerHeight: 603, accessibilitySize: false), 229.14, accuracy: 0.01)
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 528, containerHeight: 1200, accessibilitySize: false), 440)
        XCTAssertEqual(QueueLayout.artSide(cardWidth: 343, containerHeight: 900, accessibilitySize: true), 240)
    }

    /// The card on an iPhone 13 and an SE, with covers of different shapes.
    @MainActor
    func testACoverOfAnyShapeKeepsTheCardsWidth() {
        for (width, height) in [(358.0, 286.0), (343.0, 229.0)] {
            for shape in [NSSize(width: 1000, height: 1000), NSSize(width: 750, height: 1000), NSSize(width: 1500, height: 1000), NSSize(width: 1600, height: 900)] {
                let picture = NSImage(size: shape, flipped: false) { _ in true }
                let space = NSHostingController(rootView: CoverSpace(height: height) { Image(nsImage: picture).resizable().scaledToFill() })
                XCTAssertEqual(space.sizeThatFits(in: CGSize(width: width, height: 700)), CGSize(width: width, height: height), "\(shape)")
            }
        }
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

    func testSummaryLine() {
        XCTAssertNil(QueueCopy.summary([]))
        XCTAssertEqual(QueueCopy.summary([track(1), track(2), track(3)]), "3 waiting · 11 min") // 3 × 220 s
        let noLength = FloorTrack(id: 9, title: "T", artist: "A", genre: "", bpm: nil, duration: nil, setsOk: false,
                                  createdAt: 0, sender: "", collection: nil, audio: "")
        XCTAssertEqual(QueueCopy.summary([noLength]), "1 waiting")
    }

    func testUpNextRowWords() {
        XCTAssertEqual(QueueCopy.rowSubtitle(track(1)), "Artist · House")
        XCTAssertEqual(QueueCopy.rowBPM(track(1)), "124 BPM")
        XCTAssertEqual(QueueCopy.rowLength(track(1)), "3:40")
        let bare = FloorTrack(id: 2, title: "T", artist: "A", genre: "", bpm: nil, duration: nil, setsOk: false,
                              createdAt: 0, sender: "", collection: nil, audio: "")
        XCTAssertEqual(QueueCopy.rowSubtitle(bare), "A")
        XCTAssertEqual(QueueCopy.rowBPM(bare), "—")
        XCTAssertNil(QueueCopy.rowLength(bare))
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
