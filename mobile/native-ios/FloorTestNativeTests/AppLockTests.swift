import XCTest
@testable import FloorTestNativeCore

/// Face ID lock (board #498): the lock's rules, without the screen.
final class AppLockTests: XCTestCase {
    func testLockedOnColdOpenOnlyWhenOn() {
        var lock = AppLock()
        lock.launched(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
        XCTAssertTrue(lock.covering)
        lock.launched(enabled: false)
        XCTAssertEqual(lock.phase, .open)
        XCTAssertFalse(lock.covering)
    }

    func testLockedOnEveryReturnWithNoGracePeriod() {
        var lock = AppLock()
        lock.launched(enabled: true)
        XCTAssertTrue(lock.beginCheck())
        lock.checkEnded(passed: true)
        XCTAssertEqual(lock.phase, .open)
        lock.resigned(enabled: true)
        lock.backgrounded(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
    }

    func testAppSwitcherCoverGoesUpOnInactiveAndDownWhenBackWithoutBackground() {
        var lock = AppLock()
        lock.launched(enabled: true)
        _ = lock.beginCheck()
        lock.checkEnded(passed: true)
        lock.resigned(enabled: true)
        XCTAssertEqual(lock.phase, .covered)
        XCTAssertTrue(lock.covering)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testNoCoverWhenTheLockIsOff() {
        var lock = AppLock()
        lock.launched(enabled: false)
        lock.resigned(enabled: false)
        XCTAssertEqual(lock.phase, .open)
        lock.backgrounded(enabled: false)
        lock.activated(enabled: false)
        XCTAssertEqual(lock.phase, .open)
    }

    func testCancelOrFailKeepsTheCoverUpWithTryAgain() {
        var lock = AppLock()
        lock.launched(enabled: true)
        XCTAssertTrue(lock.beginCheck())
        XCTAssertFalse(lock.beginCheck(), "one check at a time")
        lock.checkEnded(passed: false)
        XCTAssertEqual(lock.phase, .failed)
        XCTAssertTrue(lock.covering)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .failed, "coming back from the iOS sheet never skips the lock")
        XCTAssertTrue(lock.beginCheck())
        lock.checkEnded(passed: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testTheIOSSheetDoesNotPutUpTheSwitcherCover() {
        var lock = AppLock()
        lock.launched(enabled: true)
        _ = lock.beginCheck()
        lock.resigned(enabled: true)
        XCTAssertEqual(lock.phase, .checking)
        lock.checkEnded(passed: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testNothingToCheckWhenOpen() {
        var lock = AppLock()
        lock.launched(enabled: false)
        XCTAssertFalse(lock.beginCheck())
        lock.checkEnded(passed: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testTurningOnOrOffNeedsTheCheckAndOnlyAPassChangesIt() async {
        let defaults = UserDefaults(suiteName: "AppLockTests-\(UUID().uuidString)")!
        XCTAssertFalse(AppLockSetting.isOn(defaults))
        let refuse = FakeCheck(availability: .ready(.faceID), passes: false)
        let changedOn = await AppLockSetting.change(to: true, check: refuse, defaults: defaults)
        XCTAssertFalse(changedOn)
        XCTAssertFalse(AppLockSetting.isOn(defaults))
        XCTAssertEqual(refuse.asked.value, 1)

        let pass = FakeCheck(availability: .ready(.faceID), passes: true)
        let turnedOn = await AppLockSetting.change(to: true, check: pass, defaults: defaults)
        XCTAssertTrue(turnedOn)
        XCTAssertTrue(AppLockSetting.isOn(defaults))

        let turnedOffRefused = await AppLockSetting.change(to: false, check: refuse, defaults: defaults)
        XCTAssertFalse(turnedOffRefused)
        XCTAssertTrue(AppLockSetting.isOn(defaults), "turning off needs Face ID or the passcode")

        let turnedOff = await AppLockSetting.change(to: false, check: pass, defaults: defaults)
        XCTAssertTrue(turnedOff)
        XCTAssertFalse(AppLockSetting.isOn(defaults))
    }

    func testNoPasscodeMeansTheLockCantBeTurnedOn() async {
        let defaults = UserDefaults(suiteName: "AppLockTests-\(UUID().uuidString)")!
        let none = FakeCheck(availability: .noPasscode, passes: true)
        let changed = await AppLockSetting.change(to: true, check: none, defaults: defaults)
        XCTAssertFalse(changed)
        XCTAssertEqual(none.asked.value, 0)
        XCTAssertFalse(AppLockSetting.isOn(defaults))
    }

    /// The lock is on and the passcode is removed later: no Unlock, the app stays locked until a passcode is set.
    /// Safety accepted this as the safe outcome (10 Dec); it must never become a skip.
    func testPasscodeRemovedLaterKeepsTheAppLockedWithNoUnlock() {
        XCTAssertFalse(AppLock.offersUnlock(.noPasscode))
        XCTAssertTrue(AppLock.offersUnlock(.ready(.faceID)))
        XCTAssertTrue(AppLock.offersUnlock(.faceIDOff), "the passcode still unlocks when Face ID is off for the app")
        var lock = AppLock()
        lock.launched(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
        XCTAssertTrue(lock.covering)
        lock.resigned(enabled: true)
        lock.backgrounded(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked, "nothing but a passed check opens it")
    }

    func testApprovedWords() {
        XCTAssertEqual(AppLockWords.row(.faceID), "Face ID lock")
        XCTAssertEqual(AppLockWords.row(.touchID), "Touch ID lock")
        XCTAssertEqual(AppLockWords.sub, "Ask for Face ID when you open the app.")
        XCTAssertEqual(AppLockWords.lockedTitle, "FloorTest is locked")
        XCTAssertEqual(AppLockWords.unlock(.faceID), "Unlock with Face ID")
        XCTAssertEqual(AppLockWords.failed, "Face ID didn't recognise you. Try again or use your passcode.")
        XCTAssertEqual(AppLockWords.tryAgain, "Try again")
        XCTAssertEqual(AppLockWords.faceIDOff, "Face ID is off for FloorTest. Turn it on in iPhone Settings.")
        XCTAssertEqual(AppLockWords.needsPasscode, "Set a passcode on this iPhone to use app lock.")
        XCTAssertEqual(AppLockWords.on, "Face ID lock on")
        XCTAssertEqual(AppLockWords.off, "Face ID lock off")
    }
}

private final class Counter: @unchecked Sendable {
    private let queue = DispatchQueue(label: "AppLockTests.counter")
    private var count = 0
    var value: Int { queue.sync { count } }
    func bump() { queue.sync { count += 1 } }
}

private struct FakeCheck: DeviceOwnerCheck {
    let state: AppLock.Availability
    let passes: Bool
    let asked = Counter()
    init(availability: AppLock.Availability, passes: Bool) { state = availability; self.passes = passes }
    func availability() -> AppLock.Availability { state }
    func confirm(reason: String) async -> Bool {
        asked.bump()
        return passes
    }
}
