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
}
