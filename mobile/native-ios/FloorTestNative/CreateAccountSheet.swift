import SwiftUI

/// "Create an account" on the start screen (owner, 27 Nov, 1a; "invite sign-up: 1"): an invite signs up inside the app
/// (the website only when the server gives no words), and
/// the waitlist is a form inside the app (#168 slice 2). While the server says sign-up is open, "Create your account"
/// comes first and the waitlist is hidden (owner, 27 Nov: "Sign-up: 1a 2a…").
struct CreateAccountSheet: View {
    /// "Sign in instead" from a sign-up code screen: the sheet closes and sign-in opens with that email.
    var onSignIn: (String) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @AccessibilityFocusState private var titleFocused: Bool
    @StateObject private var waitlist = WaitlistFlow()
    @StateObject private var signup = SignUpFlow()
    @StateObject private var invite = InviteFlow()
    @StateObject private var invited = SignUpFlow()
    @State private var showInvite = false
    @State private var showWaitlist = false
    @State private var showSignUp = false
    /// The start screen's answer, read once when the sheet opens, so the rows never move while it shows.
    @State private var signupOpen = SignupOpen.last
    @State private var detent = PresentationDetent.medium

    var body: some View {
        Group {
            if showInvite {
                InviteSignUp(invite: invite, signup: invited, onBack: { showInvite = false },
                             onWebsite: { openURL(APIClient.shared.websiteURL(.signup)); dismiss() }, onSignIn: signIn)
            } else if showSignUp {
                SignUpView(flow: signup, onBack: { showSignUp = false },
                           onChoices: { showSignUp = false; signupOpen = false; SignupOpen.last = false }, onSignIn: signIn)
            } else if showWaitlist {
                WaitlistView(flow: waitlist, onBack: { showWaitlist = false }, onFinished: { dismiss() })
            } else {
                choices
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .onChange(of: showWaitlist) { shown in
            detent = shown ? .large : .medium
            if !shown { titleFocused = true }
        }
        .onChange(of: showInvite) { shown in
            detent = shown ? .large : .medium
            if !shown { titleFocused = true }
        }
        .onChange(of: showSignUp) { shown in
            detent = shown ? .large : .medium
            if !shown { titleFocused = true }
        }

    }

    private func signIn(_ email: String) {
        dismiss()
        onSignIn(email)
    }

    private var choices: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Create an account")
                    .font(.title3.weight(.bold))
                    .foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($titleFocused)
                Spacer(minLength: 8)
                Button { dismiss() } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }
                .foregroundStyle(Color.mute)
                .accessibilityLabel("Close")
            }
            if signupOpen {
                row("Create your account", icon: "person.crop.circle.badge.plus", trailing: "chevron.right", hint: nil) {
                    showSignUp = true
                }
            }
            row("I have an invite", icon: "envelope.open", trailing: "chevron.right", hint: nil) {
                showInvite = true
            }
            if !signupOpen {
                row("Join the waitlist", icon: "list.bullet", trailing: "chevron.right", hint: nil) {
                    showWaitlist = true
                }
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.boothPanel.ignoresSafeArea())
        .onAppear { titleFocused = true }
    }

    private func row(_ title: String, icon: String, trailing: String, hint: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).foregroundStyle(Color.mute).frame(width: 24)
                Text(title).foregroundStyle(Color.bone)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: trailing).font(.footnote).foregroundStyle(Color.faint)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(Color.boothCard, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.boothLine, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint ?? "")
    }
}
