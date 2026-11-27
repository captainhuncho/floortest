import SwiftUI

@main
struct FloorTestNativeApp: App {
    @StateObject private var session = SessionStore()
    var body: some Scene {
        WindowGroup {
            Group {
                if !session.isSignedIn { SignedOutView() }
                else if session.termsNeeded { TermsView() }
                else if let greeting = session.welcomeBack {
                    WelcomeBackView(greeting: greeting) { session.welcomeBack = nil }
                }
                else { FloorView() }
            }
                .environmentObject(session)
                .task { await session.restore() }
        }
    }
}

@MainActor
final class SessionStore: ObservableObject {
    @Published private(set) var isSignedIn = false
    /// The server answered 403 termsNeeded: the Terms screen shows until they're ticked.
    @Published var termsNeeded = false
    /// Log in answered needsCode: the authenticator code field shows.
    @Published var needsCode = false
    @Published var error: String?
    @Published var working = false
    /// Log in answered needsHuman: the human check sheet shows (once per Log in tap).
    @Published var humanCheckShown = false
    /// Set only by a cold launch that picked up a saved sign-in; Continue clears it.
    @Published var welcomeBack: WelcomeBack.Greeting?
    /// Bumped by every log-in, so a launch greeting that arrives after one is dropped.
    private var signIns = 0
    private var humanGate = HumanCheckGate()
    private let core = SessionCore(api: .shared, store: KeychainStore())

    func restore() async {
        let started = signIns
        do {
            let greeting = try await WelcomeBack.onLaunch(core, .shared)
            if signIns == started { welcomeBack = greeting }
        } catch {
            termsNeeded = true // onLaunch throws only termsNeeded
        }
        await sync()
    }

    /// `humanToken` is passed only on the one retry after the check; it is used for this call and not kept.
    func signIn(email: String, password: String, code: String?, humanToken: String? = nil) async {
        working = true; error = nil
        defer { working = false }
        if humanToken == nil { humanGate.reset() }
        signIns += 1
        welcomeBack = nil
        do {
            try await core.signIn(email: email, password: password, code: code, humanToken: humanToken)
            needsCode = false
        } catch FloorTestError.needsCode(let message) {
            needsCode = true
            self.error = message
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
        // Like signIn: a fresh sign-in drops any Welcome back the cold launch was still loading.
        signIns += 1
        welcomeBack = nil
        do {
            try await core.adopt(tokens)
            needsCode = false
        } catch { self.error = error.localizedDescription }
        await sync()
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
        if screen == .done { termsNeeded = false }
        return screen
    }

    func signOut() async {
        isSignedIn = false
        termsNeeded = false
        welcomeBack = nil
        let ended = await core.signOut()
        isSignedIn = false
        error = ended ? nil : "Signed out on this iPhone. FloorTest couldn't be reached, so the old sign-in ends when it expires."
    }

    private func sync() async { isSignedIn = await core.isSignedIn }
}
