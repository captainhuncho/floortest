import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The owner's onboarding order (27 Nov): start screen first; the intro only on Create an account or once after a
/// first sign-in on this phone; Terms before it; Welcome back only on a cold launch with a saved sign-in.
final class OnboardingOrderTests: XCTestCase {
    func testSignedOutLaunchShowsTheStartScreen() {
        XCTAssertEqual(AppScreen.pick(signedIn: false, termsNeeded: false, welcomeBack: false, introPending: false), .signedOut)
        XCTAssertEqual(AppScreen.pick(signedIn: false, termsNeeded: true, welcomeBack: true, introPending: true), .signedOut)
    }

    func testFirstSignInGoesTermsThenIntroThenFloor() {
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: true, welcomeBack: false, introPending: true), .terms)
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: false, welcomeBack: false, introPending: true), .intro)
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: false, welcomeBack: false, introPending: false), .floor)
    }

    func testSavedSignInGoesWelcomeBackThenFloor() {
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: false, welcomeBack: true, introPending: false), .welcomeBack)
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: false, welcomeBack: false, introPending: false), .floor)
    }

    func testTermsStillComeFirstOnASavedSignIn() {
        XCTAssertEqual(AppScreen.pick(signedIn: true, termsNeeded: true, welcomeBack: true, introPending: false), .terms)
    }

    func testIHaveAnAccountGoesStraightToTheChoices() {
        let start = SignedOutStep.start(sheet: false)
        XCTAssertEqual(start.after(.haveAccount), .choices)
        XCTAssertEqual(SignedOutStep.choices.after(.password), .password)
        XCTAssertEqual(SignedOutStep.choices.after(.emailCode), .emailCode)
        XCTAssertEqual(SignedOutStep.password.after(.back), .choices)
        XCTAssertEqual(SignedOutStep.emailCode.after(.back), .choices)
        XCTAssertEqual(SignedOutStep.choices.after(.back), start)
    }

    func testCreateAnAccountPlaysTheIntroThenOpensTheSheet() {
        let intro = SignedOutStep.start(sheet: false).after(.createAccount)
        XCTAssertEqual(intro, .intro)
        XCTAssertEqual(intro.after(.introDone), .start(sheet: true))
    }

    func testStepsIgnoreActionsThatDoNotBelongToThem() {
        XCTAssertEqual(SignedOutStep.intro.after(.haveAccount), .intro)
        XCTAssertEqual(SignedOutStep.password.after(.introDone), .password)
    }

    func testIntroSeenIsKeptOnThisPhoneAndStartsUnset() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "OnboardingOrderTests"))
        defaults.removePersistentDomain(forName: "OnboardingOrderTests")
        XCTAssertFalse(IntroSeen.get(defaults))
        IntroSeen.set(defaults)
        XCTAssertTrue(IntroSeen.get(defaults))
        defaults.removePersistentDomain(forName: "OnboardingOrderTests")
    }
}
