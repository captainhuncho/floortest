import SwiftUI

/// Settings, top right on every tab: everything that isn't one of the four tabs, and Sign out for this iPhone.
/// Delete account joins this screen with native sign-up (board #122), so nothing here deletes anything.
struct SettingsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore

    var body: some View {
        List {
            Section {
                ForEach(SettingsItem.allCases.filter { !$0.hasNativeScreen }) { item in
                    NavigationLink { PlaceholderView(title: item.title, icon: item.icon) } label: {
                        Label(item.title, systemImage: item.icon)
                            .foregroundStyle(Color.bone)
                            .frame(minHeight: 44)
                    }
                    .listRowBackground(Color.boothCard)
                }
            }
            Section {
                Button {
                    // The music stops first, so nothing keeps playing once signed out.
                    player.stop()
                    Task { await session.signOut() }
                } label: {
                    Label(SettingsItem.signOut.title, systemImage: SettingsItem.signOut.icon)
                        .foregroundStyle(Color.bone)
                        .frame(minHeight: 44)
                }
                .accessibilityHint("Ends this FloorTest session on this iPhone")
                .listRowBackground(Color.boothCard)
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
}
