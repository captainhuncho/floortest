import XCTest
@testable import FloorTestNativeCore

final class SignInChoicesTests: XCTestCase {
    func testOwnersRowsInOrderWithOnlyEmailLiveForNow() {
        XCTAssertEqual(SignInChoice.allCases, [.apple, .google, .password, .passkey])
        XCTAssertEqual(SignInChoice.allCases.map(\.title),
                       ["Sign in with Apple", "Sign in with Google", "Sign in with Email", "Sign in with Passkey"])
        XCTAssertEqual(SignInChoice.allCases.filter(\.available), [.password])
        XCTAssertEqual(SignInChoice.apple.pill, "Soon")
        XCTAssertEqual(SignInChoice.google.pill, "Soon")
        XCTAssertEqual(SignInChoice.passkey.pill, "Phase 2")
        XCTAssertNil(SignInChoice.password.pill)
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
