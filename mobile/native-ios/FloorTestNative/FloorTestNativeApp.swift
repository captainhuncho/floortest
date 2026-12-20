import SwiftUI

@main
struct FloorTestNativeApp: App {
    @UIApplicationDelegateAdaptor(SendWakeDelegate.self) private var wake
    @StateObject private var session = SessionStore()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // The real ask for time after the app leaves the screen (board #144); an invalid id is never handed back.
        BackgroundWork.begin = { name, expired in
            // iOS calls the expiry handler on the main thread, and the time must be handed back before it returns.
            UIApplication.shared.beginBackgroundTask(withName: name) { MainActor.assumeIsolated { expired() } }.rawValue
        }
        BackgroundWork.end = { id in
            let task = UIBackgroundTaskIdentifier(rawValue: id)
            if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
        }
    }

    /// Settings → Theme, kept on this iPhone; System leaves the look to the phone.
    @AppStorage(AppTheme.storageKey) private var theme = AppTheme.system.rawValue
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
                .task { await session.restore() }
                .preferredColorScheme(scheme)
                .onChange(of: scenePhase) { phase in
                    guard phase == .active else { return }
                    SendUploads.shared.sweep()
                    Task { await session.retrySaved() }
                }
        }
        // Face ID lock (board #498): the cover goes up before the app leaves the screen and stays until unlock.
    }

    private var scheme: ColorScheme? {
        switch AppTheme.from(theme) {
        case .night: .dark
        case .day: .light
        case .system: nil
        }
    }
}

/// One screen at a time, chosen only by `session.screen`, with one short cross-fade per move (none with Reduce
/// Motion), so no other screen shows in between.
struct RootView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ObservedObject private var appLock = AppLockController.shared

    var body: some View {
        ZStack {
            switch session.screen {
            case .launching: LaunchView().transition(.opacity)
            case .signedOut: SignedOutView().transition(.opacity)
            case .terms: TermsView().transition(.opacity)
            case .welcomeBack:
                if let greeting = session.welcomeBack {
                    WelcomeBackView(greeting: greeting) { session.welcomeBack = nil }.transition(.opacity)
                }
            case .floor: MainTabView { FloorView() }.transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: session.screen)
        // Until the lock's own window is up, nothing of the app shows on a locked open.
        .overlay { if appLock.lock.covering { Color.boothBlack.ignoresSafeArea().accessibilityHidden(true) } }
        .accessibilityHidden(appLock.lock.covering)
        // A cold launch may report no scene phase change: put the covers up and ask for Face ID from here too.
        .onAppear { appLock.kick() }
    }
}

@MainActor
final class SessionStore: ObservableObject {
    @Published private(set) var isSignedIn = false
    /// The server answered 403 termsNeeded: the Terms screen shows until they're ticked.
    @Published var termsNeeded = false
    /// Log in answered needsCode: the authenticator code field shows.
    @Published var needsCode = false
    /// Log in answered needsVerify: the email isn't confirmed, a code went to it, and the confirm-code screen shows
    /// with the server's words (board #208).
    @Published var confirmSent: String?
    @Published var error: String?
    @Published var working = false
    /// False until the launch has read the Keychain; the launch view shows until then, never the story.
    @Published private(set) var launched = false
    var screen: AppScreen {
        AppScreen.pick(launched: launched, signedIn: isSignedIn, termsNeeded: termsNeeded, welcomeBack: welcomeBack != nil)
    }
    /// Log in answered needsHuman: the human check sheet shows (once per Log in tap).
    @Published var humanCheckShown = false
    /// Set by a sign-in made in the app; Continue clears it.
    @Published var welcomeBack: WelcomeBack.Greeting?
    /// Switch desk (board #472): the desks the person can work on (own first), the one open now, and the message
    /// left when a team desk was lost. `deskEpoch` changes on every switch, so every screen reloads for the new desk.
    @Published private(set) var desks: [Desk] = []
    @Published private(set) var deskEpoch = 0
    @Published var lostDesk: String?
    var currentDesk: Desk? { desks.first { $0.id == DeskChoice.shared.current } }
    var onTeamDesk: Bool { DeskChoice.shared.current != nil }
    /// A sign-in met the Terms first: the greeting is asked for once they're ticked.
    private var greetAfterTerms = false
    /// A sign-in or sign-up screen is open: the saved sign-in is never read again under one. Only `SignedOutView` sets
    /// it, at each move; a sign-in, sign-out or deletion clears it.
    var signInOpen = false
    private var signingIn: Bool { working || signInOpen }
    private var humanGate = HumanCheckGate()
    private let core = SessionCore(api: .shared, store: KeychainStore())

