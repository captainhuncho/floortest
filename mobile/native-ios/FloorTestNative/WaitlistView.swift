import SwiftUI

/// The waitlist form's state (#168 slice 2). It lives with the signed-out screens (CreateAccountDrafts), so Back keeps
/// the typed email.
@MainActor
final class WaitlistFlow: ObservableObject {
    @Published var form = WaitlistForm() {
        didSet {
            if form.handle != oldValue.handle { handleIssue = nil }
            if form.link != oldValue.link { linkIssue = nil }
        }
    }
    /// Words under the link-name or link field when that detail wouldn't be taken (board #186).
    @Published var handleIssue: String?
    @Published var linkIssue: String?
    @Published var error: String?
    @Published var working = false
    /// The server's words once the email is on the list.
    @Published var done: String?

    var canSend: Bool { !working && WaitlistEntry.looksValid(form.email) }

    func send() async {
        guard canSend else { return }
        (handleIssue, linkIssue) = WaitlistEntry.detailIssues(form)
        guard handleIssue == nil, linkIssue == nil else { return }
        working = true; error = nil
        defer { working = false }
        do {
            var sent = form
            sent.deviceId = InstallID.current()
            done = try await APIClient.shared.joinWaitlist(sent)
        } catch {
            self.error = WaitlistEntry.message(for: error)
        }
    }
}

