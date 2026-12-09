import SwiftUI

/// Settings, top right on every tab: everything that isn't one of the four tabs, and Sign out for this iPhone.
/// Delete account joins this screen with native sign-up (board #122), so nothing here deletes anything.
struct SettingsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var askingToSignOut = false

    var body: some View {
        List {
            Section {
                ForEach(SettingsItem.allCases.filter { $0 != .signOut }) { item in
                    NavigationLink { destination(item) } label: {
                        Label(item.title, systemImage: item.icon)
                            .foregroundStyle(Color.bone)
                            .frame(minHeight: 44)
                    }
                    .listRowBackground(Color.boothCard)
                }
            }
            Section {
                Button { askingToSignOut = true } label: {
                    Label(SettingsItem.signOut.title, systemImage: SettingsItem.signOut.icon)
                        .foregroundStyle(Color.bone)
                        .frame(minHeight: 44)
                }
                .accessibilityHint("Asks first, then ends this FloorTest session on this iPhone")
                .listRowBackground(Color.boothCard)
                .confirmationDialog(confirm.title, isPresented: $askingToSignOut, titleVisibility: .visible) {
                    Button(confirm.action, role: .destructive) {
                        // The music stops first, so nothing keeps playing once signed out.
                        player.stop()
                        Task { await session.signOut() }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(confirm.message)
                }
            } header: {
                Eyebrow("Account")
            } footer: {
                Text("Signing out ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
                    .foregroundStyle(Color.faint)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Settings")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }

    /// Notify me for Notifications; a plain "not in the app yet" page for the rest.
    @ViewBuilder private func destination(_ item: SettingsItem) -> some View {
        if item == .notifications { NotifyMeView() } else { PlaceholderView(title: item.title, icon: item.icon) }
    }

    private var confirm: Confirmation { SettingsItem.signOut.confirmation! }
}
