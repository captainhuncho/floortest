import SwiftUI

/// Whether sign-up is open, as last heard from the server; the start screen asks when it appears. Closed until the
/// server says otherwise, so a slow or missing answer shows the invite and waitlist rows.
@MainActor
enum SignupOpen {
    static var last = false

    static func refresh() async { last = await APIClient.shared.signupOpen() }
}

/// The sign-up form's state. It lives with the signed-out screens (CreateAccountDrafts), so Back keeps what was typed
/// (the password too, in memory only); signing in or closing the app drops it all.
@MainActor
final class SignUpFlow: ObservableObject {
    enum Step { case form, code }

    @Published var form = SignUpForm() { didSet { if form != oldValue { serverIssues = [:]; banner = nil } } }
    @Published var step = Step.form
    /// Fields the person has left or tried to send; only these show the website's words.
    @Published var touched: Set<SignUpField> = []
    /// The server's words for one field, shown until that form changes.
    @Published var serverIssues: [SignUpField: String] = [:]
    /// The server's words that belong to no one field, above the button.
    @Published var banner: String?
    @Published var inviteOnly = false
    @Published var working = false
    /// The server's "Check your email…" words after a sign-up.
    @Published var sent = ""
    @Published var code = ""
    @Published var codeError: String?
    /// When the last code was asked for: "Send a new code" waits SignUpEntry.newCodeWait after it.
    @Published var sentAt: Date?
    /// The server's words after a new code was asked for.
    @Published var notice: String?

    func issue(_ field: SignUpField) -> String? {
        serverIssues[field] ?? (touched.contains(field) ? form.issues[field] : nil)
    }

    /// Sends the form. Returns the field to move to when something needs fixing, nil otherwise.
    func submit() async -> SignUpField? {
        touched = Set(SignUpField.allCases)
        let issues = form.issues
        if let first = SignUpField.allCases.first(where: { issues[$0] != nil }) { return first }
        working = true; inviteOnly = false
        defer { working = false }
        var sending = form
        sending.deviceId = InstallID.current()
        do {
            sent = try await APIClient.shared.signUp(sending)
            code = ""; codeError = nil; notice = nil
            sentAt = Date()
            step = .code
            return nil
        } catch {
            let text = WaitlistEntry.message(for: error)
            if let field = SignUpEntry.field(forServerError: text) {
                serverIssues = [field: text]
                return field
            }
            banner = text
            inviteOnly = SignUpEntry.isInviteOnly(text)
            return nil
        }
    }

    /// Checks the emailed code; on success this phone is signed in and the Terms gate and Floor follow.
    func confirm(into session: SessionStore) async {
        working = true; codeError = nil
        defer { working = false }
        do {
            let tokens = try await APIClient.shared.confirmSignUp(email: form.cleaned.email, code: code, deviceId: InstallID.current())
            await session.adopt(tokens)
        } catch {
            codeError = WaitlistEntry.message(for: error)
        }
    }

    /// "Send a new code" (board #207): asks again with the details just typed; the server's words either way.
    func resend(into session: SessionStore) async {
        working = true; codeError = nil; notice = nil
        defer { working = false }
        let c = form.cleaned
        do {
            switch try await APIClient.shared.resendSignUpCode(email: c.email, password: form.password, deviceId: InstallID.current()) {
            case .sent(let words):
                code = ""; sentAt = Date(); notice = words
            case .signedIn(let tokens):
                await session.adopt(tokens)
            }
        } catch {
            codeError = WaitlistEntry.message(for: error)
        }
    }

    func useDifferentEmail() {
        code = ""; codeError = nil; notice = nil
        step = .form
    }
}

/// "Create your account" inside the app (Jessy's spec; owner 27 Nov: "1a 2a 3a 4a 5a 6a"): one scrolling form in the
/// website's words, then the 6-digit code from the email. Shown only while the server says sign-up is open.
struct SignUpView: View {
    @ObservedObject var flow: SignUpFlow
    let onBack: () -> Void
    /// The switch went off while the form was open: back to the page's choices.
    let onChoices: () -> Void
    /// "Sign in instead" on the code screen, with the email typed.
    let onSignIn: (String) -> Void

    var body: some View {
        switch flow.step {
        case .form: SignUpForm_(flow: flow, onBack: onBack, onChoices: onChoices)
        case .code: SignUpCodeView(flow: flow, onSignIn: { onSignIn(flow.form.cleaned.email) })
        }
    }
}

