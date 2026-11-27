import SwiftUI

/// Two-step sign-in (#149): after the password, when the server asks for it, the 6-digit authenticator code on its
/// own screen, or a recovery code for someone without their phone. The server's wording for a wrong code shows under the field and is read out by VoiceOver.
struct AuthenticatorCodeView: View {
    @EnvironmentObject var session: SessionStore
    @Binding var code: String
    let onLogIn: () -> Void
    let onBack: () -> Void
    @FocusState private var fieldFocused: Bool
    @State private var recovery = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: onBack)
                Text("Enter your code").font(.headline28).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Text(recovery ? "Type one of the recovery codes you saved when you turned on two-step."
                              : "Open your authenticator app and type the 6-digit code.")
                    .foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
                FieldBox(label: recovery ? "Recovery code" : "Authenticator code") {
                    TextField("", text: $code)
                        .keyboardType(recovery ? .asciiCapable : .numberPad)
                        .textContentType(recovery ? nil : .oneTimeCode)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(size: 16, design: .monospaced))
                        .focused($fieldFocused)
                        .onChange(of: code) { new in
                            let cleaned = AuthenticatorCode.clean(new, recovery: recovery)
                            if cleaned != new { code = cleaned }
                        }
                }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(session.working ? "Logging in…" : "Log in", action: onLogIn)
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(session.working || !AuthenticatorCode.isComplete(code, recovery: recovery))
                Button(recovery ? "Use your authenticator app" : "Use a recovery code") {
                    recovery.toggle()
                    code = ""
                    session.error = nil
                    fieldFocused = true
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.cueLimeText)
                .frame(minHeight: 44)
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
            // The server's first answer only asks for the code, which this screen already says.
            session.error = nil
            fieldFocused = true
        }
        .onChange(of: session.error) { error in
            guard let error else { return }
            UIAccessibility.post(notification: .announcement, argument: error)
            fieldFocused = true
        }
    }
}
