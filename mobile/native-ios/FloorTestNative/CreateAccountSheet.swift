import SwiftUI

/// "Create an account" on the start screen (owner, 27 Nov, 1a): an invite opens the website's sign-up in Safari, and
/// the waitlist is a form inside the app (#168 slice 2). In-app sign-up follows once it works.
struct CreateAccountSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @AccessibilityFocusState private var titleFocused: Bool
    @StateObject private var waitlist = WaitlistFlow()
    @State private var showWaitlist = false
    @State private var detent = PresentationDetent.medium

    var body: some View {
        Group {
            if showWaitlist {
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
            row("I have an invite", icon: "envelope.open", trailing: "arrow.up.right", hint: "Opens in Safari") {
                openURL(APIClient.shared.websiteURL(.signup))
                dismiss()
            }
            row("Join the waitlist", icon: "list.bullet", trailing: "chevron.right", hint: nil) {
                showWaitlist = true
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
