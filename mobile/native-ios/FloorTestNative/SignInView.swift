import SwiftUI

/// Log in, laid out like the website's log-in page: crest and Beta tag, email, password with show/hide,
/// "Forgot your password?", the authenticator code only once the server asks for it, "Have an invite? Sign up",
/// and Terms / Privacy. Website pages open in Safari. Google sign-in stays off in the app (owner, 15 Nov).
struct SignInView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.openURL) private var openURL
    /// Back to the welcome story (signed-out start).
    var onBack: (() -> Void)? = nil
    @State var email = ""; @State var password = ""; @State var code = ""
    @State private var showPassword = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // Back gets its own 44 pt slot (mirrored on the right) so it never sits on the logo.
                HStack(spacing: 0) {
                    Group {
                        if let onBack {
                            Button(action: onBack) {
                                Image(systemName: "chevron.left").frame(width: 44, height: 44)
                            }
                            .foregroundStyle(Color.mute)
                            .accessibilityLabel("Back")
                        } else {
                            Color.clear
                        }
                    }
                    .frame(width: 44, height: 44)
                    Spacer(minLength: 8)
                    Logo()
                    Spacer(minLength: 8)
                    Color.clear.frame(width: 44, height: 44)
                }
                .padding(.bottom, 32)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                FieldBox(label: "Email") {
                    TextField("", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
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
                            Button { showPassword.toggle() } label: {
                                Image(systemName: showPassword ? "eye.slash" : "eye").frame(width: 44, height: 44)
                            }
                            .foregroundStyle(Color.mute)
                            .accessibilityLabel(showPassword ? "Hide password" : "Show password")
                        }
                    }
                    link("Forgot your password?", .forgot)
                }
                if session.needsCode {
                    FieldBox(label: "Authenticator code") {
                        TextField("", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                    }
                }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(session.working ? "Logging in…" : "Log in") {
                    Task { await logIn(humanToken: nil) }
                }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(session.working || email.isEmpty || password.isEmpty)
                HStack(spacing: 4) {
                    Text("Have an invite?").foregroundStyle(Color.faint)
                    link("Sign up", .signup)
                }
                .font(.footnote)
                .frame(maxWidth: .infinity)
                HStack(spacing: 16) {
                    link("Terms", .terms, color: .mute)
                    link("Privacy", .privacy, color: .mute)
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
        .sheet(isPresented: $session.humanCheckShown, onDismiss: humanCheckDismissed) {
            HumanCheckView(url: APIClient.shared.humanCheckURL, apiHost: APIClient.shared.host) { token in
                solvedToken = token
                session.humanCheckShown = false
            } onCancel: {
                session.humanCheckShown = false
            }
        }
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

    /// A text link to a website page, opened in Safari; 44 pt tall to tap.
    private func link(_ title: String, _ page: APIClient.WebsitePage, color: Color = .cueLimeText) -> some View {
        Button(title) { openURL(APIClient.shared.websiteURL(page)) }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(color)
            .frame(minHeight: 44)
    }
}
