import SwiftUI

@main
struct FloorTestNativeApp: App {
    @StateObject private var session = SessionStore()
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
                .task { await session.restore() }
        }
    }
}

/// One screen at a time, chosen only by `session.screen`, with one short cross-fade per move (none with Reduce
/// Motion), so no other screen shows in between.
struct RootView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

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
    /// A sign-in met the Terms first: the greeting is asked for once they're ticked.
    private var greetAfterTerms = false
    private var humanGate = HumanCheckGate()
    private let core = SessionCore(api: .shared, store: KeychainStore())

    /// Launch: the Keychain decides the first screen (a saved sign-in opens the Floor, otherwise the start screen),
    /// then one refresh runs behind it. Only a refused refresh signs out, back to the start screen.
    func restore() async {
        await core.loadSaved()
        await sync()
        launched = true
        await core.refreshSaved()
        await sync()
    }

    /// `humanToken` is passed only on the one retry after the check; it is used for this call and not kept.
    func signIn(email: String, password: String, code: String?, humanToken: String? = nil) async {
        working = true; error = nil
        defer { working = false }
        if humanToken == nil { humanGate.reset() }
        welcomeBack = nil
        do {
            try await core.signIn(email: email, password: password, code: code, humanToken: humanToken, deviceId: InstallID.current())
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
            needsCode = false
            confirmSent = nil
            await greet()
        } catch { self.error = error.localizedDescription }
        await sync()
    }

    /// Welcome back once after a sign-in made here. When the Terms need ticking they come first, then the greeting.
    private func greet() async {
        do {
            welcomeBack = try await WelcomeBack.afterSignIn(core, .shared)
        } catch {
            termsNeeded = true // afterSignIn throws only termsNeeded
            greetAfterTerms = true
        }
    }

    func access<T: Sendable>(_ operation: @Sendable (String) async throws -> T) async throws -> T {
        do {
            let result = try await core.access(operation)
            await sync()
            return result
        } catch FloorTestError.termsNeeded {
            termsNeeded = true
            throw FloorTestError.termsNeeded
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

    /// The account was deleted: the server ended every session, so this only forgets the sign-in here (no logout call).
    func accountDeleted() async {
        isSignedIn = false
        termsNeeded = false
        welcomeBack = nil
        greetAfterTerms = false
        await core.endLocally()
        error = nil
    }

    func signOut() async {
        isSignedIn = false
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
        isSignedIn = await core.isSignedIn
        if !isSignedIn {
            termsNeeded = false
            welcomeBack = nil
            greetAfterTerms = false
        }
    }
}

/// Until the Keychain has been read: the iOS launch screen's look (the crest on the page colour, both themes), so the
/// hand-over from the launch screen is seamless and the story never flashes up for someone already signed in.
struct LaunchView: View {
    var body: some View {
        Image("Crest")
            .accessibilityHidden(true)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.boothBlack.ignoresSafeArea())
    }
}
