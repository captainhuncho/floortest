import SwiftUI

/// Emailed-code sign-in (#151): the email, then the 6-digit code from the inbox, then the authenticator code when
/// two-step is on. The server answers the same whether or not the email has an account.
@MainActor
final class EmailCodeFlow: ObservableObject {
    enum Step { case email, code, authenticator }

    @Published var step = Step.email
    @Published var email = ""
    @Published var code = ""
    @Published var error: String?
    @Published var working = false
    @Published var sentAt: Date?
    @Published var humanCheckShown = false
    private var pass: String?
    private var ticket: String?
    private var humanGate = HumanCheckGate()

    static let tooManyCodesMessage = "Too many codes asked for. Wait a few minutes, then try again."

    var emailLooksValid: Bool {
        let parts = email.trimmingCharacters(in: .whitespaces).split(separator: "@", omittingEmptySubsequences: false)
        return parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".") && !email.contains(" ")
    }

    /// Asks the server to email a code. `humanToken` is passed only on the one retry after the check.
    func send(humanToken: String? = nil) async {
        working = true; error = nil
        defer { working = false }
        if humanToken == nil { humanGate.reset() }
        do {
            let address = email.trimmingCharacters(in: .whitespaces)
            pass = try await APIClient.shared.requestLoginCode(email: address, deviceId: InstallID.current(), humanToken: humanToken)
            sentAt = Date()
            code = ""
            step = .code
        } catch FloorTestError.needsHuman {
            if humanGate.offer() { humanCheckShown = true } else { error = Self.tooManyCodesMessage }
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Checks the emailed code (or, after it, the authenticator code) and signs this phone in.
    func verify(into session: SessionStore) async {
        working = true; error = nil
        defer { working = false }
        do {
            let tokens: AppTokens
            if step == .authenticator, let ticket {
                tokens = try await APIClient.shared.verifyLoginTicket(ticket, code: code)
            } else {
                let address = email.trimmingCharacters(in: .whitespaces)
                tokens = try await APIClient.shared.verifyLoginCode(email: address, deviceId: InstallID.current(), pass: pass ?? "", code: code)
            }
            await session.adopt(tokens)
        } catch FloorTestError.needsTicketCode(_, let ticket) {
            self.ticket = ticket
            code = ""
            step = .authenticator
        } catch {
            self.error = error.localizedDescription
        }
    }

    func humanCheckCancelled() {
        humanCheckShown = false
        error = Self.tooManyCodesMessage
    }

    /// Back to the email field; the code, pass and ticket are dropped.
    func useDifferentEmail() {
        code = ""; pass = nil; ticket = nil; sentAt = nil; error = nil
        step = .email
    }
}

/// The emailed-code screens in order, with the human check over whichever asked for it.
struct EmailCodeSignIn: View {
    @EnvironmentObject var session: SessionStore
    @StateObject private var flow = EmailCodeFlow()
    let onBack: () -> Void
    /// Starts filled in after "Sign in instead" on a sign-up code screen.
    var email = ""
    @State private var solvedToken: String?

    var body: some View {
        Group {
            switch flow.step {
            case .email: EmailCodeEntryView(flow: flow, onBack: onBack)
            case .code: EnterCodeView(flow: flow)
            case .authenticator:
                AuthenticatorCodeView(
                    code: $flow.code, error: flow.error, working: flow.working,
                    onShown: { flow.error = nil },
                    onLogIn: { Task { await flow.verify(into: session) } },
                    onBack: { flow.useDifferentEmail() }
                )
            }
        }
        // The left-edge swipe does what the screen's own Back does (board #201).
        .edgeSwipeBack { if flow.step == .email { onBack() } else { flow.useDifferentEmail() } }
        .marksSignIn(session)
        .sheet(isPresented: $flow.humanCheckShown, onDismiss: humanCheckDismissed) {
            HumanCheckView(url: APIClient.shared.humanCheckURL, apiHost: APIClient.shared.host) { token in
                solvedToken = token
                flow.humanCheckShown = false
            } onCancel: {
                flow.humanCheckShown = false
            }
        }
        .onAppear { if flow.email.isEmpty { flow.email = email } }
    }

    /// The solved check goes on the one retry and is dropped.
    private func humanCheckDismissed() {
        guard let token = solvedToken else { return flow.humanCheckCancelled() }
        solvedToken = nil
        Task { await flow.send(humanToken: token) }
    }
}

/// Step 1: the email to send the code to.
struct EmailCodeEntryView: View {
    @ObservedObject var flow: EmailCodeFlow
    let onBack: () -> Void
    @FocusState private var fieldFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: onBack)
                Text("Email me a code").font(.headline28).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Text("We'll send a 6-digit code to the email you signed up with.")
                    .foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
                FieldBox(label: "Email") {
                    TextField("", text: $flow.email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($fieldFocused)
                        .submitLabel(.send)
                        .onSubmit { if flow.emailLooksValid { Task { await flow.send() } } }
                }
                if let error = flow.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(flow.working ? "Sending…" : "Email me a code") { Task { await flow.send() } }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(flow.working || !flow.emailLooksValid)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
        .onAppear { fieldFocused = true }
        .onChange(of: flow.error) { error in
            if let error { UIAccessibility.post(notification: .announcement, argument: error) }
        }
    }
}
