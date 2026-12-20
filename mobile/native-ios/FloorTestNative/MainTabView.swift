import SwiftUI
import os

/// The menu, as the website's phone menu (owner, 27 Nov): Floor, Collections, Queue, Prepare and Send at the
/// bottom (Send only while the send switch is on); Search, Notifications and Settings at the top right of every tab. The Floor tab's content is passed in, so
/// the app root decides what it shows. Every tab shares one player, so only one track plays and signing out stops it.
struct MainTabView<Floor: View>: View {
    @EnvironmentObject var session: SessionStore
    @StateObject private var player = PlayerStore()
    /// How many notices are new, for the bell (board #324).
    @StateObject private var notices = NoticeBadge()
    @State private var tab: AppTab = .floor
    /// The Collections tab's pages, so the Floor can open a collection there (back returns to the list).
    @State private var collectionsPath = NavigationPath()
    @Environment(\.scenePhase) private var scenePhase
    // Read from the server when the menu opens; "off" until then, so Send never shows by mistake.
    @State private var sendOn = false
    // What the mini player's hide rules need (spec 5.4).
    @State private var keyboardUp = false
    @State private var queueTopID: Int?
    @State private var expandedOpen = false
    /// Keep or Not for me from the full player, for the Queue's own handler to carry out (decision 3A).
    @State private var queueDecision: QueueDecisionRequest?
    @State private var queueFocus: Int?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let floor: Floor

    init(@ViewBuilder floor: () -> Floor) { self.floor = floor() }

    var body: some View {
        TabView(selection: $tab) {
            ForEach(AppTab.shown(sendOn: sendOn)) { item in
                content(item)
                    .modifier(MiniInsetBar(shown: miniShown && !MiniPlacement.usesAccessory, reduceMotion: reduceMotion, open: openExpanded))
                    // Green belongs to the selected tab only (owner, 29 Nov); the pages and their toolbars stay neutral.
                    .tint(Color.bone)
                    // Sliding a finger along the menu switches tab as it passes each one (owner, 10 Dec).
                    .background(MenuSlide { tab = $0 })
                    .tabItem { Label(item.title, systemImage: item.icon) }
                    .tag(item)
            }
        }
        // A desk switch rebuilds every tab for the new desk, so nothing from the other desk stays on screen.
        .id(session.deskEpoch)
        .modifier(MiniAccessory(shown: miniShown, player: player, open: openExpanded))
        // Over everything, tab bar included; the menu underneath is hidden from VoiceOver while it is open.
        .accessibilityHidden(expandedOpen)
        .overlay {
            if expandedOpen {
                ExpandedPlayerView(close: closeExpanded, decide: decideFromPlayer)
                    .environmentObject(player)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom))
                    .zIndex(1)
            }
        }
        .environmentObject(player)
        .environmentObject(notices)
        .tint(Color.cueLimeText)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboardUp = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardUp = false }
        .toolbarBackground(Color.boothPanel, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .environment(\.playerOpen, expandedOpen)
        // The Floor's tiles open Queue or Prepare.
        .environment(\.switchTab) { tab = $0 }
        .environment(\.meLoaded) { showSend(for: $0) }
        // Open in Queue from a callout's track menu.
        .environment(\.openInQueue) { id in
            queueFocus = id
            tab = .queue
        }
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
        .task { await refreshNotices() }
        // The send switch lives on the website too, so it's read again each time the app comes back to the front.
        // A light tick each time the tab changes: a tap, or a finger sliding along the menu (owner, 10 Dec).
        .onChange(of: tab) { _ in UISelectionFeedbackGenerator().selectionChanged() }
        // Switch desk (spec v3): playback stops (the track belongs to the other desk) and the Floor opens.
        .onChange(of: session.deskEpoch) { _ in
            player.stop()
            expandedOpen = false
            collectionsPath = NavigationPath()
            tab = .floor
            Task { await refreshSendOn(); await refreshNotices() }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { Task { await refreshSendOn() }; Task { await warmArtwork() }; Task { await refreshNotices() } }
        }
        // Artwork is fetched as the app opens, so every screen shows its pictures at once (owner, 7 Dec).
        .task { await warmArtwork() }
        .task {
            player.listenReporter = { trackID, event in
                _ = try? await session.access {
                    try await APIClient.shared.reportListen(trackID: trackID, event: event, token: $0)
                }
            }
            // Lock-screen artwork, through the same signed loader as the Queue's covers (never AsyncImage).
            player.artLoader = { path, size in
                guard let url = APIClient.shared.artURL(path, size: size) else { return nil }
                return try? await session.access { try await QueueArtLoader.data(from: url, token: $0) }
            }
            #if DEBUG
            player.seedFixtureFromLaunchArguments()
            #endif
        }
    }

    /// Reads the lists that carry pictures, then fetches their artwork into the memory cache. A list that fails is
    /// left out; its screen loads its own pictures when it shows.
    private func warmArtwork() async {
        async let queue = try? session.access { try await APIClient.shared.queue(token: $0) }
        async let callouts = try? session.access { try await APIClient.shared.collections(token: $0) }
        async let projects = try? session.access { try await APIClient.shared.projects(token: $0) }
        let (q, c, p) = await (queue, callouts, projects)
        let paths = ArtWarmUp.paths(queue: (q ?? []).map(\.art), callouts: c ?? [], projects: p?.projects ?? [], folders: p?.folders ?? [])
        await QueueArtLoader.warm(paths, session: session)
    }

    private var miniShown: Bool {
        MiniPlayerRules.isShown(.init(trackID: player.trackID, libraryTrackID: player.libraryTrackID, keyboardUp: keyboardUp, onQueueTab: tab == .queue,
                                      queueTopID: queueTopID, expandedOpen: expandedOpen))
    }

    private var expandMotion: Animation {
        reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.38, dampingFraction: 0.9)
    }

    private func openExpanded() {
        guard player.current != nil else { return }
        withAnimation(expandMotion) { expandedOpen = true }
    }

    private func closeExpanded() {
        withAnimation(expandMotion) { expandedOpen = false }
    }

    /// Decision 3A: close, go to the Queue, and let its own handler record the choice (with Undo) and stop the player.
    private func decideFromPlayer(_ decision: String) {
        guard let id = player.trackID, ExpandedPlayerRules.showsDecisions(player.source?.origin) else { return }
        closeExpanded()
        if ExpandedPlayerRules.decisionOpensQueue { tab = .queue }
        queueDecision = QueueDecisionRequest(trackID: id, decision: decision)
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
        showSend(for: me)
    }

    private func showSend(for me: Me) {
        sendOn = me.sendMusic
        // Switched off while open on Send: go back to the Floor rather than show a tab that's gone.
        if !sendOn && tab == .send { tab = .floor }
    }

    /// The bell's count, read as the app opens and comes to the front. A failed read leaves the last count.
    private func refreshNotices() async {
        if let page = try? await session.access({ try await APIClient.shared.notices(token: $0) }) {
            notices.unread = page.unread
        }
    }

    @ViewBuilder private func content(_ item: AppTab) -> some View {
        switch item {
        case .floor: floor
        case .collections: NavigationStack(path: $collectionsPath) { CollectionsView().toolbar { AppLogoItem(); TopRightButtons() } }
        // Queue direction D (owner, 20 Nov; menu pages built out, 29 Nov).
        case .queue: NavigationStack { QueueView(player: player, openFloor: { tab = .floor }, onTopCard: { queueTopID = $0 }, decisionRequest: $queueDecision, focusRequest: $queueFocus).toolbar { AppLogoItem(); TopRightButtons() } }
        case .prepare: NavigationStack { PrepareView().toolbar { AppLogoItem(); TopRightButtons() } }
        case .send: NavigationStack { SendView() }
        }
    }
}

