import SwiftUI

@main
struct FloorTestNativeApp: App {
    @StateObject private var session = SessionStore()
    var body: some Scene {
        WindowGroup {
            Group {
                if !session.isSignedIn { SignedOutView() }
                else if session.termsNeeded { TermsView() }
                else { MainTabView { FloorView() } }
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
    private let core = SessionCore(api: .shared, store: KeychainStore())

    func restore() async {
        await core.restore()
        await sync()
    }

    func signIn(email: String, password: String, code: String?) async {
        working = true; error = nil
        defer { working = false }
        do {
            try await core.signIn(email: email, password: password, code: code)
            needsCode = false
        } catch FloorTestError.needsCode(let message) {
            needsCode = true
            self.error = message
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
        let ended = await core.signOut()
        isSignedIn = false
        error = ended ? nil : "Signed out on this iPhone. FloorTest couldn't be reached, so the old sign-in ends when it expires."
    }

    private func sync() async { isSignedIn = await core.isSignedIn }
}