private struct SignUpForm_: View {
    @ObservedObject var flow: SignUpFlow
    let onBack: () -> Void
    let onChoices: () -> Void
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var focused: SignUpField?
    @State private var lastFocused: SignUpField?
    @State private var showPassword = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    BackHeader(onBack: onBack)
                    Text("Create your account").font(.headline28).foregroundStyle(Color.bone)
                        .accessibilityAddTraits(.isHeader)
                    Text("\(SignUpEntry.beta) \(SignUpEntry.intro)").foregroundStyle(Color.mute)
                        .fixedSize(horizontal: false, vertical: true)
                    text(.firstName, "First name", $flow.form.firstName, content: .givenName, caps: .words)
                    text(.lastName, "Surname", $flow.form.lastName, content: .familyName, caps: .words)
                    username
                    if flow.form.invite == nil {
                        text(.email, "Email", $flow.form.email, content: .username, keyboard: .emailAddress)
                    } else {
                        invitedEmail
                    }
                    password
                    agreement.id(SignUpField.agree)
                    optional
                    if let banner = flow.banner { bannerView(banner).id("banner") }
                    Button {
                        Task {
                            focused = nil
                            if let field = await flow.submit() { move(to: field, proxy) }
                            else if let banner = flow.banner {
                                UIAccessibility.post(notification: .announcement, argument: banner)
                                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo("banner") }
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            if flow.working { ProgressView().tint(Color.onPrimary) }
                            Text(flow.working ? "Creating…" : "Create account")
                        }
                    }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(flow.working)
                }
                .disabled(flow.working)
                .padding(.horizontal, 16)
                .padding(.top, 24)
                .padding(.bottom, 24)
                .frame(maxWidth: 440)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color.boothBlack.ignoresSafeArea())
            .onAppear { if !UIAccessibility.isVoiceOverRunning && flow.form.firstName.isEmpty { focused = .firstName } }
            .onChange(of: focused) { field in
                // Leaving a field shows its words; never while typing.
                if let left = lastFocused, left != field { flow.touched.insert(left) }
                lastFocused = field
                guard let field else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(field) }
                }
            }
            // Also after the keyboard changes size, e.g. once iOS's strong-password panel closes over the password field.
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)
                .merge(with: NotificationCenter.default.publisher(for: UIResponder.keyboardDidChangeFrameNotification))) { _ in
                guard let field = focused else { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(field) }
            }
        }
    }

    /// The first field to fix: scroll to it, focus it (unless it's the tick) and read its words.
    private func move(to field: SignUpField, _ proxy: ScrollViewProxy) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(field) }
        if field != .agree { focused = field }
        if let words = flow.issue(field) { UIAccessibility.post(notification: .announcement, argument: words) }
    }

    private func next(after field: SignUpField) -> SignUpField? {
        let order: [SignUpField] = flow.form.invite == nil ? [.firstName, .lastName, .handle, .email, .password]
                                                            : [.firstName, .lastName, .handle, .password]
        guard let i = order.firstIndex(of: field), i + 1 < order.count else { return nil }
        return order[i + 1]
    }

    private func text(_ field: SignUpField, _ label: String, _ value: Binding<String>, content: UITextContentType,
                      caps: TextInputAutocapitalization = .never, keyboard: UIKeyboardType = .default) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldBox(label: label) {
                TextField("", text: value)
                    .textContentType(content).keyboardType(keyboard)
                    .textInputAutocapitalization(caps).autocorrectionDisabled()
                    .focused($focused, equals: field).submitLabel(.next)
                    .onSubmit { focused = next(after: field) }
                    .accessibilityLabel(label)
                    .accessibilityValue(flow.issue(field).map { "\(value.wrappedValue), \($0)" } ?? value.wrappedValue)
            }
            issueLine(field)
        }
        .id(field)
    }

    private var username: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldBox(label: "Username") {
                TextField("", text: Binding(get: { flow.form.handle }, set: { flow.form.handle = SignUpEntry.cleanHandle($0) }))
                    .keyboardType(.asciiCapable).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .focused($focused, equals: .handle).submitLabel(.next)
                    .onSubmit { focused = .email }
                    .accessibilityLabel("Username")
            }
            issueLine(.handle)
            Text("Senders use this link to send you music.").font(.footnote).foregroundStyle(Color.faint)
                .fixedSize(horizontal: false, vertical: true)
            if !flow.form.handle.isEmpty {
                Text("\(APIClient.shared.host ?? "floortest.app")/\(flow.form.handle)")
                    .font(.footnote.monospaced()).foregroundStyle(Color.mute)
                    .lineLimit(1).truncationMode(.head)
            }
        }
        .id(SignUpField.handle)
    }

    /// An invite belongs to one email, so it shows as text; Back changes it on the invite screen.
    private var invitedEmail: some View {
        VStack(alignment: .leading, spacing: 6) {
            Eyebrow("Email")
            Text(flow.form.email).foregroundStyle(Color.bone)
                .lineLimit(1).truncationMode(.middle)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .id(SignUpField.email)
    }

    private var password: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldBox(label: "Password") {
                HStack(spacing: 0) {
                    Group {
                        if showPassword {
                            TextField("", text: $flow.form.password)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                        } else {
                            SecureField("", text: $flow.form.password)
                        }
                    }
                    .textContentType(.newPassword)
                    .focused($focused, equals: .password).submitLabel(.done)
                    .onSubmit { focused = nil }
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
            issueLine(.password)
            Text("At least 8 characters.").font(.footnote).foregroundStyle(Color.faint)
        }
        .id(SignUpField.password)
    }

    private var agreement: some View {
        let terms = APIClient.shared.websiteURL(.terms).absoluteString
        let privacy = APIClient.shared.websiteURL(.privacy).absoluteString
        let words = SignUpEntry.agreement
            .replacingOccurrences(of: "the Terms,", with: "the [Terms](\(terms)),")
            .replacingOccurrences(of: "the Privacy Policy.", with: "the [Privacy Policy](\(privacy)).")
        return VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: $flow.form.agree) {
                Text(.init(words)).font(.footnote).foregroundStyle(Color.mute).tint(Color.cueLimeText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .toggleStyle(TickStyle())
            issueLine(.agree)
        }
    }

    private var optional: some View {
        VStack(alignment: .leading, spacing: 4) {
            Eyebrow("Optional")
            Toggle(isOn: $flow.form.updates) {
                Text(SignUpEntry.updates).font(.footnote).foregroundStyle(Color.mute).fixedSize(horizontal: false, vertical: true)
            }
            .toggleStyle(TickStyle())
            Toggle(isOn: $flow.form.offers) {
                Text(SignUpEntry.offers).font(.footnote).foregroundStyle(Color.mute).fixedSize(horizontal: false, vertical: true)
            }
            .toggleStyle(TickStyle())
        }
    }

    @ViewBuilder private func issueLine(_ field: SignUpField) -> some View {
        if let words = flow.issue(field) {
            Label(words, systemImage: "exclamationmark.circle")
                .font(.footnote).foregroundStyle(Color.danger)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(field != .agree) // the field itself reads the words
        }
    }

    private func bannerView(_ words: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(words, systemImage: "exclamationmark.circle")
                .font(.footnote).foregroundStyle(Color.danger)
                .fixedSize(horizontal: false, vertical: true)
            if flow.inviteOnly {
                Button("Back", action: onChoices)
                    .font(.footnote.weight(.semibold)).foregroundStyle(Color.cueLimeText)
                    .frame(minHeight: 44)
            }
        }
    }
}

