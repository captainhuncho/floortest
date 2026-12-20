import SwiftUI

/// The forms behind "Create an account", held by the signed-out screens rather than the page, so typed details survive
/// going back to the start screen and coming in again.
@MainActor
final class CreateAccountDrafts: ObservableObject {
    let waitlist = WaitlistFlow()
    let signup = SignUpFlow()
    let invite = InviteFlow()
    let invited = SignUpFlow()

    /// Clears both sign-up passwords; the other typed details stay.
    func forgetPasswords() {
        signup.form.password = ""
        invited.form.password = ""
    }
}

/// "Create an account" as a full page (owner, 28 Nov: "Full page, not a sheet"): back, the crest, a heading and one
/// line, then the ways in as buttons at the bottom. An invite signs up inside the app (the website only when the server
/// gives no words) and the waitlist is a form inside the app. While the server says sign-up is open, "Create your
/// account" comes first and the waitlist is hidden (owner, 27 Nov: "Sign-up: 1a 2a…").
struct CreateAccountPage: View {
    @ObservedObject var drafts: CreateAccountDrafts
    let onBack: () -> Void
    /// "Sign in instead" from a sign-up code screen: sign-in opens with that email.
    let onSignIn: (String) -> Void
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @AccessibilityFocusState private var titleFocused: Bool
    @State private var step = CreateAccountStep.choices
    /// The start screen's answer, read once when the page opens, so the buttons never move while it shows.
    @State private var signupOpen = SignupOpen.last

    var body: some View {
        Group {
            switch step {
            case .invite:
                InviteSignUp(invite: drafts.invite, signup: drafts.invited, onBack: back,
                             onWebsite: { openURL(APIClient.shared.websiteURL(.signup)) }, onSignIn: onSignIn)
            case .signUp:
                SignUpView(flow: drafts.signup, onBack: back,
                           onChoices: { back(); signupOpen = false; SignupOpen.last = false }, onSignIn: onSignIn)
            case .waitlist:
                WaitlistView(flow: drafts.waitlist, onBack: back, onFinished: onBack)
            case .choices:
                choices
            }
        }
        .edgeSwipeBack(back)
        .onChange(of: step) { step in if step == .choices { titleFocused = true } }
    }

    /// Back one level, as the visible Back does: a code screen to its form, the invite's form to the invite, a form to
    /// the choices, the choices to the start screen.
    private func back() {
        if step == .signUp, drafts.signup.step == .code { return drafts.signup.useDifferentEmail() }
        if step == .invite, drafts.invite.accepted {
            if drafts.invited.step == .code { return drafts.invited.useDifferentEmail() }
            drafts.invite.accepted = false
            return
        }
        if let previous = step.back {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { step = previous }
        } else {
            onBack()
        }
    }

    private var choices: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 20) {
                    BackHeader(onBack: onBack, showsLogo: false)
                    Image("Crest").resizable().frame(width: 64, height: 64).accessibilityHidden(true)
                    Text("Create an account").font(.headline28).foregroundStyle(Color.bone)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($titleFocused)
                    Text(signupOpen ? WelcomeStory.end.line : "FloorTest is invite-only during the beta.")
                        .foregroundStyle(Color.mute)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    // At the accessibility sizes pinned buttons would cover the line above, so they scroll with the page.
                    if typeSize.isAccessibilitySize { waysIn.padding(.bottom, 24) }
                }
                .padding(.top, 24)
            }
            if !typeSize.isAccessibilitySize { waysIn.padding(.top, 12) }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, typeSize.isAccessibilitySize ? 0 : 24)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity)
        .background(Color.boothBlack.ignoresSafeArea())
        .onAppear { titleFocused = true }
    }

    private var waysIn: some View {
        VStack(spacing: 12) {
            if signupOpen {
                choice("Create your account", icon: "person.crop.circle.badge.plus", prominent: true) { step = .signUp }
                choice("I have an invite", icon: "envelope.open", prominent: false) { step = .invite }
            } else {
                choice("I have an invite", icon: "envelope.open", prominent: true) { step = .invite }
                choice("Join the waitlist", icon: "list.bullet", prominent: false) { step = .waitlist }
            }
        }
    }

    private func choice(_ title: String, icon: String, prominent: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(title, systemImage: icon) }
            .buttonStyle(FloorButtonStyle(prominent: prominent))
    }
}

extension View {
    /// Back by swiping in from the left edge, as iOS pages do. Only a mostly sideways drag that starts at the edge
    /// counts, so scrolling, text selection and the fields' own gestures are left alone.
    func edgeSwipeBack(_ back: @escaping () -> Void) -> some View {
        simultaneousGesture(
            DragGesture(minimumDistance: 20, coordinateSpace: .global).onEnded { drag in
                if EdgeSwipe.isBack(startX: drag.startLocation.x, dx: drag.translation.width, dy: drag.translation.height) { back() }
            }
        )
    }
}
