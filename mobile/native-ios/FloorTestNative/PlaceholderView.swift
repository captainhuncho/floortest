import SwiftUI

/// A screen the app doesn't have yet. Says so plainly and offers nothing to tap.
struct PlaceholderView: View {
    let title: String
    var icon = "hammer"

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: icon)
                .font(.largeTitle)
                .foregroundStyle(Color.faint)
                .accessibilityHidden(true)
            Text("Not in the app yet")
                .font(.title2.bold())
                .foregroundStyle(Color.bone)
            Text("\(title) is coming to the iPhone app. Use FloorTest on the website for now.")
                .foregroundStyle(Color.mute)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(24)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.boothBlack.ignoresSafeArea())
        .accessibilityElement(children: .combine)
        .navigationTitle(title)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }
}
