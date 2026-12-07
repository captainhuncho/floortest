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

    func testMiniShowsOnlyWithATrackAndHidesForKeyboardExpandedAndQueueTopCard() {
        typealias C = MiniPlayerRules.Context
        XCTAssertFalse(MiniPlayerRules.isShown(C()))
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7)))
        XCTAssertFalse(MiniPlayerRules.isShown(C(trackID: 7, keyboardUp: true)))
        XCTAssertFalse(MiniPlayerRules.isShown(C(trackID: 7, expandedOpen: true)))
        // 6A: the Queue's top card already controls this track.
        XCTAssertFalse(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: true, queueTopID: 7)))
        // Another track (from Prepare), or the same track on another tab, still shows.
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: true, queueTopID: 8)))
        XCTAssertTrue(MiniPlayerRules.isShown(C(trackID: 7, onQueueTab: false, queueTopID: 7)))
    }

    func testMiniButtonPerState() {
        XCTAssertEqual(MiniPlayerRules.button(for: .playing)?.label, "Pause")
        XCTAssertEqual(MiniPlayerRules.button(for: .paused)?.label, "Play")
        XCTAssertEqual(MiniPlayerRules.button(for: .ended)?.label, "Replay")
        XCTAssertEqual(MiniPlayerRules.button(for: .failed(.network))?.label, "Try again")
        XCTAssertNil(MiniPlayerRules.button(for: .failed(.unavailable)))
    }
}
