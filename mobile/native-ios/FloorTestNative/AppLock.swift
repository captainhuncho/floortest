import Foundation
import LocalAuthentication

// MARK: App lock (board #498): Face ID lock, device only

/// The owner-approved words for the app lock (10 Dec, with DESIGN's changes after Safety's rules).
enum AppLockWords {
    static func row(_ kind: AppLock.Biometry) -> String { kind == .touchID ? "Touch ID lock" : "Face ID lock" }
    static func icon(_ kind: AppLock.Biometry) -> String { kind == .touchID ? "touchid" : "faceid" }
    static let group = "App lock"
    static let sub = "Ask for Face ID when you open the app."
    static let on = "Face ID lock on"
    static let off = "Face ID lock off"
    static let lockedTitle = "FloorTest is locked"
    static func unlock(_ kind: AppLock.Biometry) -> String { kind == .touchID ? "Unlock with Touch ID" : "Unlock with Face ID" }
    static let failed = "Face ID didn't recognise you. Try again or use your passcode."
    static let tryAgain = "Try again"
    static let faceIDOff = "Face ID is off for FloorTest. Turn it on in iPhone Settings."
    static let openSettings = "Open Settings"
    static let needsPasscode = "Set a passcode on this iPhone to use app lock."
    /// The reason iOS shows for Touch ID and the passcode; Face ID shows the Info.plist purpose string (same words).
    static let reason = "FloorTest uses Face ID to unlock the app when Face ID lock is on."
}

/// What the lock does, kept apart from the screen so it can be tested. The locked state lives in memory only: there
/// is never a stored "unlocked until". The one stored thing is whether the lock is on, on this iPhone.
struct AppLock: Equatable {
    enum Biometry: Equatable { case faceID, touchID, none }

    /// What the iPhone can do for the lock right now.
    enum Availability: Equatable {
        /// Face ID or Touch ID works (the passcode stays as the fallback).
        case ready(Biometry)
        /// Face ID is turned off for FloorTest in iPhone Settings; the passcode still unlocks.
        case faceIDOff
        /// No passcode on the iPhone: the lock can't be turned on, and a lock left on waits for one.
        case noPasscode
    }

    enum Phase: Equatable {
        case open
        /// The app-switcher cover: the app is inactive and the lock is on, but it hasn't left for the background.
        case covered
        case locked
        case checking
        case failed
    }

    private(set) var phase: Phase = .open
    /// Set while iOS shows its own Face ID or passcode sheet, which makes the app inactive and active again.
    private var askedOS = false
    /// Each check gets a number; an answer for an older one (from before a trip to the background) is ignored.
    private(set) var checkID = 0
    /// Whether the owner has passed a check since the app started. A lock that's on never opens without one, even if
    /// the setting couldn't be read when the app started in the background.
    private var confirmed = false

    /// The cover is up (locked, checking, failed or the app-switcher cover): it blocks everything under it.
    var covering: Bool { phase != .open }

    /// Whether the locked screen offers Unlock. With no passcode on the iPhone it doesn't: the app stays locked until
    /// one is set (Safety, 10 Dec: the safe outcome; never turn this into a skip).
    static func offersUnlock(_ availability: Availability) -> Bool { availability != .noPasscode }

    /// The app's first frame: locked when the lock is on.
    mutating func launched(enabled: Bool) {
        phase = enabled ? .locked : .open
    }

    /// The app is about to leave the screen (app switcher, Control Center): the cover goes up at once.
    mutating func resigned(enabled: Bool) {
        guard enabled, !askedOS, phase == .open else { return }
        phase = .covered
    }

    /// The app went to the background: locked, with no grace period.
    mutating func backgrounded(enabled: Bool) {
        guard enabled else { phase = .open; return }
        askedOS = false
        phase = .locked
    }

    /// The app is back on screen. An app-switcher cover that never reached the background comes down; a lock stays.
    mutating func activated(enabled: Bool) {
        if !enabled { phase = .open; return }
        if phase == .covered { phase = confirmed ? .open : .locked }
        // Not during iOS's own sheet: Settings turning the lock on confirms the owner as it closes.
        if phase == .open, !confirmed, !askedOS { phase = .locked }
    }

    /// Unlock was asked for: the new check's number, or nil when a check is already running or nothing is locked.
    mutating func beginCheck() -> Int? {
        guard phase == .locked || phase == .failed else { return nil }
        phase = .checking
        askedOS = true
        checkID += 1
        return checkID
    }

    /// iOS answered check `id`. Only a pass on the current check opens the app; a cancel or a fail keeps the cover
    /// up with Try again; an answer for an older check changes nothing.
    mutating func checkEnded(passed: Bool, id: Int) {
        guard phase == .checking, id == checkID else { return }
        askedOS = false
        phase = passed ? .open : .failed
        if passed { confirmed = true }
    }

    /// Settings turned the lock on or off after a passed check: that counts as the owner, so the app stays open.
    mutating func ownerConfirmed() { confirmed = true }

    /// Settings is showing iOS's sheet to turn the lock on or off: its inactive and active bounce puts up no cover.
    mutating func settingsSheet(showing: Bool) { askedOS = showing }

    /// The lock was turned off from Settings (after its check): nothing stays covered.
    mutating func turnedOff() { phase = .open }
}

/// Asks iOS to confirm the iPhone's owner: Face ID or Touch ID, with the passcode as the fallback. Never
/// biometrics-only, and iOS owns the lockout: the app counts nothing.
protocol DeviceOwnerCheck: Sendable {
    func availability() -> AppLock.Availability
    func confirm(reason: String) async -> Bool
}

struct LocalDeviceOwnerCheck: DeviceOwnerCheck {
    func availability() -> AppLock.Availability {
        let context = LAContext()
        var error: NSError?
        let canOwner = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
        // Only a missing passcode hides Unlock; any other answer leaves it, and iOS says what's wrong when tapped.
        guard canOwner || (error as? LAError)?.code != .passcodeNotSet else { return .noPasscode }
        guard canOwner else { return .ready(.none) }
        var bioError: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &bioError) {
            switch context.biometryType {
            case .touchID: return .ready(.touchID)
            case .faceID: return .ready(.faceID)
            default: return .ready(.none)
            }
        }
        // The passcode works but biometrics don't: on a Face ID iPhone that means it's off for this app.
        if context.biometryType == .faceID, (bioError as? LAError)?.code == .biometryNotAvailable { return .faceIDOff }
        return .ready(.none)
    }

    func confirm(reason: String) async -> Bool {
        let context = LAContext()
        do { return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) } catch { return false }
    }
}

/// The one stored thing: whether the lock is on, kept on this iPhone only (never sent, never a sign-in factor).
enum AppLockSetting {
    static let key = "appLock.enabled"
    static func isOn(_ defaults: UserDefaults = .standard) -> Bool { defaults.bool(forKey: key) }
    static func set(_ on: Bool, _ defaults: UserDefaults = .standard) { defaults.set(on, forKey: key) }

    /// Turning the lock on or off asks for the owner check once; only a pass changes it.
    static func change(to on: Bool, check: DeviceOwnerCheck, defaults: UserDefaults = .standard) async -> Bool {
        guard check.availability() != .noPasscode else { return false }
        guard await check.confirm(reason: AppLockWords.reason) else { return false }
        set(on, defaults)
        return true
    }
}
