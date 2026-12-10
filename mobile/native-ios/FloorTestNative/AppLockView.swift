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
    private var window: UIWindow?
    private var started = false

    /// Locked from the very first frame when the lock is on (the cover window follows once the scene is up).
    private init() {
        lock.launched(enabled: AppLockSetting.isOn())
    }

    var biometry: AppLock.Biometry {
        if case .ready(let kind) = availability { return kind }
        return .faceID
    }

    /// The first scene phase: puts up the cover window if the app opened locked.
    func start() {
        guard !started else { return }
        started = true
        availability = check.availability()
        refresh()
    }

    func scene(_ phase: ScenePhase) {
        start()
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
        guard lock.beginCheck() else { return }
        refresh()
        let passed = await check.confirm(reason: AppLockWords.reason)
        lock.checkEnded(passed: passed)
        refresh()
    }

    /// Settings turned the lock off (after its check).
    func turnedOff() {
        lock.turnedOff()
        refresh()
    }

    func refreshAvailability() { availability = check.availability() }

    private func refresh() {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let others = scene.windows.filter { $0 !== window }
        if lock.covering {
            // Typing stops first, so no keyboard or half-typed text sits over or beside the cover (Safety, 10 Dec).
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            let cover = window ?? makeWindow(scene)
            cover.overrideUserInterfaceStyle = Self.style()
            if cover.isHidden { cover.makeKeyAndVisible() }
            others.forEach { $0.accessibilityElementsHidden = true }
        } else if let cover = window, !cover.isHidden {
            cover.isHidden = true
            others.forEach { $0.accessibilityElementsHidden = false }
            others.first?.makeKey()
        }
    }

    private func makeWindow(_ scene: UIWindowScene) -> UIWindow {
        let w = UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        let host = UIHostingController(rootView: AppLockScreen(controller: self))
        host.view.backgroundColor = .clear
        w.rootViewController = host
        window = w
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
        VStack(spacing: 20) {
            Spacer()
            Image("Crest").resizable().frame(width: 72, height: 72)
                .accessibilityLabel(Text(verbatim: "FloorTest"))
                .accessibilityHidden(controller.lock.phase != .covered)
            if controller.lock.phase != .covered { locked }
            Spacer()
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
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
            Toggle(isOn: Binding(get: { on }, set: { want in Task { await change(to: want) } })) {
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

    private func change(to want: Bool) async {
        guard !working, want != on else { return }
        working = true
        defer { working = false }
        on = want
        guard await AppLockSetting.change(to: want, check: controller.check) else {
            on = AppLockSetting.isOn()
            return
        }
        if !want { controller.turnedOff() }
        toast = SettingsToast(text: want ? AppLockWords.on : AppLockWords.off)
    }
}
