import SwiftUI

/// Prepare & send: getting tracks ready and sending them (not in the app yet), and the Sent receipts.
struct PrepareSendView: View {
    var body: some View {
        List {
            Section {
                NavigationLink { PlaceholderView(title: "Prepare", icon: "checklist") } label: {
                    Label("Prepare", systemImage: "checklist").frame(minHeight: 44)
                }
                NavigationLink { PlaceholderView(title: "Send music", icon: "paperplane") } label: {
                    Label("Send music", systemImage: "paperplane").frame(minHeight: 44)
                }
            }
            .listRowBackground(Color.boothCard)
            Section {
                NavigationLink { SentView() } label: {
                    Label("Sent receipts", systemImage: "checkmark.seal").frame(minHeight: 44)
                }
                .accessibilityHint("Your sends and their receipts")
                .listRowBackground(Color.boothCard)
            }
        }
        .foregroundStyle(Color.bone)
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Prepare & send")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }
}
