import Foundation
import XCTest
@testable import FloorTestNativeCore

final class PlayerRulesTests: XCTestCase {
    private func list(_ origin: PlayerOrigin = .prepare, at index: Int, of count: Int = 3) -> PlayerSource {
        PlayerSource(origin: origin, trackIDs: Array(1...count), index: index)
    }

    func testListsStepAndQueueOrSingleSkip() {
        for origin in [PlayerOrigin.prepare, .collection, .project] {
            XCTAssertEqual(PlayerRules.controls(for: origin), .previousNext)
            XCTAssertTrue(PlayerRules.autoAdvances(origin))
        }
        for origin in [PlayerOrigin.queue, .single] {
            XCTAssertEqual(PlayerRules.controls(for: origin), .skip10)
            XCTAssertFalse(PlayerRules.autoAdvances(origin))
        }
    }

    func testNeighboursAtEachEnd() {
        XCTAssertFalse(PlayerRules.hasPrevious(list(at: 0)))
        XCTAssertTrue(PlayerRules.hasNext(list(at: 0)))
        XCTAssertTrue(PlayerRules.hasPrevious(list(at: 2)))
        XCTAssertFalse(PlayerRules.hasNext(list(at: 2)))
        let queue = PlayerSource(origin: .queue, trackIDs: [7, 8], index: 0)
        XCTAssertFalse(PlayerRules.hasNext(queue))
        XCTAssertFalse(PlayerRules.hasPrevious(PlayerSource(origin: .queue, trackIDs: [7, 8], index: 1)))
    }

    func testPreviousRestartsAfterThreeSecondsAndOnTheFirstTrack() {
        XCTAssertEqual(PlayerRules.previous(list(at: 1), elapsed: 3.5), .restart)
        XCTAssertEqual(PlayerRules.previous(list(at: 1), elapsed: 3), .track(index: 0))
        XCTAssertEqual(PlayerRules.previous(list(at: 1), elapsed: 0.2), .track(index: 0))
        XCTAssertEqual(PlayerRules.previous(list(at: 0), elapsed: 0.2), .restart)
        XCTAssertEqual(PlayerRules.previous(PlayerSource(origin: .single, trackIDs: [5], index: 0), elapsed: 1), .restart)
    }

    func testTrackEndCarriesOnInListsOnly() {
        XCTAssertEqual(PlayerRules.afterEnd(list(at: 0)), .next(index: 1))
        XCTAssertEqual(PlayerRules.afterEnd(list(.collection, at: 1)), .next(index: 2))
        XCTAssertEqual(PlayerRules.afterEnd(list(at: 2)), .stay)
        XCTAssertEqual(PlayerRules.afterEnd(PlayerSource(origin: .queue, trackIDs: [1, 2], index: 0)), .stay)
        XCTAssertEqual(PlayerRules.afterEnd(PlayerSource(origin: .single, trackIDs: [1], index: 0)), .stay)
    }

    func testSkipStaysInsideTheTrack() {
        XCTAssertEqual(PlayerRules.skip(from: 5, by: -10, duration: 200), 0)
        XCTAssertEqual(PlayerRules.skip(from: 195, by: 10, duration: 200), 200)
        XCTAssertEqual(PlayerRules.skip(from: 50, by: 10, duration: 200), 60)
        XCTAssertEqual(PlayerRules.skip(from: 50, by: 10, duration: nil), 60)
    }

    func testCommandsMirrorTheControls() {
        XCTAssertEqual(PlayerRules.commands(source: nil, status: .idle), .none)
        XCTAssertEqual(PlayerRules.commands(source: list(at: 0), status: .idle), .none)

        let middle = PlayerRules.commands(source: list(at: 1), status: .playing)
        XCTAssertEqual(middle, PlayerCommands(playPause: true, next: true, previous: true, skip: false, seek: true))

        let first = PlayerRules.commands(source: list(at: 0), status: .paused)
        XCTAssertFalse(first.previous)
        XCTAssertTrue(first.next)

        let queue = PlayerRules.commands(source: PlayerSource(origin: .queue, trackIDs: [4], index: 0), status: .playing)
        XCTAssertEqual(queue, PlayerCommands(playPause: true, next: false, previous: false, skip: true, seek: true))

        let loading = PlayerRules.commands(source: PlayerSource(origin: .single, trackIDs: [4], index: 0), status: .loading)
        XCTAssertFalse(loading.seek)
        XCTAssertFalse(loading.skip)
        XCTAssertTrue(loading.playPause)

        XCTAssertEqual(PlayerRules.commands(source: list(at: 1), status: .failed(.unavailable)), .none)
        let network = PlayerRules.commands(source: list(at: 1), status: .failed(.network))
        XCTAssertTrue(network.playPause)
        XCTAssertFalse(network.seek)
    }