/// Where the mini player goes (decision 2A): the system's bottom accessory on iOS 26.1+ (the first release that can
/// hide it), a bar above the tab bar before that. A DEBUG launch argument forces the bar, for renders on a new simulator.
enum MiniPlacement {
    static var usesAccessory: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-FTMiniInsetBar") { return false }
        #endif
        if #available(iOS 26.1, *) { return true }
        return false
    }
}

/// iOS 16-25: the bar sits in each tab root's bottom safe area, so pushed pages and scroll views end above it.
private struct MiniInsetBar: ViewModifier {
    let shown: Bool
    let reduceMotion: Bool
    let open: () -> Void

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            if shown {
                MiniPlayerView(open: open)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom))
            }
        }
        .animation(reduceMotion ? .easeOut(duration: 0.15) : .easeOut(duration: 0.22), value: shown)
    }
}

/// iOS 26.1+: the system accessory, with its own capsule, motion and placement.
private struct MiniAccessory: ViewModifier {
    let shown: Bool
    let player: PlayerStore
    let open: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 26.1, *), MiniPlacement.usesAccessory {
            content.tabViewBottomAccessory(isEnabled: shown) {
                MiniPlayerView(inAccessory: true, open: open).environmentObject(player)
            }
        } else {
            content
        }
    }
}

/// Search, Notifications and Settings, top right on every tab. Notifications shows a dot on the bell while something is
/// new (board #324). Search opens over the whole app, not inside the tab it was opened from (owner, 6 Dec: "when you
/// select search, it shouldn't pick a menu"), so no tab is highlighted while searching.
struct TopRightButtons: ToolbarContent {
    /// For a page that has to know when Search is over it (Send).
    var searchOpen: Binding<Bool>?

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            SearchButton(shared: searchOpen)
            NotificationsButton()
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
    var shared: Binding<Bool>?
    @State private var own = false
    private var open: Binding<Bool> { shared ?? $own }

    var body: some View {
        Button { open.wrappedValue = true } label: { Label("Search", systemImage: "magnifyingglass") }
            .fullScreenCover(isPresented: open) {
                SearchView(close: { open.wrappedValue = false })
                .environmentObject(session)
                .environmentObject(player)
            }
    }
}

