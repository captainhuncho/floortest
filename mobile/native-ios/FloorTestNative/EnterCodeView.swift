import SwiftUI

/// Step 2 of emailed-code sign-in: the 6-digit code from the inbox. "Send a new code" waits 30 seconds after each
/// send; "Use a different email" goes back. The server's wording for a wrong or expired code shows under the field.
struct EnterCodeView: View {
    @EnvironmentObject var session: SessionStore
    @ObservedObject var flow: EmailCodeFlow
    @FocusState private var fieldFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: { flow.useDifferentEmail() })
                Text("Check your email").font(.headline28).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Text("We sent a 6-digit code to \(flow.email.trimmingCharacters(in: .whitespaces)).")
                    .foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
                FieldBox(label: "Code") {
                    TextField("", text: $flow.code)
                        .keyboardType(.numberPad)
                        .textContentType(.oneTimeCode)
                        .font(.system(size: 16, design: .monospaced))
                        .focused($fieldFocused)
                        .accessibilityLabel("Code")
                        .onChange(of: flow.code) { new in
                            let cleaned = AuthenticatorCode.clean(new)
                            if cleaned != new { flow.code = cleaned }
                        }
                }
                if let error = flow.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(flow.working ? "Logging in…" : "Log in") { Task { await flow.verify(into: session) } }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(flow.working || !AuthenticatorCode.isComplete(flow.code))
                VStack(alignment: .leading, spacing: 0) {
                    resend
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
        .onAppear { fieldFocused = true }
        .onChange(of: flow.error) { error in
            guard let error else { return }
            UIAccessibility.post(notification: .announcement, argument: error)
            fieldFocused = true
        }
    }

    /// Counts down once a second; the button wakes when the wait is over.
    private var resend: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let left = flow.sentAt.map { CodeResend.secondsLeft(sentAt: $0, now: context.date) } ?? 0
            Button(left > 0 ? "Send a new code in \(left) s" : "Send a new code") { Task { await flow.send() } }
                .font(.footnote.weight(.semibold))
                .foregroundStyle(left > 0 || flow.working ? Color.faint : Color.cueLimeText)
                .frame(minHeight: 44)
                .disabled(left > 0 || flow.working)
        }
    }
}
