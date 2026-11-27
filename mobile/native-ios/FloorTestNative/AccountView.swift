import SwiftUI

/// Account: Sign out for this iPhone. Delete account joins this screen with native sign-up (board #122), so nothing
/// here deletes anything.
struct AccountView: View {
    @EnvironmentObject var session: SessionStore
    /// Runs before signing out, so the player stops first.
    let onSignOut: () -> Void

    var body: some View {
        List {
            Section {
                Button {
                    onSignOut()
                    Task { await session.signOut() }
                } label: {
                    Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                        .foregroundStyle(Color.bone)
                        .frame(minHeight: 44)
                }
                .accessibilityHint("Ends this FloorTest session on this iPhone")
                .listRowBackground(Color.boothCard)
            } header: {
                Eyebrow("This iPhone")
            } footer: {
                Text("Signing out ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
                    .foregroundStyle(Color.faint)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Account")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }
}
