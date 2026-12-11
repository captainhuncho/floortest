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
        let id = lock.beginCheck()!
        lock.checkEnded(passed: true, id: id)
        XCTAssertEqual(lock.phase, .open)
        lock.resigned(enabled: true)
        lock.backgrounded(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
    }

    func testAppSwitcherCoverGoesUpOnInactiveAndDownWhenBackWithoutBackground() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let id = lock.beginCheck()!
        lock.checkEnded(passed: true, id: id)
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
        let first = lock.beginCheck()!
        XCTAssertNil(lock.beginCheck(), "one check at a time")
        lock.checkEnded(passed: false, id: first)
        XCTAssertEqual(lock.phase, .failed)
        XCTAssertTrue(lock.covering)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .failed, "coming back from the iOS sheet never skips the lock")
        let second = lock.beginCheck()!
        lock.checkEnded(passed: true, id: second)
        XCTAssertEqual(lock.phase, .open)
    }

    func testTheIOSSheetDoesNotPutUpTheSwitcherCover() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let id = lock.beginCheck()!
        lock.resigned(enabled: true)
        XCTAssertEqual(lock.phase, .checking)
        lock.checkEnded(passed: true, id: id)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testNothingToCheckWhenOpen() {
        var lock = AppLock()
        lock.launched(enabled: false)
        XCTAssertNil(lock.beginCheck())
        lock.checkEnded(passed: true, id: lock.checkID)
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

    /// The main bypass case: a check still running when the app backgrounds answers late. It never opens the app,
    /// and it never spoils the new check's answer.
    func testALateAnswerFromBeforeTheBackgroundChangesNothing() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let old = lock.beginCheck()!
        lock.backgrounded(enabled: true)
        lock.checkEnded(passed: true, id: old)
        XCTAssertEqual(lock.phase, .locked)
        let new = lock.beginCheck()!
        lock.checkEnded(passed: false, id: old)
        XCTAssertEqual(lock.phase, .checking, "the old answer is ignored")
        lock.checkEnded(passed: true, id: new)
        XCTAssertEqual(lock.phase, .open)
    }

    func testFailedThenBackgroundIsLockedAgain() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let id = lock.beginCheck()!
        lock.checkEnded(passed: false, id: id)
        lock.backgrounded(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
    }

    /// Turning the lock off from Settings: iOS's sheet bounces the app inactive and active, with no cover over it.
    func testSettingsSheetPutsUpNoCover() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let id = lock.beginCheck()!
        lock.checkEnded(passed: true, id: id)
        lock.settingsSheet(showing: true)
        lock.resigned(enabled: true)
        XCTAssertEqual(lock.phase, .open)
        lock.activated(enabled: true)
        lock.settingsSheet(showing: false)
        lock.resigned(enabled: true)
        XCTAssertEqual(lock.phase, .covered, "after the sheet, the switcher cover works again")
    }

    /// The setting couldn't be read when the app started in the background: the first time on screen still locks.
    func testLockOnButReadAsOffAtLaunchStillLocksOnFirstActive() {
        var lock = AppLock()
        lock.launched(enabled: false)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
    }

    /// Turning the lock on from Settings passes a check, so the app stays open after iOS's sheet.
    func testTurningTheLockOnKeepsTheAppOpen() {
        var lock = AppLock()
        lock.launched(enabled: false)
        lock.settingsSheet(showing: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .open, "no lock while iOS's sheet is closing")
        lock.ownerConfirmed()
        lock.settingsSheet(showing: false)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .open)
    }

    func testSwitcherCoverThenBackgroundLocks() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let id = lock.beginCheck()!
        lock.checkEnded(passed: true, id: id)
        lock.resigned(enabled: true)
        lock.backgrounded(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
    }

    func testInactiveOrActiveNeverOpensALockedOrFailedApp() {
        var lock = AppLock()
        lock.launched(enabled: true)
        lock.resigned(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .locked)
        let id = lock.beginCheck()!
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .checking, "coming back mid-check changes nothing")
        lock.checkEnded(passed: false, id: id)
        lock.resigned(enabled: true)
        lock.activated(enabled: true)
        XCTAssertEqual(lock.phase, .failed)
    }

    func testAPassFromAnOldCheckNeverOpensANewLock() {
        var lock = AppLock()
        lock.launched(enabled: true)
        let old = lock.beginCheck()!
        lock.backgrounded(enabled: true)
        let new = lock.beginCheck()!
        lock.checkEnded(passed: true, id: old)
        XCTAssertEqual(lock.phase, .checking)
        lock.checkEnded(passed: false, id: new)
        XCTAssertEqual(lock.phase, .failed)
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
