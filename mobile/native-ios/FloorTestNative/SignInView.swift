import SwiftUI

/// Log in with email and password, laid out like the website's log-in page: email, password with show/hide,
/// "Forgot your password?" and Terms / Privacy (website pages open in Safari). When two-step is on, the authenticator
/// code follows on its own screen (#149). Google sign-in stays off in the app (owner, 15 Nov).
struct SignInView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.openURL) private var openURL
    /// Back to the sign-in choices.
    var onBack: (() -> Void)? = nil
    @State var email = ""; @State var password = ""; @State var code = ""
    @State private var showPassword = false
    @FocusState private var passwordFocused: Bool
    /// The confirm-code screen's state when log-in meets an unconfirmed email (#208); filled from the form.
    @StateObject private var confirm = SignUpFlow()

    var body: some View {
        Group {
            if session.confirmSent != nil {
                SignUpCodeView(flow: confirm, fromSignIn: true, onSignIn: leaveConfirm)
                    .onChange(of: confirm.step) { step in if step == .form { leaveConfirm() } }
            } else if session.needsCode {
                AuthenticatorCodeView(
                    code: $code, error: session.error, working: session.working,
                    onShown: { session.error = nil },
                    onLogIn: { Task { await logIn(humanToken: nil) } }, onBack: leaveCode
                )
            } else {
                form
            }
        }
        // The left-edge swipe does what the screen's own Back does (board #201).
        .edgeSwipeBack {
            if session.confirmSent != nil { leaveConfirm() } else if session.needsCode { leaveCode() } else { onBack?() }
        }
        .onChange(of: session.confirmSent) { sent in
            guard let sent else { return }
            var form = SignUpForm()
            form.email = email
            form.password = password
            confirm.form = form
            confirm.sent = sent
            confirm.code = ""; confirm.codeError = nil; confirm.notice = nil
            confirm.sentAt = Date()
            confirm.step = .code
        }
        .sheet(isPresented: $session.humanCheckShown, onDismiss: humanCheckDismissed) {
            HumanCheckView(url: APIClient.shared.humanCheckURL, apiHost: APIClient.shared.host) { token in
                solvedToken = token
                session.humanCheckShown = false
            } onCancel: {
                session.humanCheckShown = false
            }
        }
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: onBack)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                FieldBox(label: "Email") {
                    TextField("", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityLabel("Email")
                        .submitLabel(.next)
                        .onSubmit { passwordFocused = true }
                }
                VStack(alignment: .trailing, spacing: 4) {
                    FieldBox(label: "Password") {
                        HStack(spacing: 0) {
                            Group {
                                if showPassword {
                                    TextField("", text: $password)
                                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                                } else {
                                    SecureField("", text: $password)
                                }
                            }
                            .textContentType(.password)
                            .focused($passwordFocused)
                            .accessibilityLabel("Password")
                            Button { showPassword.toggle() } label: {
                                Image(systemName: showPassword ? "eye.slash" : "eye").frame(width: 44, height: 44)
                                    // The largest size at which the symbol still fits its 44 pt slot, inside the box.
                                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
                            }
                            .foregroundStyle(Color.mute)
                            .accessibilityLabel(showPassword ? "Hide password" : "Show password")
                        }
                    }
                    link("Forgot your password?", .forgot)
                }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(session.working ? "Logging in…" : "Log in") {
                    Task { await logIn(humanToken: nil) }
                }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(session.working || email.isEmpty || password.isEmpty)
                HStack(spacing: 16) {
                    link("Terms", .terms)
                    link("Privacy", .privacy)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 8)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
    }

    /// Back from the code screen to the form: the code and its message are dropped, email and password kept.
    private func leaveCode() {
        code = ""
        session.error = nil
        session.needsCode = false
    }

    /// Back from the confirm-code screen to the form, email and password kept.
    private func leaveConfirm() {
        session.confirmSent = nil
        session.error = nil
    }

    /// The solved check waits here only until the sheet has closed, then goes on the one retry and is dropped.
    @State private var solvedToken: String?

    private func humanCheckDismissed() {
        guard let token = solvedToken else { return session.humanCheckCancelled() }
        solvedToken = nil
        Task { await logIn(humanToken: token) }
    }

    private func logIn(humanToken: String?) async {
        await session.signIn(
            email: email, password: password,
            code: session.needsCode && !code.isEmpty ? code : nil,
            humanToken: humanToken
        )
    }

    /// A text link to a website page, opened in Safari; green and underlined like every text link (owner, 29 Nov),
    /// 44 pt tall to tap.
    private func link(_ title: String, _ page: APIClient.WebsitePage) -> some View {
        Button { openURL(APIClient.shared.websiteURL(page)) } label: { Text(title).underline() }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color.cueLimeText)
            .frame(minHeight: 44)
    }
}
