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
        let start = SignedOutStep.start
        XCTAssertEqual(start.after(.haveAccount), .choices)
        XCTAssertEqual(SignedOutStep.choices.after(.password), .password)
        XCTAssertEqual(SignedOutStep.choices.after(.emailCode), .emailCode)
        XCTAssertEqual(SignedOutStep.password.after(.back), .choices)
        XCTAssertEqual(SignedOutStep.emailCode.after(.back), .choices)
        XCTAssertEqual(SignedOutStep.choices.after(.back), start)
    }

    func testSignInInsteadFromSignUpOpensTheChoices() {
        XCTAssertEqual(SignedOutStep.create.after(.signInInstead), .choices)
        XCTAssertEqual(SignedOutStep.start.after(.signInInstead), .start)
        XCTAssertEqual(SignedOutStep.intro.after(.signInInstead), .intro)
        XCTAssertEqual(SignedOutStep.password.after(.signInInstead), .password)
    }

    func testCreateAnAccountPlaysTheStoryThenOpensTheCreatePage() {
        let intro = SignedOutStep.start.after(.createAccount)
        XCTAssertEqual(intro, .intro)
        XCTAssertEqual(intro.after(.introDone), .create)
        XCTAssertEqual(SignedOutStep.create.after(.back), .start)
    }

    func testBackFromAFormReturnsToTheChoicesThenLeaves() {
        for form in [CreateAccountStep.signUp, .invite, .waitlist] { XCTAssertEqual(form.back, .choices) }
        XCTAssertNil(CreateAccountStep.choices.back)
    }

    func testOnlyGoingToSignInDropsTypedSignUpPasswords() {
        XCTAssertTrue(SignedOutStep.Action.haveAccount.dropsTypedPasswords)
        XCTAssertTrue(SignedOutStep.Action.signInInstead.dropsTypedPasswords)
        for action in [SignedOutStep.Action.createAccount, .introDone, .password, .emailCode, .back] {
            XCTAssertFalse(action.dropsTypedPasswords)
        }
    }

    func testStepsIgnoreActionsThatDoNotBelongToThem() {
        XCTAssertEqual(SignedOutStep.intro.after(.haveAccount), .intro)
        XCTAssertEqual(SignedOutStep.password.after(.introDone), .password)
    }

    func testOnlyASidewaysDragFromTheLeftEdgeGoesBack() {
        XCTAssertTrue(EdgeSwipe.isBack(startX: 10, dx: 120, dy: 10))
        XCTAssertFalse(EdgeSwipe.isBack(startX: 40, dx: 120, dy: 10), "starts away from the edge")
        XCTAssertFalse(EdgeSwipe.isBack(startX: 10, dx: 50, dy: 0), "too short")
        XCTAssertFalse(EdgeSwipe.isBack(startX: 10, dx: 120, dy: 90), "mostly a scroll")
        XCTAssertFalse(EdgeSwipe.isBack(startX: 10, dx: -120, dy: 0), "the wrong way")
    }
}

/// Past the start screen someone is signing in or up, until they're back on it.
final class SignedOutStepSignsInTests: XCTestCase {
    func testEveryScreenPastTheStartCounts() {
        XCTAssertFalse(SignedOutStep.start.signsIn)
        for step: SignedOutStep in [.intro, .create, .choices, .password, .emailCode] { XCTAssertTrue(step.signsIn) }
        XCTAssertFalse(SignedOutStep.choices.after(.back).signsIn)
    }
}