    func testFailureKind() {
        XCTAssertEqual(PlayerRules.failure(for: URLError(.timedOut)), .network)
        XCTAssertEqual(PlayerRules.failure(for: FloorTestError.message("Not found")), .unavailable)
    }

    func testMiniShowsOnlyWithATrackAndHidesForKeyboardAndExpanded() {
        typealias C = MiniPlayerRules.Context
        XCTAssertFalse(MiniPlayerRules.isShown(C()))
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7)))
        XCTAssertFalse(MiniPlayerRules.isShown(C(trackID: 7, keyboardUp: true)))
        XCTAssertFalse(MiniPlayerRules.isShown(C(trackID: 7, expandedOpen: true)))
        // Owner, 8 Dec: shown on the Queue top card too, so progress lives in the mini player and the card keeps one size.
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: true, queueTopID: 7)))
        // Another track (from Prepare), or the same track on another tab, still shows.
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: true, queueTopID: 8)))
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: false, queueTopID: 7)))
    }

    func testMiniShowsForAProjectTrackToo() {
        typealias C = MiniPlayerRules.Context
        // A project (library) track plays in its own slot; the mini player still shows for it.
        XCTAssertTrue(MiniPlayerRules.isShown(C(libraryTrackID: 7)))
        XCTAssertFalse(MiniPlayerRules.isShown(C(libraryTrackID: 7, keyboardUp: true)))
        // Library and received ids are different tracks, so a Queue card with the same number doesn't hide it.
        XCTAssertTrue(MiniPlayerRules.isShown(C(libraryTrackID: 7, onQueueTab: true, queueTopID: 7)))
    }

    func testMiniButtonPerState() {
        XCTAssertEqual(MiniPlayerRules.button(for: .playing)?.label, "Pause")
        XCTAssertEqual(MiniPlayerRules.button(for: .paused)?.label, "Play")
        XCTAssertEqual(MiniPlayerRules.button(for: .ended)?.label, "Replay")
        XCTAssertEqual(MiniPlayerRules.button(for: .failed(.network))?.label, "Try again")
        XCTAssertNil(MiniPlayerRules.button(for: .failed(.unavailable)))
    }

    func testExpandedArtSizeMatchesTheSpecTable() {
        // Usable height = screen minus safe areas (spec 6.2 table).
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 375, height: 647, decisions: false), 279)
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 375, height: 647, decisions: true), 215)
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 393, height: 759, decisions: false), 345)
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 430, height: 839, decisions: true), 382)
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 320, height: 548, decisions: true), 120)
        // iPad or landscape: a centred column no wider than 440.
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 1024, height: 1300, decisions: false), 392)
        XCTAssertEqual(ExpandedPlayerRules.artSide(width: 430, height: 839, decisions: false, accessibilityType: true), 200)
    }

    func testExpandedDismissThresholdsAndDecisionOrigin() {
        XCTAssertFalse(ExpandedPlayerRules.shouldDismiss(translation: 100, predictedEnd: 200))
        XCTAssertTrue(ExpandedPlayerRules.shouldDismiss(translation: 121, predictedEnd: 130))
        XCTAssertTrue(ExpandedPlayerRules.shouldDismiss(translation: 40, predictedEnd: 320))
        XCTAssertTrue(ExpandedPlayerRules.showsDecisions(.queue))
        for origin in [PlayerOrigin.prepare, .collection, .project, .single] {
            XCTAssertFalse(ExpandedPlayerRules.showsDecisions(origin))
        }
        XCTAssertFalse(ExpandedPlayerRules.showsDecisions(nil))
    }

    func testPlayingFromAProjectOrCalloutShowsItsCover() {
        let bare = ProjectTrack(id: 4, title: "Dub", artist: "Ama", genre: nil, duration: 200, createdAt: 0).floorTrack
        XCTAssertEqual(bare.showingCover("/api/v1/projects/2/art").art, "/api/v1/projects/2/art")
        // No cover set: the track keeps its own art (nil here, so the player shows the Crest).
        XCTAssertNil(bare.showingCover(nil).art)
        var withArt = bare
        withArt.art = "/api/v1/tracks/4/art"
        XCTAssertEqual(withArt.showingCover("/api/v1/collections/9/art").art, "/api/v1/collections/9/art")
        XCTAssertEqual(withArt.showingCover(nil).art, "/api/v1/tracks/4/art")
        XCTAssertEqual(withArt.showingCover("/x").id, 4)
    }
}
