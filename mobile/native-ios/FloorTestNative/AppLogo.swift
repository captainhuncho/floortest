import SwiftUI

/// The full FloorTest logo, top left on every tab (owner, 3 Dec): the crest and the name, as the website's Logo
/// (src/components/Logo.tsx). No Beta tag since 5 Dec (owner). Tapping it goes to the Floor.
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
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("FloorTest")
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
            // Room inside the bar's glass pill, so the crest and name aren't pressed against its edge (owner, 5 Dec).
            Button { switchTab(.floor) } label: { AppLogo().padding(.horizontal, 8) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the Floor")
        }
    }
}
