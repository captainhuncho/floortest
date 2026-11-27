import SwiftUI

/// "Create an account" on the start screen (owner, 27 Nov, 1a): an invite opens the website's sign-up, and everyone
/// else joins the waitlist there. Both open in Safari until sign-up works in the app.
struct CreateAccountSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @AccessibilityFocusState private var titleFocused: Bool

    var body: some View {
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
            row("I have an invite", icon: "envelope.open", page: .signup)
            row("Join the waitlist", icon: "list.bullet", page: .waitlist)
            Spacer(minLength: 0)
        }
        .padding(16)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.boothPanel.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .onAppear { titleFocused = true }
    }

    /// A website page, opened in Safari; the sheet closes behind it.
    private func row(_ title: String, icon: String, page: APIClient.WebsitePage) -> some View {
        Button {
            openURL(APIClient.shared.websiteURL(page))
            dismiss()
        } label: {
            HStack(spacing: 12) {
                Image(systemName: icon).foregroundStyle(Color.mute).frame(width: 24)
                Text(title).foregroundStyle(Color.bone)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.faint)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(Color.boothCard, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.boothLine, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens in Safari")
    }
}