/// "Join the waitlist" inside the app (Jessy's spec, 27 Nov), with the website's questions in the website's words (owner,
/// 27 Nov: "1, match the website"). Only the email is required. Done swaps in place to the server's words and never
/// shows the email back, since the server answers the same for everyone.
struct WaitlistView: View {
    @ObservedObject var flow: WaitlistFlow
    let onBack: () -> Void
    let onFinished: () -> Void
    private enum Field: Hashable { case email, name, handle, link }
    @FocusState private var focused: Field?
    @AccessibilityFocusState private var doneFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: flow.done == nil ? onBack : nil)
                if let done = flow.done {
                    finished(done).transition(.opacity)
                } else {
                    form.transition(.opacity)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: flow.done)
        }
        .scrollDismissesKeyboard(.interactively)
        // Scrolls just enough to keep the whole focused box above the keyboard, also in landscape on the smallest phone.
        .onChange(of: focused) { field in
            guard let field else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(field) }
            }
        }
        // The first keyboard can arrive after that scroll (the email field is focused on appear).
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
            guard let field = focused else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(field) }
        }
        .background(Color.boothBlack.ignoresSafeArea())
        .onAppear { if !UIAccessibility.isVoiceOverRunning && flow.done == nil { focused = .email } }
        .onChange(of: flow.error) { error in
            if let error { UIAccessibility.post(notification: .announcement, argument: error) }
        }
        .onChange(of: flow.handleIssue) { issue in
            guard let issue else { return }
            UIAccessibility.post(notification: .announcement, argument: issue)
            focused = .handle
            // The field may already be focused (no scroll from focus), so bring the words into view too.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(Field.handle) }
            }
        }
        .onChange(of: flow.linkIssue) { issue in
            guard let issue else { return }
            UIAccessibility.post(notification: .announcement, argument: issue)
            guard flow.handleIssue == nil else { return }
            focused = .link
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { proxy.scrollTo(Field.link) }
            }
        }
        .onChange(of: flow.done) { done in
            guard done != nil else { return }
            UIAccessibility.post(notification: .announcement, argument: WaitlistEntry.doneTitle)
            doneFocused = true
        }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(WaitlistEntry.title).font(.headline28).foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
            Text(WaitlistEntry.intro)
                .foregroundStyle(Color.mute)
                .fixedSize(horizontal: false, vertical: true)
            FieldBox(label: "Email") {
                TextField("", text: $flow.form.email)
                    .textContentType(.emailAddress).keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .focused($focused, equals: .email).submitLabel(.next)
                    .onSubmit { focused = .name }
                    .accessibilityLabel("Email")
            }
            .id(Field.email)
            FieldBox(label: "Name or artist name") {
                TextField("", text: $flow.form.name)
                    .textContentType(.name).textInputAutocapitalization(.words).autocorrectionDisabled()
                    .focused($focused, equals: .name).submitLabel(.next)
                    .onSubmit { focused = .handle }
                    .accessibilityLabel("Name or artist name")
            }
            .id(Field.name)
            FieldBox(label: "What do you do?") {
                // A Menu around an inline Picker, so the label lines up with the text in the other fields.
                Menu {
                    Picker("What do you do?", selection: $flow.form.role) {
                        Text("Choose one").tag("")
                        ForEach(WaitlistEntry.roles, id: \.self) { Text($0).tag($0) }
                    }
                } label: {
                    HStack(spacing: 8) {
                        Text(flow.form.role.isEmpty ? "Choose one" : flow.form.role)
                            .foregroundStyle(flow.form.role.isEmpty ? Color.faint : Color.bone)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Color.faint)
                    }
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("What do you do?")
                .accessibilityValue(flow.form.role.isEmpty ? "Choose one" : flow.form.role)
            }
            // The words stay with their box, so scrolling to the field shows both above the keyboard.
            VStack(alignment: .leading, spacing: 8) {
                FieldBox(label: "The link you'd like") {
                    HStack(spacing: 0) {
                        Text("\(APIClient.shared.host ?? "floortest.app")/").foregroundStyle(Color.faint)
                            .lineLimit(1).truncationMode(.head)
                            .accessibilityHidden(true)
                        TextField("", text: Binding(get: { flow.form.handle }, set: { flow.form.handle = WaitlistEntry.cleanHandle($0) }))
                            .frame(minWidth: 96)
                            .keyboardType(.asciiCapable).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .focused($focused, equals: .handle).submitLabel(.next)
                            .onSubmit { focused = .link }
                            .accessibilityLabel("The link you'd like")
                    }
                }
                if let issue = flow.handleIssue { issueLine(issue) }
            }
            .id(Field.handle)
            // The words stay with their box, so scrolling to the field shows both above the keyboard.
            VStack(alignment: .leading, spacing: 8) {
                FieldBox(label: "Instagram, SoundCloud or site (optional)") {
                    TextField("", text: $flow.form.link)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($focused, equals: .link).submitLabel(.send)
                        .onSubmit { Task { await flow.send() } }
                        .accessibilityLabel("Instagram, SoundCloud or site, optional")
                }
                if let issue = flow.linkIssue { issueLine(issue) }
            }
            .id(Field.link)
            if let error = flow.error {
                Text(error).font(.footnote).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button { Task { await flow.send() } } label: {
                HStack(spacing: 8) {
                    if flow.working { ProgressView().tint(Color.onLime) }
                    Text(flow.working ? "Sending…" : "Request an invite")
                }
            }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .disabled(!flow.canSend)
        }
        .disabled(flow.working)
    }

    private func issueLine(_ words: String) -> some View {
        Text(words).font(.footnote).foregroundStyle(Color.danger)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func finished(_ words: String) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            Image(systemName: "checkmark.circle").font(.largeTitle).foregroundStyle(Color.cueLimeText)
                .accessibilityHidden(true)
            Text(WaitlistEntry.doneTitle).font(.headline28).foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($doneFocused)
            Text(Self.afterTitle(words))
                .foregroundStyle(Color.mute)
                .fixedSize(horizontal: false, vertical: true)
            Button("Back to the start", action: onFinished)
                .buttonStyle(FloorButtonStyle(prominent: true))
        }
    }

    /// The server says "You're on the list. We'll email you…": the first sentence is already the title.
    static func afterTitle(_ words: String) -> String {
        words.hasPrefix(WaitlistEntry.doneTitle)
            ? String(words.dropFirst(WaitlistEntry.doneTitle.count)).trimmingCharacters(in: .whitespaces)
            : words
    }
}
