import XCTest
@testable import FloorTestNativeCore

final class SettingsThemeTests: XCTestCase {
    /// Theme offers the website's three choices, in its order.
    func testThemeChoicesMatchTheWebsite() {
        XCTAssertEqual(AppTheme.allCases.map(\.title), ["Night", "Day", "System"])
    }

    /// Nothing stored, or something unknown, keeps the app following the phone, as it did before Theme existed.
    func testUnknownOrMissingThemeFollowsThePhone() {
        XCTAssertEqual(AppTheme.from(nil), .system)
        XCTAssertEqual(AppTheme.from("purple"), .system)
        XCTAssertEqual(AppTheme.from("day"), .day)
        XCTAssertEqual(AppTheme.from("night"), .night)
    }

    /// Help → Instagram opens the fixed @floortest.app profile over https.
    func testInstagramIsTheFixedProfile() {
        XCTAssertEqual(Instagram.url.absoluteString, "https://www.instagram.com/floortest.app/")
        XCTAssertEqual(Instagram.handle, "@floortest.app")
    }
}
