import XCTest
@testable import FloorTestNativeCore

/// The menu (four tabs as the website's phone menu, Settings holding the rest) and Queue direction D's rules:
/// when a swipe decides, and Undo holding the decision before anything is sent.
final class TabBarTests: XCTestCase {
    private func track(_ id: Int) -> FloorTrack {
        FloorTrack(
            id: id, title: "Track \(id)", artist: "Artist", genre: "House", bpm: 124, duration: 300,
            setsOk: true, createdAt: 0, sender: "Sender", collection: nil, audio: ""
        )
    }

    // A finger sliding along the menu picks the tab under it (owner, 10 Dec).
    private let menu: [(title: String, midX: Double)] = [("Floor", 69), ("Collections", 145), ("Queue", 220), ("Prepare", 295)]

    func testSlidePicksTheTabUnderTheFinger() {
        XCTAssertEqual(AppTab.nearest(to: 150, buttons: menu), .collections)
        XCTAssertEqual(AppTab.nearest(to: 10, buttons: menu), .floor)
        XCTAssertEqual(AppTab.nearest(to: 430, buttons: menu), .prepare)
    }

    func testSlideSkipsNamesThatAreNotTabs() {
        XCTAssertEqual(AppTab.nearest(to: 100, buttons: [("Search", 100), ("Queue", 220)]), .queue)
        XCTAssertNil(AppTab.nearest(to: 100, buttons: [("Search", 100)]))
        XCTAssertNil(AppTab.nearest(to: 100, buttons: []))
    }

    func testFarSwipeRightKeepsAndLeftPasses() {
        XCTAssertEqual(QueueSwipe.decision(translation: 120, predictedEnd: 130), "kept")
        XCTAssertEqual(QueueSwipe.decision(translation: -120, predictedEnd: -130), "passed")
    }

    func testShortDragSpringsBack() {
        XCTAssertNil(QueueSwipe.decision(translation: 60, predictedEnd: 80))
        XCTAssertNil(QueueSwipe.decision(translation: 0, predictedEnd: 0))
    }

    func testFlickDecidesFromShortTravel() {
        XCTAssertEqual(QueueSwipe.decision(translation: 40, predictedEnd: 300), "kept")
        XCTAssertEqual(QueueSwipe.decision(translation: -40, predictedEnd: -300), "passed")
    }

    func testWobbleOrReversedFlickDoesNotDecide() {
        XCTAssertNil(QueueSwipe.decision(translation: 10, predictedEnd: 400))
        XCTAssertNil(QueueSwipe.decision(translation: 50, predictedEnd: -300))
    }

    func testDecisionWaitsForUndoAndUndoPutsTheTrackBack() {
        var deck = QueueDeck([track(1), track(2)])
        XCTAssertNil(deck.decide("kept"))
        XCTAssertEqual(deck.current?.id, 2)
        XCTAssertEqual(deck.pending, .init(track: track(1), decision: "kept"))
        deck.undo()
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2])
        XCTAssertNil(deck.pending)
    }

    func testNextDecisionMakesTheEarlierOneFinal() {
        var deck = QueueDeck([track(1), track(2), track(3)])
        _ = deck.decide("kept")
        let final = deck.decide("passed")
        XCTAssertEqual(final, .init(track: track(1), decision: "kept"))
        XCTAssertEqual(deck.pending?.track.id, 2)
        XCTAssertEqual(deck.commit(), .init(track: track(2), decision: "passed"))
        XCTAssertNil(deck.commit())
    }

    func testFailedSendBringsTheTrackBackOnce() {
        var deck = QueueDeck([track(1), track(2)])
        _ = deck.decide("kept")
        let due = deck.commit()!
        deck.restore(due)
        deck.restore(due)
        XCTAssertEqual(deck.tracks.map(\.id), [1, 2])
    }

    func testRefreshLeavesOutTheHeldTrack() {
        var deck = QueueDeck([track(1), track(2)])
        _ = deck.decide("passed")
        deck.replace(with: [track(1), track(2), track(3)])
        XCTAssertEqual(deck.tracks.map(\.id), [2, 3])
    }

    func testDecideOnEmptyQueueDoesNothing() {
        var deck = QueueDeck()
        XCTAssertNil(deck.decide("kept"))
        XCTAssertNil(deck.pending)
    }

    func testTabsMatchTheWebsiteMenuInOrder() {
        XCTAssertEqual(AppTab.allCases.map(\.title), ["Floor", "Collections", "Queue", "Prepare", "Send"])
    }

    func testSendTabShowsOnlyWhileTheSendSwitchIsOn() {
        XCTAssertEqual(AppTab.shown(sendOn: false).map(\.title), ["Floor", "Collections", "Queue", "Prepare"])
        XCTAssertEqual(AppTab.shown(sendOn: true).last, .send)
    }

    func testSettingsHoldsTheRestAndKeepsSignOut() {
        XCTAssertEqual(
            SettingsItem.allCases.map(\.title),
            ["Notifications", "Sign out"]
        )
        XCTAssertFalse(SettingsItem.allCases.map(\.title).contains("Send music"))
        // Contacts, Activity and How it works live on the Floor now (owner, 9 Dec).
        for moved in ["Contacts", "Activity", "How it works"] {
            XCTAssertFalse(SettingsItem.allCases.map(\.title).contains(moved))
        }
    }

    func testNotificationsAndSignOutHaveNativeScreensInSettings() {
        XCTAssertEqual(SettingsItem.allCases.filter(\.hasNativeScreen), [.notifications, .signOut])
    }

    func testOnlySignOutAsksAreYouSureFirst() {
        let ask = SettingsItem.signOut.confirmation
        XCTAssertEqual(ask?.title, "Are you sure?")
        XCTAssertEqual(ask?.action, "Sign out")
        XCTAssertEqual(ask?.message, "This ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
        XCTAssertEqual(SettingsItem.allCases.filter { $0.confirmation != nil }, [.signOut])
    }
}
