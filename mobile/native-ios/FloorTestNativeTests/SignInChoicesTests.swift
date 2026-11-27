import XCTest
@testable import FloorTestNativeCore

final class SignInChoicesTests: XCTestCase {
    func testPasswordIsOfferedAndThePasskeyWaitsForPhaseTwo() {
        XCTAssertEqual(SignInChoice.allCases, [.password, .passkey])
        XCTAssertTrue(SignInChoice.password.available)
        XCTAssertFalse(SignInChoice.passkey.available)
        XCTAssertEqual(SignInChoice.password.title, "Email and password")
        XCTAssertEqual(SignInChoice.passkey.title, "Sign in with a passkey")
    }

    func testCodeKeepsOnlySixAsciiDigits() {
        XCTAssertEqual(AuthenticatorCode.clean("123 456"), "123456")
        XCTAssertEqual(AuthenticatorCode.clean("12-34-56-78"), "123456")
        XCTAssertEqual(AuthenticatorCode.clean("abc"), "")
        XCTAssertEqual(AuthenticatorCode.clean("١٢٣٤٥٦"), "", "non-ASCII digits are not a code")
    }

    func testOnlyAFullSixDigitCodeCanBeSent() {
        XCTAssertTrue(AuthenticatorCode.isComplete("123456"))
        XCTAssertFalse(AuthenticatorCode.isComplete("12345"))
        XCTAssertFalse(AuthenticatorCode.isComplete("1234567"))
        XCTAssertFalse(AuthenticatorCode.isComplete("12345a"))
        XCTAssertFalse(AuthenticatorCode.isComplete(""))
    }
}
