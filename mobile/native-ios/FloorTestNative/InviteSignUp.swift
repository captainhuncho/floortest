import SwiftUI

/// "I have an invite" inside the app (owner, 27 Nov: "invite sign-up: 1"): the code and the email it went to, checked
/// first, then the sign-up form with that email fixed and the code sent along. The website opens only when the server
/// gives no words of its own.
@MainActor
final class InviteFlow: ObservableObject {
    @Published var code = "" { didSet { if code != oldValue { error = nil; serverDown = false } } }
    @Published var email = "" { didSet { if email != oldValue { error = nil; serverDown = false } } }
    @Published var working = false
    @Published var error: String?
    /// The check failed without the server's words: offer the website.
    @Published var serverDown = false
    /// The code belongs to the email: the sign-up form shows.
    @Published var accepted = false

    var canCheck: Bool { !working && InviteEntry.looksValid(code) && WaitlistEntry.looksValid(email) }

    func check(into signup: SignUpFlow) async {
        guard canCheck else { return }
        working = true; error = nil; serverDown = false
        defer { working = false }
        do {
            try await APIClient.shared.checkInvite(code, email: email, deviceId: InstallID.current())
            var form = signup.form
            form.email = email.trimmingCharacters(in: .whitespacesAndNewlines)
            form.invite = InviteEntry.cleanCode(code)
            signup.form = form
            accepted = true
        } catch {
            if InviteEntry.serverFailed(error) { serverDown = true; self.error = InviteEntry.serverDown }
            else { self.error = WaitlistEntry.message(for: error) }
        }
    }
}

struct InviteSignUp: View {
    @ObservedObject var invite: InviteFlow
    @ObservedObject var signup: SignUpFlow
    let onBack: () -> Void
    let onWebsite: () -> Void
    let onSignIn: (String) -> Void

    var body: some View {
        if invite.accepted {
            SignUpView(flow: signup, onBack: { invite.accepted = false }, onChoices: onBack, onSignIn: onSignIn)
        } else {
            InviteStartView(invite: invite, signup: signup, onBack: onBack, onWebsite: onWebsite)
        }
    }
}

private struct InviteStartView: View {
    @ObservedObject var invite: InviteFlow
    @ObservedObject var signup: SignUpFlow
    let onBack: () -> Void
    let onWebsite: () -> Void
    private enum Field: Hashable { case code, email }
    @FocusState private var focused: Field?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: onBack)
                Text(InviteEntry.title).font(.headline28).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Text(InviteEntry.intro).foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
                FieldBox(label: "Invite code") {
                    TextField("", text: $invite.code)
                        .keyboardType(.asciiCapable).textInputAutocapitalization(.characters).autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))
                        .focused($focused, equals: .code).submitLabel(.next)
                        .onSubmit { focused = .email }
                        .accessibilityLabel("Invite code")
                }
                FieldBox(label: "Email") {
                    TextField("", text: $invite.email)
                        .textContentType(.emailAddress).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($focused, equals: .email).submitLabel(.continue)
                        .onSubmit { Task { await invite.check(into: signup) } }
                        .accessibilityLabel("Email")
                }
                if let error = invite.error {
                    Label(error, systemImage: "exclamationmark.circle")
                        .font(.footnote).foregroundStyle(Color.danger)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if invite.serverDown {
                    Button(InviteEntry.openWebsite, action: onWebsite)
                        .buttonStyle(FloorButtonStyle(prominent: false))
                        .accessibilityHint("Opens in Safari")
                }
                Button { Task { await invite.check(into: signup) } } label: {
                    HStack(spacing: 8) {
                        if invite.working { ProgressView().tint(Color.onPrimary) }
                        Text(invite.working ? "Checking…" : "Continue")
                    }
                }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(!invite.canCheck)
            }
            .disabled(invite.working)
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
        .onAppear { if !UIAccessibility.isVoiceOverRunning && invite.code.isEmpty { focused = .code } }
        .onChange(of: invite.error) { error in
            if let error { UIAccessibility.post(notification: .announcement, argument: error) }
        }
    }
}
