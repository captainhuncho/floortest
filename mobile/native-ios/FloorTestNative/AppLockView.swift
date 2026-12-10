import SwiftUI
import UIKit

/// Runs the app lock: follows the app's scene phase and shows the cover in its own window above every other window,
/// so sheets, menus, the full-screen player and anything opened into the app all sit under it until unlock. While
/// it's up the app's own windows are hidden from VoiceOver. It never touches the sign-in, tokens or the player:
/// music keeps playing and the lock-screen controls keep working.
@MainActor
final class AppLockController: ObservableObject {
    static let shared = AppLockController()

    @Published private(set) var lock = AppLock()
    @Published private(set) var availability: AppLock.Availability = .ready(.faceID)
    let check: DeviceOwnerCheck = LocalDeviceOwnerCheck()
    /// One cover per scene (iPad windows each get their own), keyed by the scene's session.
    private var covers: [String: UIWindow] = [:]
    /// The window that was key in each scene before its cover went up, given the keys back after unlock.
    private var keyBefore: [String: UIWindow] = [:]
    /// Windows this lock hid from VoiceOver, and only those, are shown again after unlock.
    private var hidden: [ObjectIdentifier: UIWindow] = [:]

    /// Locked from the very first frame when the lock is on (the cover windows follow once the scene is up).
    private init() {
        lock.launched(enabled: AppLockSetting.isOn())
        availability = check.availability()
    }

    var biometry: AppLock.Biometry {
        if case .ready(let kind) = availability { return kind }
        return .faceID
    }

    /// Called as each scene's root view appears: SwiftUI may not report a scene phase change on a cold launch, so
    /// this puts the covers up and asks for Face ID if the app is already on screen and locked.
    func kick() {
        refresh()
        if UIApplication.shared.applicationState == .active, lock.phase == .locked { Task { await unlock() } }
    }

    func scene(_ phase: ScenePhase) {
        let on = AppLockSetting.isOn()
        switch phase {
        case .inactive: lock.resigned(enabled: on)
        case .background: lock.backgrounded(enabled: on)
        case .active:
            availability = check.availability()
            lock.activated(enabled: on)
        @unknown default: break
        }
        refresh()
        if phase == .active, lock.phase == .locked { Task { await unlock() } }
    }

    func unlock() async {
        guard let id = lock.beginCheck() else { return }
        refresh()
        let passed = await check.confirm(reason: AppLockWords.reason)
        lock.checkEnded(passed: passed, id: id)
        refresh()
    }

    /// Settings is about to show iOS's sheet to turn the lock on or off, or it has gone.
    func settingsSheet(showing: Bool) { lock.settingsSheet(showing: showing) }

    /// Settings turned the lock off (after its check).
    func turnedOff() {
        lock.turnedOff()
        refresh()
    }

    func refreshAvailability() { availability = check.availability() }

    private func refresh() {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if lock.covering {
            // Typing stops first, so no keyboard or half-typed text sits over or beside the cover (Safety, 10 Dec).
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            for scene in scenes { cover(scene) }
        } else {
            for (key, cover) in covers where !cover.isHidden {
                cover.isHidden = true
                if let before = keyBefore[key], before.windowScene != nil, !before.isHidden { before.makeKey() }
            }
            keyBefore = [:]
            hidden.values.forEach { $0.accessibilityElementsHidden = false }
            hidden = [:]
        }
    }

    private func cover(_ scene: UIWindowScene) {
        let key = scene.session.persistentIdentifier
        let cover = covers[key] ?? makeWindow(scene, key: key)
        cover.overrideUserInterfaceStyle = Self.style()
        for w in scene.windows where w !== cover && !w.accessibilityElementsHidden {
            w.accessibilityElementsHidden = true
            hidden[ObjectIdentifier(w)] = w
        }
        guard cover.isHidden else { return }
        if let current = scene.windows.first(where: { $0.isKeyWindow && $0 !== cover }) { keyBefore[key] = current }
        cover.makeKeyAndVisible()
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    private func makeWindow(_ scene: UIWindowScene, key: String) -> UIWindow {
        let w = UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        // Solid from the first frame, so a snapshot taken before SwiftUI lays out still shows nothing of the app.
        w.backgroundColor = UIColor(Color.boothBlack)
        let host = UIHostingController(rootView: AppLockScreen(controller: self))
        host.view.backgroundColor = UIColor(Color.boothBlack)
        w.rootViewController = host
        w.isHidden = true
        w.layoutIfNeeded()
        covers[key] = w
        return w
    }

    /// The cover follows Settings → Theme like the rest of the app.
    private static func style() -> UIUserInterfaceStyle {
        switch AppTheme.from(UserDefaults.standard.string(forKey: AppTheme.storageKey) ?? "") {
        case .night: .dark
        case .day: .light
        case .system: .unspecified
        }
    }
}

/// The cover. In the app switcher: only the FloorTest mark on the app's background, no words. Locked: the mark, the
/// title and the unlock button; a cancel or a fail keeps it up with Try again, never a skip.
struct AppLockScreen: View {
    @ObservedObject var controller: AppLockController
    @Environment(\.openURL) private var openURL