    init() {
        // A send's last step, asked once when its upload ends (board #493), through this sign-in. On a background
        // wake the saved sign-in may not be read yet: it's read first, and nothing signs out from a wake that can't.
        SendUploads.shared.ask = { [weak self] send in
            guard let self else { throw FloorTestError.signedOut }
            if !self.isSignedIn {
                // Read only: a wake never clears the saved sign-in or the open desk. Unread, the send stays
                // "not confirmed" for the Send screen. The same while someone is signing in.
                guard !self.signingIn else { throw FloorTestError.signedOut }
                guard await self.core.loadSaved(clearBroken: false) else { throw FloorTestError.signedOut }
                await self.sync()
            }
            return try await self.access {
                try await APIClient.shared.completeSend(to: send.handle, uploadId: send.uploadId, desk: send.desk, token: $0,
                                                        keepGoing: { send.mayBeAsked() })
            }
        }
    }

    /// Launch: the Keychain decides the first screen (a saved sign-in opens the Floor, otherwise the start screen),
    /// then one refresh runs behind it. Only a refused refresh signs out, back to the start screen.
    func restore() async {
        // The opening crest gets its moment on a cold start; reading the Keychain runs alongside, never after it.
        async let intro: Void = LaunchIntro.hold()
        await core.loadSaved()
        await sync()
        await intro
        launched = true
        await core.refreshSaved()
        await sync()
        if isSignedIn { await loadDesks() }
    }

    /// Back on screen after a launch that couldn't read the saved sign-in: read it again.
    func retrySaved() async {
        guard await core.state.retries(launched: launched, signingIn: signingIn) else { return }
        await core.loadSaved()
        await sync()
        guard isSignedIn else { return }
        await core.refreshSaved()
        await sync()
        if isSignedIn { await loadDesks() }
    }

    /// The desk list, and a check that the desk the app reopened on is still the person's (Safety, 10 Dec). One the
    /// person can't open any more sends them home with the message. Offline keeps things as they are: every desk
    /// request is checked by the server anyway.
    func loadDesks() async { try? await refreshDesks() }

    /// As loadDesks, but says when the list couldn't be read (the switcher shows it).
    func refreshDesks() async throws {
        let signIn = SignInCount.shared.value
        let list = try await access { try await APIClient.shared.desks(token: $0) }
        // An earlier sign-in's list never shows under the next one.
        guard SignInCount.shared.value == signIn else { return }
        desks = list
        if let open = DeskChoice.shared.current, !list.contains(where: { $0.id == open && $0.role != "owner" }) {
            leaveDesk(named: nil)
        }
    }

    /// Opens another desk: everything from the old one goes (pictures, playback), and every screen reloads.
    func switchDesk(to desk: Desk) {
        let own = desk.role == "owner"
        guard (own ? nil : desk.id) != DeskChoice.shared.current else { return }
        DeskChoice.shared.set(own ? nil : desk.id)
        QueueArtLoader.clear()
        SendUploads.shared.deskChanged()
        deskEpoch += 1
    }

    /// The open team desk refused (409 deskGone) or left the list: home, with the message until it's dismissed.
    /// What was being changed isn't applied anywhere; nothing retries on the person's own desk.
    private func leaveDesk(named name: String?) {
        let goneID = DeskChoice.shared.current
        let gone = name ?? currentDesk?.name
        DeskChoice.shared.set(nil)
        QueueArtLoader.clear()
        SendUploads.shared.deskChanged()
        deskEpoch += 1
        lostDesk = gone.map(DeskWords.lost) ?? DeskWords.backHome
        desks.removeAll { $0.id == goneID && $0.role != "owner" }
    }

