import SwiftUI

/// The full FloorTest logo, top left on every tab (owner, 3 Dec): the crest, the name and a Beta tag, as the
/// website's Logo (src/components/Logo.tsx). The tag stays neutral grey in the app (owner's pick 1); green belongs
/// to the selected tab only. Tapping it goes to the Floor.
struct AppLogo: View {
    var body: some View {
        HStack(spacing: 8) {
            Image("Crest")
                .resizable()
                .scaledToFit()
                .frame(width: 28, height: 28)
            Text(verbatim: "FloorTest")
                .font(.system(size: 18, weight: .bold))
                .tracking(-0.4)
                .foregroundStyle(Color.bone)
            Text(verbatim: "BETA")
                .font(.system(size: 10, weight: .medium, design: .monospaced))
                .foregroundStyle(Color.mute)
                .padding(.horizontal, 5)
                .padding(.vertical, 2)
                .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.boothLine, lineWidth: 1))
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("FloorTest, Beta")
    }
}

extension View {
    /// Hides the page name in the bar but keeps it for the back button (iOS 18 and later; earlier shows it small).
    @ViewBuilder func hidingBarTitle() -> some View {
        if #available(iOS 18.0, *) { toolbar(removing: .title) } else { self }
    }
}

/// The logo as a toolbar item, top left; a tap opens the Floor tab.
struct AppLogoItem: ToolbarContent {
    @Environment(\.switchTab) private var switchTab

    var body: some ToolbarContent {
        ToolbarItem(placement: .navigationBarLeading) {
            Button { switchTab(.floor) } label: { AppLogo() }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the Floor")
        }
    }
}
