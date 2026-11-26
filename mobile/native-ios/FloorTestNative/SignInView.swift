import SwiftUI

struct SignInView: View {
    @EnvironmentObject var session: SessionStore
    @State var email = ""; @State var password = ""; @State var code = ""
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(spacing: 8) {
                    Image(systemName: "circle.circle")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.cueLimeText)
                        .accessibilityHidden(true)
                    Text("FloorTest").font(.headline.weight(.bold)).foregroundStyle(Color.bone)
                }
                .frame(maxWidth: .infinity)
                .padding(.bottom, 32)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                FieldBox(label: "Email") {
                    TextField("", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                FieldBox(label: "Password") {
                    SecureField("", text: $password).textContentType(.password)
                }
                FieldBox(label: "Authenticator code, if enabled") {
                    TextField("", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(session.working ? "Logging in…" : "Log in") {
                    Task { await session.signIn(email: email, password: password, code: code.isEmpty ? nil : code) }
                }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(session.working || email.isEmpty || password.isEmpty)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
    }
}
