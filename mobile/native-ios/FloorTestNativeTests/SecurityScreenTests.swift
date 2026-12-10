import XCTest
@testable import FloorTestNativeCore

final class SecurityScreenTests: XCTestCase {
    private func device(_ id: String = String(repeating: "a", count: 32), name: String = "Safari on Mac", app: Bool = false,
                        current: Bool = false, signedIn: Double, lastUsed: Double? = nil) -> SecurityDevice {
        SecurityDevice(id: id, device: name, app: app, current: current, signedIn: signedIn, lastUsed: lastUsed)
    }

    private let utc: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }()
    private func day(_ d: Date) -> String { "D\(Int(d.timeIntervalSince1970 / 86_400))" }

    /// This iPhone comes first; the rest keep the server's order.
    func testThisIPhoneIsListedFirst() {
        let a = device(name: "A", signedIn: 1), me = device(name: "Me", current: true, signedIn: 2), b = device(name: "B", signedIn: 3)
        XCTAssertEqual(SecurityScreen.ordered([a, me, b]).map(\.device), ["Me", "A", "B"])
    }

    /// "Last used" shows only when it's another day than the sign-in.
    func testLastUsedOnlyWhenAnotherDay() {
        let dayMs = 86_400_000.0
        XCTAssertEqual(SecurityScreen.detail(device(signedIn: 10 * dayMs, lastUsed: 10 * dayMs + 3_600_000), calendar: utc, format: day),
                       "Signed in D10")
        XCTAssertEqual(SecurityScreen.detail(device(signedIn: 10 * dayMs, lastUsed: 12 * dayMs), calendar: utc, format: day),
                       "Signed in D10, last used D12")
        XCTAssertEqual(SecurityScreen.detail(device(signedIn: 10 * dayMs), calendar: utc, format: day), "Signed in D10")
    }

    /// App sign-ins say FloorTest app first, unless the device is already called that.
    func testAppSignInsSaySo() {
        XCTAssertEqual(SecurityScreen.detail(device(name: "Max's iPhone", app: true, signedIn: 0), calendar: utc, format: day),
                       "FloorTest app, signed in D0")
        XCTAssertEqual(SecurityScreen.detail(device(name: "FloorTest app", app: true, signedIn: 0), calendar: utc, format: day),
                       "Signed in D0")
    }

    /// Only the server's 32-hex device ids reach a URL.
    func testOnlyHexDeviceIDsAreUsed() {
        XCTAssertTrue(SecurityScreen.isDeviceID(String(repeating: "0f", count: 16)))
        XCTAssertFalse(SecurityScreen.isDeviceID("../../settings"))
        XCTAssertFalse(SecurityScreen.isDeviceID(String(repeating: "A", count: 32)))
        XCTAssertFalse(SecurityScreen.isDeviceID(String(repeating: "a", count: 31)))
    }

    func testSignOutOthersToasts() {
        XCTAssertEqual(SecurityScreen.signedOutOthers(0), "No other devices were signed in")
        XCTAssertEqual(SecurityScreen.signedOutOthers(1), "Signed out 1 other device")
        XCTAssertEqual(SecurityScreen.signedOutOthers(3), "Signed out 3 other devices")
    }

    func testTooManyTriesWaitsInMinutes() {
        XCTAssertEqual(SecurityScreen.tooMany(retryAfter: 3600), "Too many tries. Wait 60 minutes and try again.")
        XCTAssertEqual(SecurityScreen.tooMany(retryAfter: 30), "Too many tries. Wait 1 minute and try again.")
        XCTAssertEqual(SecurityScreen.tooMany(retryAfter: nil), "Too many tries. Wait 60 minutes and try again.")
    }

    /// Only the wrong-password answer becomes "Nothing changed"; anything else shows the server's words.
    func testConfirmFailureWords() {
        XCTAssertEqual(SecurityScreen.confirmFailure("That password or code isn't right.", twoStep: false),
                       "Nothing changed. Check your password and try again.")
        XCTAssertEqual(SecurityScreen.confirmFailure("That password or code isn't right.", twoStep: true),
                       "Nothing changed. Check your password and use a fresh code, then try again.")
        XCTAssertEqual(SecurityScreen.confirmFailure("Only the account owner can change how this account signs in.", twoStep: false),
                       "Only the account owner can change how this account signs in.")
    }

    /// The overview decodes the server's shape and ignores what Phase A doesn't use.
    func testOverviewDecodes() throws {
        let json = """
        {"email":"a@b.c","pendingEmail":null,"twoFactor":true,"signinAlerts":false,
         "devices":[{"id":"\(String(repeating: "a", count: 32))","device":"Safari on Mac","app":false,"current":false,
                     "signedIn":1,"lastUsed":null}],
         "passkeys":[],"maxPasskeys":10}
        """
        let o = try JSONDecoder().decode(SecurityOverview.self, from: Data(json.utf8))
        XCTAssertTrue(o.twoFactor)
        XCTAssertFalse(o.signinAlerts)
        XCTAssertEqual(o.devices.first?.lastUsed, nil)
    }

    func testOwnersWordsForUnconfirmedAndUnexpected() {
        XCTAssertEqual(SecurityScreen.unconfirmed, "We couldn't confirm it went through. If this iPhone asks you to sign in again, your other devices were signed out.")
        XCTAssertEqual(SecurityScreen.somethingWrong, "Something went wrong. Try again.")
    }
}