    var body: some View {
        // Scrolls at the largest text sizes, so the title, any notice and Unlock always fit.
        GeometryReader { geo in ScrollView { VStack(spacing: 20) {
            Image("Crest").resizable().frame(width: 72, height: 72)
                .accessibilityLabel(Text(verbatim: "FloorTest"))
                .accessibilityHidden(controller.lock.phase != .covered)
            if controller.lock.phase != .covered { locked }
        }
        .padding(.horizontal, 32)
        .padding(.vertical, 48)
        .frame(maxWidth: .infinity, minHeight: geo.size.height) } }
        .background(Color.boothBlack.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }

    @ViewBuilder private var locked: some View {
        Text(AppLockWords.lockedTitle).font(.title2.weight(.bold)).foregroundStyle(Color.bone)
            .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
        if controller.lock.phase == .failed {
            Text(AppLockWords.failed).font(.body).foregroundStyle(Color.mute).multilineTextAlignment(.center)
        }
        if let line = notice {
            Text(line).font(.body).foregroundStyle(Color.mute).multilineTextAlignment(.center)
            Button(AppLockWords.openSettings) {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            .font(.body.weight(.semibold)).foregroundStyle(Color.bone).frame(minHeight: 44)
        }
        if AppLock.offersUnlock(controller.availability) {
            Button {
                Task { await controller.unlock() }
            } label: {
                Text(controller.lock.phase == .failed ? AppLockWords.tryAgain : AppLockWords.unlock(controller.biometry))
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 50)
            }
            .buttonStyle(.borderedProminent)
            .tint(Color.bone)
            .foregroundStyle(Color.boothBlack)
            .disabled(controller.lock.phase == .checking)
        }
    }

    private var notice: String? {
        switch controller.availability {
        case .faceIDOff: AppLockWords.faceIDOff
        case .noPasscode: AppLockWords.needsPasscode
        case .ready: nil
        }
    }
}

/// Settings → Sign-in and security → App lock: the one switch. Turning it on or off asks for Face ID once (the
/// passcode if Face ID fails); a cancel puts the switch back. Kept on this iPhone only.
struct AppLockSection: View {
    @ObservedObject var controller = AppLockController.shared
    @Binding var toast: SettingsToast?
    @State private var on = AppLockSetting.isOn()
    @State private var working = false

    var body: some View {
        Section {
            Toggle(isOn: Binding(get: { on }, set: { want in Task { @MainActor in await change(to: want) } })) {
                HStack(spacing: 12) {
                    Image(systemName: AppLockWords.icon(controller.biometry)).foregroundStyle(Color.bone).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(AppLockWords.row(controller.biometry)).font(.body).foregroundStyle(Color.bone)
                        Text(controller.availability == .noPasscode ? AppLockWords.needsPasscode : AppLockWords.sub)
                            .font(.footnote).foregroundStyle(Color.mute)
                    }
                }
            }
            .toggleStyle(FTSwitchStyle())
            .disabled(working || controller.availability == .noPasscode)
            .frame(minHeight: 44)
        } header: {
            Text(AppLockWords.group)
        }
        .listRowBackground(Color.boothCard)
        .onAppear { controller.refreshAvailability(); on = AppLockSetting.isOn() }
    }

    @MainActor private func change(to want: Bool) async {
        guard !working, want != on else { return }
        working = true
        on = want
        // iOS's own sheet bounces the app inactive and active: no app-switcher cover over Settings for it.
        controller.settingsSheet(showing: true)
        let changed = await AppLockSetting.change(to: want, check: controller.check)
        controller.settingsSheet(showing: false)
        working = false
        guard changed else {
            on = AppLockSetting.isOn()
            return
        }
        if !want { controller.turnedOff() }
        toast = SettingsToast(text: want ? AppLockWords.on : AppLockWords.off)
    }
}