    /// Signed out, the account is gone, or a new sign-in began: it starts on its own desk with its own list.
    private func forgetDesks() {
        DeskChoice.shared.set(nil)
        desks = []
        lostDesk = nil
    }

    /// `humanToken` is passed only on the one retry after the check; it is used for this call and not kept.
    func signIn(email: String, password: String, code: String?, humanToken: String? = nil) async {
        working = true; error = nil
        defer { working = false }
        if humanToken == nil { humanGate.reset() }
        welcomeBack = nil
        do {
            try await core.signIn(email: email, password: password, code: code, humanToken: humanToken, deviceId: InstallID.current())
            signInOpen = false
            forgetDesks()
            // A new sign-in starts with nothing kept from any earlier one (Safety, board #560).
            DeskCache.shared.wipe()
            needsCode = false
            await greet()
        } catch FloorTestError.needsCode(let message) {
            needsCode = true
            self.error = message
        } catch FloorTestError.needsVerify(let message) {
            confirmSent = message
        } catch FloorTestError.needsHuman {
            if humanGate.offer() { humanCheckShown = true } else { self.error = APIClient.tooManyTriesMessage }
        } catch { self.error = error.localizedDescription }
        await sync()
    }

    /// The sheet closed without a solved check: no retry, just the wait message.
    func humanCheckCancelled() {
        humanCheckShown = false
        error = APIClient.tooManyTriesMessage
    }

    /// Emailed-code sign-in (#151): the flow got tokens from the server; keep them as this phone's sign-in.
    func adopt(_ tokens: AppTokens) async {
        welcomeBack = nil
        do {
            try await core.adopt(tokens)
            signInOpen = false
            forgetDesks()
            DeskCache.shared.wipe()
            needsCode = false
            confirmSent = nil
            await greet()
        } catch { self.error = error.localizedDescription }
        await sync()
    }

    /// Welcome back once after a sign-in made here. When the Terms need ticking they come first, then the greeting.
    private func greet() async {
        defer { Task { await loadDesks() } }
        do {
            welcomeBack = try await WelcomeBack.afterSignIn(core, .shared)
        } catch {
            termsNeeded = true // afterSignIn throws only termsNeeded
            greetAfterTerms = true
        }
    }

    func access<T: Sendable>(_ operation: @Sendable (String) async throws -> T) async throws -> T {
        // The desk the request was made on: a late refusal from a desk already left must not move the person again.
        let deskAtStart = DeskChoice.shared.current
        do {
            let result = try await core.access(operation)
            await sync()
            return result
        } catch FloorTestError.termsNeeded {
            termsNeeded = true
            throw FloorTestError.termsNeeded
        } catch FloorTestError.deskGone {
            if let desk = deskAtStart, DeskChoice.shared.current == desk { leaveDesk(named: nil) }
            throw FloorTestError.deskGone
        } catch {
            await sync()
            throw error
        }
    }

    func loadTerms() async -> TermsScreen { await terms { try await TermsFlow.load(self.core, .shared) } }

    func acceptTerms(hash: String) async -> TermsScreen { await terms { try await TermsFlow.accept(hash: hash, self.core, .shared) } }

    private func terms(_ step: () async throws -> TermsScreen) async -> TermsScreen {
        let screen = (try? await step()) ?? .blocked(TermsFlow.unreadable)
        await sync()
        if screen == .done {
            if greetAfterTerms { greetAfterTerms = false; await greet() }
            termsNeeded = false
        }
        return screen
    }

    /// Settings → Sign-in and security: signs out every other device; this iPhone keeps the new tokens it gets back.
    func signOutOtherDevices(password: String, code: String?) async throws -> Int {
        do {
            let ended = try await core.signOutOtherDevices(password: password, code: code)
            await sync()
            return ended
        } catch {
            await sync()
            throw error
        }
    }

