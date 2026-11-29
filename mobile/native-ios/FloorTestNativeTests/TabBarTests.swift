import XCTest
@testable import FloorTestNativeCore

/// The menu: four tabs as the website's phone menu, Settings holding the rest.
final class TabBarTests: XCTestCase {
    func testTabsMatchTheWebsiteMenuInOrder() {
        XCTAssertEqual(AppTab.allCases.map(\.title), ["Floor", "Collections", "Queue", "Prepare & send"])
    }

    func testSettingsHoldsTheRestAndKeepsSignOut() {
        XCTAssertEqual(
            SettingsItem.allCases.map(\.title),
            ["Contacts", "Activity", "How it works", "Sign out"]
        )
        XCTAssertFalse(SettingsItem.allCases.map(\.title).contains("Send music"))
    }

    func testOnlySignOutHasANativeScreenInSettings() {
        XCTAssertEqual(SettingsItem.allCases.filter(\.hasNativeScreen), [.signOut])
    }

    func testOnlySignOutAsksAreYouSureFirst() {
        let ask = SettingsItem.signOut.confirmation
        XCTAssertEqual(ask?.title, "Are you sure?")
        XCTAssertEqual(ask?.action, "Sign out")
        XCTAssertEqual(ask?.message, "This ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
        XCTAssertEqual(SettingsItem.allCases.filter { $0.confirmation != nil }, [.signOut])
    }
}