/// Step 2: the code from the email. The words are the server's, and the email is shown as typed: no "we sent a code
/// to…", since an email that already has an account gets the same answer and no code.
struct SignUpCodeView: View {
    @EnvironmentObject var session: SessionStore
    @ObservedObject var flow: SignUpFlow
    /// Opened from log-in (#208): the way out goes back to log-in, and the hint about it is left out.
    var fromSignIn = false
    let onSignIn: () -> Void
    @FocusState private var fieldFocused: Bool
    @AccessibilityFocusState private var titleFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: { flow.useDifferentEmail() })
                Text("Check your email").font(.headline28).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($titleFocused)
                VStack(alignment: .leading, spacing: 4) {
                    Text(flow.sent).foregroundStyle(Color.mute).fixedSize(horizontal: false, vertical: true)
                    Text(flow.form.cleaned.email).font(.footnote.monospaced()).foregroundStyle(Color.mute)
                        .lineLimit(1).truncationMode(.middle)
                }
                FieldBox(label: "Code") {
                    TextField("", text: $flow.code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .modifier(CodeFieldFont())
                        .focused($fieldFocused)
                        .accessibilityLabel("Code")
                        .onChange(of: flow.code) { new in
                            let cleaned = AuthenticatorCode.clean(new)
                            if cleaned != new { flow.code = cleaned }
                        }
                }
                if let error = flow.codeError {
                    Text(error).font(.footnote).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
                } else if let notice = flow.notice {
                    Text(notice).font(.footnote).foregroundStyle(Color.mute).fixedSize(horizontal: false, vertical: true)
                }
                Button(flow.working ? "Confirming…" : "Confirm email") { Task { await flow.confirm(into: session) } }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(flow.working || !AuthenticatorCode.isComplete(flow.code))
                resend
                Button(fromSignIn ? "Back to log in" : "Sign in instead", action: onSignIn)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.cueLimeText)
                    .frame(minHeight: 44)
                if !fromSignIn {
                    Button("Use a different email") { flow.useDifferentEmail() }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.mute)
                        .frame(minHeight: 44)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
        .onAppear {
            if UIAccessibility.isVoiceOverRunning { titleFocused = true } else { fieldFocused = true }
        }
        .onChange(of: flow.codeError) { error in
            guard let error else { return }
            UIAccessibility.post(notification: .announcement, argument: error)
            fieldFocused = true
        }
        .onChange(of: flow.notice) { notice in
            if let notice { UIAccessibility.post(notification: .announcement, argument: notice) }
        }
    }

    /// Counts down once a second; the button wakes when the last code has run out, as no new one is sent before.
    private var resend: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let left = flow.sentAt.map { SignUpEntry.newCodeSecondsLeft(sentAt: $0, now: context.date) } ?? 0
            Button(left > 0 ? "Send a new code in \(SignUpEntry.clock(left))" : "Send a new code") {
                Task { await flow.resend(into: session) }
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(left > 0 ? Color.faint : Color.cueLimeText)
            .frame(minHeight: 44)
            .disabled(left > 0 || flow.working)
            if !fromSignIn && SignUpEntry.showsNoEmailHint(secondsLeft: left) {
                Text(SignUpEntry.noEmailHint).font(.footnote).foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