    /// The account was deleted: the server ended every session, so this only forgets the sign-in here (no logout call).
    func accountDeleted() async {
        SignInEnded.fire()
        signInOpen = false
        forgetDesks()
        isSignedIn = false
        termsNeeded = false
        welcomeBack = nil
        greetAfterTerms = false
        await core.endLocally()
        error = nil
    }

    func signOut() async {
        SignInEnded.fire()
        signInOpen = false
        forgetDesks()
        isSignedIn = false
        QueueArtLoader.clear()
        termsNeeded = false
        welcomeBack = nil
        greetAfterTerms = false
        let ended = await core.signOut()
        isSignedIn = false
        error = ended ? nil : "Signed out on this iPhone. FloorTest couldn't be reached, so the old sign-in ends when it expires."
    }

    /// A sign-in that ended here (a refused refresh: the Keychain is already clear) drops everything tied to it; the
    /// Floor stops its player as it goes. No logout call and no retry.
    private func sync() async {
        let wasSignedIn = isSignedIn
        let state = await core.state
        isSignedIn = state == .signedIn
        // A saved sign-in that can't be read right now isn't a sign-out: the desk and the pending send stay.
        // Only when a sign-in has just ended: nothing to stop on a launch that was never signed in.
        if state.ended(wasSignedIn: wasSignedIn) { SignInEnded.fire() }
        if state.forgets {
            forgetDesks()
            QueueArtLoader.clear()
            termsNeeded = false
            welcomeBack = nil
            greetAfterTerms = false
        }
    }
}

/// Until the Keychain has been read: the iOS launch screen's crest, same size and place, so the hand-over is seamless.
/// Then the crest gives one soft spring pop and the name rises in under it (owner, 7 Dec: bigger logo, with an
/// animation). It doesn't spin: the crest is lit from one side and its light would turn with it. With Reduce Motion
/// the crest and name show still, with no hold.
struct LaunchView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var playing = false
    @State private var popped = false

    var body: some View {
        Image("CrestLarge")
            .resizable()
            .frame(width: LaunchIntro.crest.width, height: LaunchIntro.crest.height)
            .scaleEffect(popped && !reduceMotion ? 1.08 : 1, anchor: LaunchIntro.ringCentre)
            .overlay(alignment: .top) {
                Text(verbatim: "FloorTest")
                    .font(.system(size: 30, weight: .bold))
                    .tracking(-0.6)
                    .foregroundStyle(Color.bone)
                    .fixedSize()
                    .opacity(playing ? 1 : 0)
                    .offset(y: LaunchIntro.crest.height + (playing || reduceMotion ? 20 : 32))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("FloorTest")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.boothBlack.ignoresSafeArea())
            .task {
                guard !reduceMotion else { playing = true; return }
                withAnimation(.spring(response: 0.28, dampingFraction: 0.55)) { popped = true }
                try? await Task.sleep(nanoseconds: 160_000_000)
                withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { popped = false; playing = true }
            }
    }
}

enum LaunchIntro {
    /// The crest's own size (public/brand/crest.svg), which is also what the iOS launch screen draws.
    static let crest = CGSize(width: 140, height: 146)
    static let ringCentre = UnitPoint(x: 73.0 / 140.0, y: 80.0 / 146.0)

    /// How long the opening shows at least on a cold start: just the pop (App speed: well under a second). None with
    /// Reduce Motion. It runs alongside reading the Keychain, so a slower read never adds to it.
    static func hold() async {
        guard !UIAccessibility.isReduceMotionEnabled else { return }
        let seconds = 0.6
        try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }
}

/// Background sends (board #493): the pending send is checked at every launch the phone's files can be read at (and each
/// time the app comes on screen), and iOS's wake for a finished upload is
/// handed to `SendUploads`, which calls iOS back once that wake's work is done.
final class SendWakeDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if application.isProtectedDataAvailable { MainActor.assumeIsolated { SendUploads.shared.sweep() } }
        return true
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                      completionHandler: @escaping () -> Void) {
        guard identifier == SendUploads.identifier else { return completionHandler() }
        MainActor.assumeIsolated {
            SendUploads.shared.setWakeDone(completionHandler)
            SendUploads.shared.sweep()
        }
    }
}
