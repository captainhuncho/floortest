import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The owner's launch flow (27 Nov): a saved sign-in opens the Floor straight away; signed out, the start screen;
/// "I have an account" leads to the sign-in choices, then Welcome back once; "Create an account" plays the story, then
/// how to create the account. Terms come before anything signed in. Nothing shows the story while the launch decides.
final class LaunchFlowTests: XCTestCase {
    func testTheLaunchViewShowsUntilTheKeychainHasBeenRead() {
        XCTAssertEqual(AppScreen.pick(launched: false, signedIn: false, termsNeeded: false, welcomeBack: false), .launching)
        XCTAssertEqual(AppScreen.pick(launched: false, signedIn: true, termsNeeded: true, welcomeBack: true), .launching)
    }

    func testASavedSignInOpensTheFloorWithNoGreeting() {
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: true, termsNeeded: false, welcomeBack: false), .floor)
    }

    func testSignedOutOpensTheStartScreen() {
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: false, termsNeeded: false, welcomeBack: false), .signedOut)
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: false, termsNeeded: true, welcomeBack: true), .signedOut)
    }

    func testASignInGoesTermsThenWelcomeBackThenFloor() {
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: true, termsNeeded: true, welcomeBack: true), .terms)
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: true, termsNeeded: false, welcomeBack: true), .welcomeBack)
        XCTAssertEqual(AppScreen.pick(launched: true, signedIn: true, termsNeeded: false, welcomeBack: false), .floor)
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

    func testSignInInsteadFromSignUpOpensTheChoices() {
        XCTAssertEqual(SignedOutStep.start(sheet: true).after(.signInInstead), .choices)
        XCTAssertEqual(SignedOutStep.start(sheet: false).after(.signInInstead), .choices)
        XCTAssertEqual(SignedOutStep.intro.after(.signInInstead), .intro)
        XCTAssertEqual(SignedOutStep.password.after(.signInInstead), .password)
    }

    func testCreateAnAccountPlaysTheStoryThenOpensHowToCreate() {
        let intro = SignedOutStep.start(sheet: false).after(.createAccount)
        XCTAssertEqual(intro, .intro)
        XCTAssertEqual(intro.after(.introDone), .start(sheet: true))
    }

    func testStepsIgnoreActionsThatDoNotBelongToThem() {
        XCTAssertEqual(SignedOutStep.intro.after(.haveAccount), .intro)
        XCTAssertEqual(SignedOutStep.password.after(.introDone), .password)
    }
}
