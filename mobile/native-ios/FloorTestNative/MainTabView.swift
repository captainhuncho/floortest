import SwiftUI

/// The menu, as the website's phone menu (owner, 27 Nov): Floor, Collections, Queue, Prepare and Send at the
/// bottom (Send only while the send switch is on); Search, Notifications and Settings at the top right of every tab. The Floor tab's content is passed in, so
/// the app root decides what it shows. Every tab shares one player, so only one track plays and signing out stops it.
struct MainTabView<Floor: View>: View {
    @EnvironmentObject var session: SessionStore
    @StateObject private var player = PlayerStore()
    @State private var tab: AppTab = .floor
    /// The Collections tab's pages, so the Floor can open a collection there (back returns to the list).
    @State private var collectionsPath = NavigationPath()
    @Environment(\.scenePhase) private var scenePhase
    // Read from the server when the menu opens; "off" until then, so Send never shows by mistake.
    @State private var sendOn = false
    private let floor: Floor

    init(@ViewBuilder floor: () -> Floor) { self.floor = floor() }

    var body: some View {
        TabView(selection: $tab) {
            ForEach(AppTab.shown(sendOn: sendOn)) { item in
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
        // The Floor's tiles open Queue or Prepare.
        .environment(\.switchTab) { tab = $0 }
        // A collection tapped on the Floor opens in the Collections tab, over its list (owner, 5 Dec).
        .environment(\.openCollection) { c in
            var path = NavigationPath()
            path.append(c)
            collectionsPath = path
            tab = .collections
            UIAccessibility.post(notification: .announcement, argument: "Collections, \(c.name)")
        }
        // Leaving the menu (signed out, or a refused refresh) stops the sound and clears the lock screen.
        .onDisappear { player.stop() }
        .task { await refreshSendOn() }
        // The send switch lives on the website too, so it's read again each time the app comes back to the front.
        .onChange(of: scenePhase) { phase in
            if phase == .active { Task { await refreshSendOn() } }
        }
        .task {
            player.listenReporter = { trackID, event in
                _ = try? await session.access {
                    try await APIClient.shared.reportListen(trackID: trackID, event: event, token: $0)
                }
            }
            // Lock-screen artwork, through the same signed loader as the Queue's covers (never AsyncImage).
            player.artLoader = { path in
                guard let url = APIClient.shared.artURL(path) else { return nil }
                return try? await session.access { try await QueueArtLoader.data(from: url, token: $0) }
            }
            #if DEBUG
            player.seedFixtureFromLaunchArguments()
            #endif
        }
    }

    /// A first request can stall (a slow network, or a firewall asking first), so a failed read is tried again twice
    /// before the menu gives up until the app next comes to the front.
    private func refreshSendOn() async {
        var me: Me?
        for attempt in 0..<3 {
            if attempt > 0 { try? await Task.sleep(for: .seconds(3)) }
            me = try? await session.access({ try await APIClient.shared.me(token: $0) })
            if me != nil || Task.isCancelled { break }
        }
        guard let me else { return }
        sendOn = me.sendMusic
        // Switched off while open on Send: go back to the Floor rather than show a tab that's gone.
        if !sendOn && tab == .send { tab = .floor }
    }

    @ViewBuilder private func content(_ item: AppTab) -> some View {
        switch item {
        case .floor: floor
        case .collections: NavigationStack(path: $collectionsPath) { CollectionsView().toolbar { AppLogoItem(); TopRightButtons() } }
        // Queue direction D (owner, 20 Nov; menu pages built out, 29 Nov).
        case .queue: NavigationStack { QueueView(player: player, openFloor: { tab = .floor }).toolbar { AppLogoItem(); TopRightButtons() } }
        case .prepare: NavigationStack { PrepareView().toolbar { AppLogoItem(); TopRightButtons() } }
        case .send: NavigationStack { SendView().toolbar { AppLogoItem(); TopRightButtons() } }
        }
    }
}

/// Search, Notifications and Settings, top right on every tab. Notifications isn't in the app yet, so it opens a page
/// that says so. Search opens over the whole app, not inside the tab it was opened from (owner, 6 Dec: "when you
/// select search, it shouldn't pick a menu"), so no tab is highlighted while searching.
struct TopRightButtons: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            SearchButton()
            NavigationLink { PlaceholderView(title: "Notifications", icon: "bell") } label: {
                Label("Notifications", systemImage: "bell")
            }
            NavigationLink { SettingsView() } label: {
                Label("Settings", systemImage: "gearshape")
            }
        }
    }
}

/// The magnifier: opens Search full screen, over the tabs, with its own way back.
private struct SearchButton: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var open = false

    var body: some View {
        Button { open = true } label: { Label("Search", systemImage: "magnifyingglass") }
            .fullScreenCover(isPresented: $open) {
                SearchView(close: { open = false })
                .environmentObject(session)
                .environmentObject(player)
            }
    }
}
