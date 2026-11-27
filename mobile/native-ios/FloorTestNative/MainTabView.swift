import SwiftUI

/// The bottom menu bar (owner, "menu ok"): Floor, Queue, Sent, Account. The Floor tab's content is passed in, so the
/// app root decides what it shows. Queue and Account share one player, so signing out always stops the music.
struct MainTabView<Floor: View>: View {
    enum Tab: Hashable { case floor, queue, sent, account }

    @EnvironmentObject var session: SessionStore
    @StateObject private var player = PlayerStore()
    @State private var tab: Tab = .floor
    private let floor: Floor

    init(@ViewBuilder floor: () -> Floor) { self.floor = floor() }

    var body: some View {
        TabView(selection: $tab) {
            floor
                .tabItem { Label("Floor", systemImage: "house") }
                .tag(Tab.floor)
            NavigationStack { QueueView(player: player) }
                .tabItem { Label("Queue", systemImage: "square.stack") }
                .tag(Tab.queue)
            NavigationStack { SentView() }
                .tabItem { Label("Sent", systemImage: "paperplane") }
                .tag(Tab.sent)
            NavigationStack { AccountView { player.stop() } }
                .tabItem { Label("Account", systemImage: "person.crop.circle") }
                .tag(Tab.account)
        }
        .tint(Color.cueLimeText)
        .toolbarBackground(Color.boothPanel, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .task {
            player.listenReporter = { trackID, event in
                _ = try? await session.access {
                    try await APIClient.shared.reportListen(trackID: trackID, event: event, token: $0)
                }
            }
        }
    }
}
