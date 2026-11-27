import SwiftUI

/// Shown once on a cold launch with a saved sign-in: the person's name, when they joined, and one way on.
/// No motion, so nothing changes with Reduce Motion. The words scroll at the largest text sizes; Continue stays in reach.
struct WelcomeBackView: View {
    let greeting: WelcomeBack.Greeting
    let onContinue: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Logo().padding(.bottom, 20)
                Text(WelcomeBack.title(greeting))
                    .font(.headline28)
                    .foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                if let since = WelcomeBack.memberSince(greeting) {
                    Text(since).font(.body).foregroundStyle(Color.mute)
                }
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom) {
            Button("Continue", action: onContinue)
                .buttonStyle(FloorButtonStyle(prominent: true))
                .accessibilityHint("Opens FloorTest")
                .padding(16)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
                .background(Color.boothBlack)
        }
        .background(Color.boothBlack.ignoresSafeArea())
    }
}
