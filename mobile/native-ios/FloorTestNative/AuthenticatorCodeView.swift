import SwiftUI

/// Two-step sign-in (#149): after the password, when the server asks for it, the 6-digit authenticator code on its
/// own screen, or a recovery code for someone without their phone; also after an emailed code. The server's wording
/// for a wrong code shows under the field and is read out by VoiceOver.
struct AuthenticatorCodeView: View {
    @Binding var code: String
    let error: String?
    let working: Bool
    /// Clears the server's first answer, which only asks for the code that this screen already asks for.
    let onShown: () -> Void
    let onLogIn: () -> Void
    let onBack: () -> Void
    @FocusState private var fieldFocused: Bool
    @State private var recovery = false
    /// The field is let go and taken up again, for the keyboard that fits its new kind.
    @State private var refocus = false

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
                        .modifier(CodeFieldFont())
                        // A recovery code is 11 characters: one size down, all of it fits a 375 pt phone.
                        .dynamicTypeSize(...(recovery ? DynamicTypeSize.accessibility4 : .accessibility5))
                        .focused($fieldFocused)
                        .onChange(of: code) { new in
                            let cleaned = AuthenticatorCode.clean(new, recovery: recovery)
                            if cleaned != new { code = cleaned }
                        }
                }
                if let error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(working ? "Logging in…" : "Log in", action: onLogIn)
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(working || !AuthenticatorCode.isComplete(code, recovery: recovery))
                Button(recovery ? "Use your authenticator app" : "Use a recovery code") {
                    recovery.toggle()
                    code = ""
                    onShown()
                    if fieldFocused {
                        refocus = true
                        fieldFocused = false
                    } else {
                        fieldFocused = true
                    }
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
            onShown()
            fieldFocused = true
        }
        .onChange(of: fieldFocused) { focused in
            guard refocus, !focused else { return }
            refocus = false
            fieldFocused = true
        }
        .onChange(of: error) { error in
            guard let error else { return }
            UIAccessibility.post(notification: .announcement, argument: error)
            fieldFocused = true
        }
    }
}
