import SwiftUI

/// Behind "I have an account" (owner, 27 Nov): how to sign in. Email and password opens the form; the passkey row is
/// dimmed with a "Phase 2" pill (3a). No lime on this screen.
struct SignInChoicesView: View {
    let onBack: () -> Void
    let onPassword: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                BackHeader(onBack: onBack)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                VStack(spacing: 12) {
                    ForEach(SignInChoice.allCases) { row($0) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .background(Color.boothBlack.ignoresSafeArea())
    }

    private func row(_ choice: SignInChoice) -> some View {
        Button {
            if choice == .password { onPassword() }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: choice.icon).foregroundStyle(Color.mute).frame(width: 24)
                Text(choice.title)
                    .foregroundStyle(choice.available ? Color.bone : Color.mute)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                if choice.available {
                    Image(systemName: "chevron.right").font(.footnote).foregroundStyle(Color.faint)
                } else {
                    Text("Phase 2")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.mute)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .overlay(Capsule().stroke(Color.boothLine, lineWidth: 1))
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(minHeight: 56)
            .background(Color.boothCard, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.boothLine, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(!choice.available)
        .accessibilityLabel(choice.available ? choice.title : "\(choice.title), coming soon")
    }
}

/// Back chevron in its own 44 pt slot, mirrored on the right so the logo stays centred and never under the chevron.
struct BackHeader: View {
    var onBack: (() -> Void)?

    var body: some View {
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
    }
}