/// The system menu follows a sliding finger but only switches when it lifts. This watches the same slide (public
/// UIKit only: a pan alongside the menu's own touches, fed only touches that start on the menu) and switches to the
/// tab under the finger as it passes, so each tab shows at once and ticks (owner, 10 Dec). Taps and page scrolling
/// are untouched. If the menu can't be found, nothing changes and the menu works as before.
private struct MenuSlide: UIViewRepresentable {
    let select: (AppTab) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(select: select) }
    func makeUIView(context: Context) -> Probe { Probe(coordinator: context.coordinator) }
    func updateUIView(_ uiView: Probe, context: Context) { context.coordinator.select = select }

    /// An empty view inside a tab's page; once on screen it finds the menu.
    final class Probe: UIView {
        let coordinator: Coordinator

        init(coordinator: Coordinator) {
            self.coordinator = coordinator
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            if !findMenu() { DispatchQueue.main.async { [weak self] in _ = self?.findMenu() } }
        }

        @discardableResult
        private func findMenu() -> Bool {
            var next: UIResponder? = self
            while let responder = next, !(responder is UITabBarController) { next = responder.next }
            let controller = (next as? UITabBarController) ?? window?.rootViewController.flatMap(Self.tabController(in:))
            guard let bar = controller?.tabBar, let window = bar.window ?? window else {
                MenuSlideLog.note("menu not found")
                return false
            }
            coordinator.attach(to: bar, in: window)
            return true
        }

        private static func tabController(in controller: UIViewController) -> UITabBarController? {
            if let tabs = controller as? UITabBarController { return tabs }
            for child in controller.children { if let tabs = tabController(in: child) { return tabs } }
            return nil
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        static let name = "floortest.menuSlide"
        var select: (AppTab) -> Void
        private weak var bar: UITabBar?
        private var buttons: [(title: String, midX: Double)] = []
        private var last: AppTab?

        init(select: @escaping (AppTab) -> Void) { self.select = select }

        /// One slide watcher per window, on the window so it sees the touch wherever the menu draws itself.
        func attach(to bar: UITabBar, in window: UIWindow) {
            guard window.gestureRecognizers?.contains(where: { $0.name == Self.name }) != true else { return }
            self.bar = bar
            let pan = UIPanGestureRecognizer(target: self, action: #selector(slid(_:)))
            pan.name = Self.name
            pan.cancelsTouchesInView = false
            pan.delaysTouchesBegan = false
            pan.delaysTouchesEnded = false
            pan.delegate = self
            window.addGestureRecognizer(pan)
            MenuSlideLog.note("attached, bar \(bar.frame)")
        }

        /// Only touches that land on the menu; everything in the page goes on as before.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            guard let bar, bar.window != nil else { return false }
            return Self.onMenu(touch.location(in: bar), bar: bar)
        }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        @objc private func slid(_ pan: UIPanGestureRecognizer) {
            guard let bar else { return }
            switch pan.state {
            case .began:
                buttons = Self.buttons(in: bar)
                last = nil
                MenuSlideLog.note("slide began, \(buttons.count) buttons")
            case .changed:
                let point = pan.location(in: bar)
                // A finger that has moved up into the page leaves the tab as it is.
                guard Self.onMenu(point, bar: bar), let tab = AppTab.nearest(to: point.x, buttons: buttons), tab != last else { return }
                last = tab
                select(tab)
            default:
                buttons = []
                last = nil
            }
        }

        private static func onMenu(_ point: CGPoint, bar: UITabBar) -> Bool {
            bar.bounds.insetBy(dx: 0, dy: -12).contains(point)
        }

        /// The menu's buttons by their spoken names (each tab's title): views first, then accessibility elements.
        /// If none can be read, the menu's width is shared evenly between its tabs.
        private static func buttons(in bar: UITabBar) -> [(title: String, midX: Double)] {
            let titles = (bar.items ?? []).compactMap(\.title)
            let names = Set(titles)
            var found: [(title: String, midX: Double)] = []
            guard let screen = bar.window?.screen else { return [] }
            func walk(_ view: UIView) {
                if let label = view.accessibilityLabel, names.contains(label) {
                    found.append((label, view.convert(view.bounds, to: bar).midX))
                    return
                }
                for element in view.accessibilityElements ?? [] {
                    guard let object = element as? NSObject, let label = object.accessibilityLabel, names.contains(label) else { continue }
                    found.append((label, bar.convert(object.accessibilityFrame, from: screen.coordinateSpace).midX))
                }
                view.subviews.forEach(walk)
            }
            walk(bar)
            if !found.isEmpty { return found }
            let slot = bar.bounds.width / CGFloat(max(titles.count, 1))
            return titles.enumerated().map { ($0.element, Double(slot * (CGFloat($0.offset) + 0.5))) }
        }
    }
}

/// Debug builds only: what the slide watcher saw, read with `log show --predicate 'subsystem == "floortest"'`.
private enum MenuSlideLog {
    static func note(_ message: String) {
        #if DEBUG
        os_log("menuSlide: %{public}@", log: OSLog(subsystem: "floortest", category: "menuSlide"), type: .info, message)
        #endif
    }
}
