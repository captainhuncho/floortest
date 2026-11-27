import XCTest
@testable import FloorTestNativeCore

final class SignInChoicesTests: XCTestCase {
    func testOwnersRowsInOrderWithEmailAndCodeLive() {
        XCTAssertEqual(SignInChoice.allCases, [.apple, .password, .emailCode, .passkey], "no Google row in the app")
        XCTAssertEqual(SignInChoice.allCases.map(\.title),
                       ["Sign in with Apple", "Sign in with Email", "Sign in with a code", "Sign in with Passkey"])
        XCTAssertEqual(SignInChoice.allCases.filter(\.available), [.password, .emailCode])
        XCTAssertEqual(SignInChoice.apple.pill, "Soon")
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

    func testRecoveryCodeKeepsTenLettersAndDigitsWithTheDash() {
        XCTAssertEqual(AuthenticatorCode.clean("ABCDE-FGHJK", recovery: true), "abcde-fghjk")
        XCTAssertEqual(AuthenticatorCode.clean(" abcde fghjk ", recovery: true), "abcde-fghjk")
        XCTAssertEqual(AuthenticatorCode.clean("abcdefghjkmn", recovery: true), "abcde-fghjk")
        XCTAssertEqual(AuthenticatorCode.clean("abcde", recovery: true), "abcde")
        XCTAssertEqual(AuthenticatorCode.clean("abcde-", recovery: true), "abcde", "backspacing past the dash works")
    }

    func testOnlyAFullRecoveryCodeCanBeSent() {
        XCTAssertTrue(AuthenticatorCode.isComplete("abcde-fghjk", recovery: true))
        XCTAssertFalse(AuthenticatorCode.isComplete("abcde-fghj", recovery: true))
        XCTAssertFalse(AuthenticatorCode.isComplete("123456", recovery: true))
        XCTAssertFalse(AuthenticatorCode.isComplete("abcde-fghjk"), "a recovery code is not a 6-digit code")
    }
}
