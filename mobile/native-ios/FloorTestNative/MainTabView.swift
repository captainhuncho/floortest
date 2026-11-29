import SwiftUI

/// The menu, as the website's phone menu (owner, 27 Nov): Floor, Collections, Queue and Prepare & send at the
/// bottom; Search, Notifications and Settings at the top right of every tab. The Floor tab's content is passed in, so
/// the app root decides what it shows. Every tab shares one player, so only one track plays and signing out stops it.
struct MainTabView<Floor: View>: View {
    @EnvironmentObject var session: SessionStore
    @StateObject private var player = PlayerStore()
    @State private var tab: AppTab = .floor
    private let floor: Floor

    init(@ViewBuilder floor: () -> Floor) { self.floor = floor() }

    var body: some View {
        TabView(selection: $tab) {
            ForEach(AppTab.allCases) { item in
                content(item)
                    // Green belongs to the selected tab only (owner, 29 Nov); the pages and their toolbars stay neutral.
                    .tint(Color.bone)
                    .tabItem { Label(item.title, systemImage: item.icon) }
                    .tag(item)
            }
        }
        .environmentObject(player)
        .tint(Color.cueLimeText)
        .toolbarBackground(Color.boothPanel, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        // Leaving the menu (signed out, or a refused refresh) stops the sound and clears the lock screen.
        .onDisappear { player.stop() }
        .task {
            player.listenReporter = { trackID, event in
                _ = try? await session.access {
                    try await APIClient.shared.reportListen(trackID: trackID, event: event, token: $0)
                }
            }
        }
    }

    @ViewBuilder private func content(_ item: AppTab) -> some View {
        switch item {
        case .floor: floor
        case .collections: NavigationStack { CollectionsView().toolbar { TopRightButtons() } }
        // Queue direction D waits (owner, 27 Nov: "Collections: 1", the rest of #804 paused); the tab says so.
        case .queue: NavigationStack { PlaceholderView(title: "Queue", icon: "arrow.down.circle").toolbar { TopRightButtons() } }
        case .prepare: NavigationStack { PrepareSendView().toolbar { TopRightButtons() } }
        }
    }
}

/// Search, Notifications and Settings, top right on every tab. Search and Notifications aren't in the app yet, so
/// they open a page that says so.
struct TopRightButtons: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            NavigationLink { PlaceholderView(title: "Search", icon: "magnifyingglass") } label: {
                Label("Search", systemImage: "magnifyingglass")
            }
            NavigationLink { PlaceholderView(title: "Notifications", icon: "bell") } label: {
                Label("Notifications", systemImage: "bell")
            }
            NavigationLink { SettingsView() } label: {
                Label("Settings", systemImage: "gearshape")
            }
        }
    }
}
