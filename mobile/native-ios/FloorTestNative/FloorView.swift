import SwiftUI

/// The Floor is home: a catch-up list of what you're getting into (owner's pick B, board #277), then your link.
/// Decisions happen only in Queue. The numbers come from GET /api/v1/floor, the listening minutes from /queue, the
/// closing callout from /collections, the link from /me and the crate count from /prepare; each is read on open and
/// on pull to refresh, never in a loop. A read that fails only drops what it feeds.
struct FloorView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.switchTab) private var switchTab
    @Environment(\.openCollection) private var openCollection
    @Environment(\.meLoaded) private var meLoaded
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State var stats: FloorStats?
    @State var me: Me?
    @State var crate = 0
    @State var queue: [FloorTrack]?
    @State var collections: [CollectionSummary]?
    @State var error: String?
    @State var offline = false
    /// What can be opened from the page a Floor without a connection shows.
    @State private var saved = SavedScreens()
    @State var loading = true
    @State var refreshing = false
    /// Set only when loading takes longer than `skeletonDelay`, so a fast load never flashes the skeleton.
    @State var showSkeleton = false
    @State var stillLoading = false
    /// The closing callout's cover, shown in its row's square; nil keeps the calendar icon.
    @State var calloutArt: UIImage?
    /// The Your link switch (board #308); nil hides it (not read yet, or the read failed).
    @State var receiving: LinkReceiving?
    @State var confirmClose = false
    /// "Link open. Anyone waiting will get an email." for 5 seconds after the link opens. No Undo: flipping back is the undo (owner, 5 Dec).
    @State var linkNote: LinkNote?
    /// Every Share button opens the card preview first (owner, 6 Dec; board #347).
    @State var sharing = false
    /// How often the close question has been asked on this phone, and whether the person said not to ask again.
    @AppStorage("linkCloseAsked") private var closeAsked = 0
    @AppStorage("linkCloseDontAsk") private var closeDontAsk = false
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    // Switch desk (board #472): the lost-desk message, then the desk line while on a team desk.
                    LostDeskNotice()
                    DeskLine()
                    content
                }
                    .padding(16)
                    .frame(maxWidth: 560, alignment: .leading)
                    .frame(maxWidth: .infinity)
            }
            .refreshable { beginPullRefresh() }
            .background(Color.boothBlack)
            .navigationTitle("The Floor")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            // No page name on the Floor: the greeting is the heading and the tab bar shows where you are (owner, 4 Dec).
            // The title stays for the back button on pages opened from here.
            .toolbar { AppLogoItem(); TopRightButtons() }
            .hidingBarTitle()
            .sheet(isPresented: $sharing) {
                if let link { ShareCardSheet(link: link, collections: collections, onShared: noteShared).environmentObject(session) }
            }
            .task { await load(showLoading: true) }
            // Coming back re-reads the Floor, so a track played meanwhile stops counting as new (owner, 4 Dec; board #306).
            .onAppear { if queue != nil { Task { await load() } } }
            // Coming back to the app from another one re-reads it too, so counts changed on the website or by new sends
            // while the app sat in the background show at once (Floor list, owner 5 Dec). Quiet: no skeleton.
            .onChange(of: scenePhase) { phase in
                if phase == .active, queue != nil { Task { await load() } }
            }
            // While the Floor is on screen and the app is in front, it re-reads quietly every minute, so new tracks
            // show without a pull (owner, 5 Dec). The task stops when the Floor goes off screen or the app leaves the front.
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(FloorHome.quietRefreshSeconds))
                    guard !Task.isCancelled, queue != nil else { continue }
                    await load()
                }
            }
            .task(id: calloutCover) { await loadCalloutArt() }
            .task(id: loading) {
                guard loading else { showSkeleton = false; stillLoading = false; return }
                try? await Task.sleep(for: Self.skeletonDelay)
                if loading { showSkeleton = true }
                try? await Task.sleep(for: Self.stillLoadingDelay)
                if loading { stillLoading = true }
            }
        }
    }

    /// A load shorter than this shows nothing, then the Floor; longer shows the skeleton.
    static let skeletonDelay: Duration = .milliseconds(300)
    /// After this much longer, "Still loading…" shows under the skeleton, so a slow network never looks frozen.
    static let stillLoadingDelay: Duration = .seconds(3)

    @ViewBuilder private var content: some View {
        if loading && stats == nil {
            if showSkeleton {
                skeleton
                if stillLoading {
                    Text(FloorHome.stillLoading).font(.footnote).foregroundStyle(Color.mute)
                        .frame(maxWidth: .infinity)
                        .accessibilityAddTraits(.updatesFrequently)
                }
            } else {
                Color.clear.frame(height: 1).accessibilityHidden(true)
            }
        } else if let stats {
            header(stats)
            if let error { Text(verbatim: error).font(.footnote).foregroundStyle(Color.danger) }
            if stats.fresh {
                linkCard
                StartHere(link: link, onShare: { sharing = true })
                FloorMoreRows(rows: [.contacts, .activity]) // Start here has How it works
            } else {
                if let banner = topBanner { NewTracksBanner(banner: banner, open: openBanner) }
                FloorBriefList(rows: rows(stats), calloutArt: calloutArt, open: open)
                linkCard
                    .padding(.top, 8)
                FloorMoreRows()
            }
        } else {
            failed
            // Offline with a link already read: the card still works (sharing needs no connection to FloorTest).
            linkCard
            if saved != SavedScreens() {
                FloorMoreRows(rows: [FloorMoreRows.Row.contacts, .activity].filter { $0 == .contacts ? saved.contacts : saved.activity })
            }
        }
    }

    // MARK: Parts

    private func header(_ stats: FloorStats) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if !stats.fresh { Eyebrow(FloorBrief.dateLine(now: Date.now.timeIntervalSince1970 * 1000)) }
            Text(verbatim: FloorHome.greeting(stats: stats, firstName: me?.firstName, hour: Calendar.current.component(.hour, from: .now)))
                .font(.largeTitle.weight(.bold))
                .foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
            // One line (owner, 4 Dec): it shrinks a little before it would wrap; the largest text sizes still wrap.
            summary(stats)
                .font(.subheadline)
                .foregroundStyle(Color.mute)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .minimumScaleFactor(typeSize.isAccessibilitySize ? 1 : 0.8)
                .contentTransition(.numericText())
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// "4 things this week · 25 min to listen", the minutes in Bone (owner, 4 Dec).
    private func summary(_ stats: FloorStats) -> Text {
        if stats.fresh { return Text(FloorHome.summary(stats)) }
        let rows = rows(stats)
        guard !rows.isEmpty, let minutes = FloorBrief.minutes(queue: queue, waiting: stats.waiting) else {
            return Text(FloorBrief.headline(rows))
        }
        return Text(FloorBrief.countLine(rows) + " · ") + Text(FloorBrief.minutesLine(minutes)).foregroundColor(Color.bone)
    }

    func rows(_ stats: FloorStats) -> [FloorBrief.Row] {
        FloorBrief.rows(stats: stats, collections: collections, crate: crate,
                        now: Date.now.timeIntervalSince1970 * 1000)
    }

    /// Queue, Prepare and Collections are tabs; a collection (a folder) opens inside the Collections tab (owner, 5 Dec).
    private func open(_ row: FloorBrief.Row) {
        switch row.kind {
        case .new, .stale: switchTab(.queue)
        case .crate: switchTab(.prepare)
        case .callout(let c): openCollection(c)
        }
    }

    /// A collection's banner opens that collection; a name two collections share opens the Collections tab.
    /// Tracks on the main link open the Queue.
    private func openBanner(_ banner: FloorBanners.Banner) {
        guard let name = banner.collection else { return switchTab(.queue) }
        let matches = (collections ?? []).filter { $0.name == name }
        if matches.count == 1 { openCollection(matches[0]) } else { switchTab(.collections) }
    }

    /// The closing callout's first cover link, if the callout row shows.
    private var calloutCover: String? {
        FloorBrief.closingCallout(collections, now: Date.now.timeIntervalSince1970 * 1000)?.covers?.first
    }

    private func loadCalloutArt() async {
        guard let url = APIClient.shared.artURL(calloutCover, size: .large) else { calloutArt = nil; return }
        guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
              !Task.isCancelled
        else { return }
        calloutArt = QueueArtLoader.image(data, side: 48, scale: displayScale)
    }

    private var topBanner: FloorBanners.Banner? { FloorBanners.top(queue: queue) }

    private var link: URL? { me?.handle.flatMap { PublicLink.url(host: APIClient.shared.host, handle: $0) } }

    @ViewBuilder private var linkCard: some View {
        if let link {
            YourLink(
                url: link,
                onShared: noteShared,
                onShare: { sharing = true },
                planLine: PlanLine.line(me),
                calloutLine: LinkSwitch.calloutLine(collections, now: Date().timeIntervalSince1970 * 1000, calendar: .current),
                receiving: receiving,
                note: linkNote,
                onSwitch: { open in
                    if open || closeDontAsk { setLinkOpen(open) } else { confirmClose = true }
                }
            )
            .alert(LinkSwitch.confirmTitle, isPresented: $confirmClose) {
                let offerDontAsk = LinkSwitch.offersDontAsk(timesAsked: closeAsked)
                Button(LinkSwitch.confirmButton, role: .destructive) { closeAsked += 1; setLinkOpen(false) }
                if offerDontAsk {
                    Button(LinkSwitch.dontAskButton, role: .destructive) { closeDontAsk = true; setLinkOpen(false) }
                }
                Button("Cancel", role: .cancel) { closeAsked += 1 }
            } message: {
                Text(LinkSwitch.confirmMessage)
            }
        }
    }

    /// Moves the switch at once, then asks the server; a "no" puts it back with a message (App speed: optimistic taps).
    func setLinkOpen(_ open: Bool) {
        guard let before = receiving else { return }
        let note = LinkNote(open: open, pending: true)
        receiving = LinkReceiving(paused: !open)
        linkNote = note
        UIAccessibility.post(notification: .announcement, argument: open ? LinkSwitch.openedNote : "Link closed.")
        Task {
            do {
                let after = try await session.access { try await APIClient.shared.setLinkOpen(open, token: $0) }
                receiving = after
                if linkNote?.id == note.id { linkNote = LinkNote(id: note.id, open: open, pending: false) }
                try? await Task.sleep(for: .seconds(5))
                if linkNote?.id == note.id { linkNote = nil }
            } catch {
                receiving = before
                if linkNote?.id == note.id { linkNote = nil }
                self.error = LinkSwitch.failure(error)
            }
        }
    }

    private var failed: some View {
        VStack(spacing: 12) {
            Image(systemName: "wifi.exclamationmark")
                .font(.largeTitle)
                .foregroundStyle(Color.danger)
                .accessibilityHidden(true)
            Text(FloorHome.loadFailedTitle).font(.title2.bold()).foregroundStyle(Color.bone)
                .multilineTextAlignment(.center)
            Text(verbatim: offline ? FloorHome.offline : FloorHome.loadFailed)
                .foregroundStyle(Color.mute)
                .multilineTextAlignment(.center)
            Button("Try again") { Task { await load(showLoading: true) } }
                .buttonStyle(FloorButtonStyle(prominent: false))
                .padding(.top, 6)
                .disabled(refreshing)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
    }

    /// The layout's shapes while the Floor loads: headline, summary and one card. Nothing private, no taps.
    var skeleton: some View {
        VStack(alignment: .leading, spacing: 12) {
            GeometryReader { geo in
                RoundedRectangle(cornerRadius: 6).fill(Color.boothRaised).frame(width: geo.size.width * 0.6, height: 28)
            }
            .frame(height: 28)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 200, height: 14)
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous).fill(Color.boothCard).frame(height: 140)
                .padding(.top, 4)
        }
        .modifier(Pulse(still: reduceMotion))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the Floor")
    }

    // MARK: Loading

    func load(showLoading: Bool = false) async {
        guard !refreshing else { return }
        refreshing = true
        if showLoading { loading = true }
        defer { refreshing = false; loading = false }
        let ticket = DeskCache.shared.ticket()
        async let floorRead = read { try await APIClient.shared.floor(token: $0) }
        async let meRead = read { try await APIClient.shared.me(token: $0) }
        async let crateRead = read { try await APIClient.shared.prepare(token: $0) }
        async let queueRead = read { try await APIClient.shared.queue(token: $0) }
        async let collectionsRead = read { try await APIClient.shared.collections(token: $0) }
        async let receivingRead = read { try await APIClient.shared.receiving(token: $0) }
        let (floor, person, kept) = await (floorRead, meRead, crateRead)
        let (waiting, callouts, linkState) = await (queueRead, collectionsRead, receivingRead)
        // A switch mid-change keeps what's on screen until the server answers.
        if case .success(let value) = linkState, linkNote?.pending != true { receiving = value }
        // Counts roll to their new value when you come back from Queue (behaviour 1).
        withAnimation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 1)) {
            if case .success(let value) = person { me = value }
            if case .success(let value) = kept { crate = value.tracks.count }
            if case .success(let value) = waiting { queue = value }
            if case .success(let value) = callouts { collections = value }
        }
        if case .success(let value) = person, ticket.desk == DeskChoice.shared.current { meLoaded(value) }
        switch floor {
        case .success(let value):
            withAnimation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 1)) { stats = value }
            error = nil
            offline = false
        case .failure(let failure):
            offline = Self.isOffline(failure)
            saved = .available(offline: offline, signedIn: session.isSignedIn, ticket: ticket)
            // Numbers already on screen stay; only the line under them changes.
            error = stats == nil ? Self.words(failure) : (offline ? FloorHome.offline : FloorHome.partial)
        }
    }

    private func read<T: Sendable>(_ call: @escaping @Sendable (String) async throws -> T) async -> Result<T, Error> {
        do { return .success(try await session.access(call)) } catch { return .failure(error) }
    }

    static func isOffline(_ error: Error) -> Bool {
        guard let url = error as? URLError else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed].contains(url.code)
    }

    static func words(_ error: Error) -> String {
        if isOffline(error) { return FloorHome.offline }
        if error is CancellationError || (error as? URLError)?.code == .cancelled {
            return "The refresh was interrupted. Try again."
        }
        return error.localizedDescription
    }

    func beginPullRefresh() {
        // SwiftUI may cancel its refresh task as the pull settles; the reload runs on its own so it isn't cut short.
        Task { await load() }
    }

    /// Copy or Share ticks "Share your link" on the website's getting-started card.
    func noteShared() {
        Task { _ = try? await session.access { try await APIClient.shared.noteLinkShared(token: $0) } }
    }
}

// MARK: - Tab switching

/// Lets a tab send the person to another tab (the Floor's Waiting and crate tiles). MainTabView sets it.
private struct SwitchTabKey: EnvironmentKey {
    static let defaultValue: (AppTab) -> Void = { _ in }
}

/// Tells the tab bar what the Floor just read about the person, so Send shows again after a launch without a
/// connection. MainTabView sets it.
private struct MeLoadedKey: EnvironmentKey {
    static let defaultValue: (Me) -> Void = { _ in }
}

/// Opens one collection inside the Collections tab, from anywhere (owner, 5 Dec). MainTabView sets it.
private struct OpenCollectionKey: EnvironmentKey {
    static let defaultValue: (CollectionSummary) -> Void = { _ in }
}

/// Opens the Queue with one track as the card (a callout's track menu). MainTabView sets it.
private struct OpenInQueueKey: EnvironmentKey {
    static let defaultValue: (Int) -> Void = { _ in }
}

/// Whether the full-screen player is open over the tabs. MainTabView sets it.
private struct PlayerOpenKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var playerOpen: Bool {
        get { self[PlayerOpenKey.self] }
        set { self[PlayerOpenKey.self] = newValue }
    }
    var openInQueue: (Int) -> Void {
        get { self[OpenInQueueKey.self] }
        set { self[OpenInQueueKey.self] = newValue }
    }
    var meLoaded: (Me) -> Void {
        get { self[MeLoadedKey.self] }
        set { self[MeLoadedKey.self] = newValue }
    }
    var switchTab: (AppTab) -> Void {
        get { self[SwitchTabKey.self] }
        set { self[SwitchTabKey.self] = newValue }
    }
    var openCollection: (CollectionSummary) -> Void {
        get { self[OpenCollectionKey.self] }
        set { self[OpenCollectionKey.self] = newValue }
    }
}

// MARK: - Tiles

/// A card-shaped tile; the whole tile is one button when it has somewhere to go.
private struct Tile<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        content
            .padding(16)
            // Side by side, both tiles take the taller one's height.
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.boothCard)
            .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }
}

/// "How FloorTest works" as a green text link with a chevron, 44 pt tall.
private struct HowItWorksLabel: View {
    var body: some View {
        HStack(spacing: 6) {
            Text("How FloorTest works")
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).accessibilityHidden(true)
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Color.cueLimeText)
        .frame(minHeight: 44)
    }
}

/// New accounts only: three steps, the first one a real Share button.
struct StartHere: View {
    let link: URL?
    let onShare: () -> Void
    var body: some View {
        Tile {
            VStack(alignment: .leading, spacing: 12) {
                Eyebrow("Start here")
                ForEach(Array(FloorHome.startSteps.enumerated()), id: \.offset) { index, text in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(index + 1)").font(.readout(.body)).foregroundStyle(Color.mute).accessibilityHidden(true)
                        Text(text).foregroundStyle(Color.bone).fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(minHeight: 44, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Step \(index + 1) of \(FloorHome.startSteps.count): \(text)")
                    if index == 0, link != nil {
                        Button(action: onShare) { Label("Share your link", systemImage: "square.and.arrow.up") }
                            .buttonStyle(FloorButtonStyle(prominent: true))
                    }
                }
                NavigationLink { HowItWorksView() } label: { HowItWorksLabel() }
            }
        }
    }
}

/// What the Your link card says for 5 seconds after its switch moves.
struct LinkNote: Equatable {
    var id = UUID()
    let open: Bool
    /// Still waiting for the server; the switch waits too.
    let pending: Bool
}

/// Your link: the address, the open callout, the Open for tracks switch (board #308), Share link and Copy link.
/// Sharing or copying counts as sharing it.
struct YourLink: View {
    let url: URL
    let onShared: () -> Void
    /// Opens the card preview; Copy link stays right here.
    let onShare: () -> Void
    var planLine: PlanLine.Line? = nil
    var calloutLine: String? = nil
    /// Nil hides the switch.
    var receiving: LinkReceiving? = nil
    var note: LinkNote? = nil
    var onSwitch: (Bool) -> Void = { _ in }
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Eyebrow("Your link")
            Text(verbatim: PublicLink.display(url))
                .font(.readout(.body))
                .foregroundStyle(Color.bone)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            if let planLine {
                Text(verbatim: planLine.words)
                    .font(.subheadline)
                    .foregroundStyle(planLine.nearLimit ? Color.warn : Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let calloutLine {
                Text(verbatim: calloutLine)
                    .font(.subheadline)
                    .foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let receiving { linkSwitch(receiving) }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { buttons }
                VStack(spacing: 12) { buttons }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }

    @ViewBuilder private func linkSwitch(_ link: LinkReceiving) -> some View {
        Toggle(isOn: Binding(get: { !link.paused }, set: { onSwitch($0) })) {
            Text(LinkSwitch.label(open: !link.paused)).font(.body.weight(.semibold)).foregroundStyle(Color.bone)
        }
        .toggleStyle(FTSwitchStyle()) // on and off clearly apart, day and night (owner, 8 Dec; #319)
        .frame(minHeight: 44)
        .disabled(note?.pending == true)
        // One status line, always there, so Share link and Copy link never jump (owner, 5 Dec).
        let status = LinkSwitch.statusLine(link, justOpened: note?.open == true, now: Date().timeIntervalSince1970 * 1000, calendar: .current)
        Text(verbatim: status)
            .font(.subheadline)
            .foregroundStyle(link.paused ? Color.warn : Color.mute)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var buttons: some View {
        Button(action: onShare) { Label("Share link", systemImage: "square.and.arrow.up") }
            .buttonStyle(FloorButtonStyle(prominent: true))
        Button {
            UIPasteboard.general.url = url
            copied = true
            UIAccessibility.post(notification: .announcement, argument: "Link copied")
            onShared()
            Task {
                try? await Task.sleep(for: .seconds(2))
                copied = false
            }
        } label: {
            Label(copied ? "Copied" : "Copy link", systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        .buttonStyle(FloorButtonStyle(prominent: false, onCard: true))
    }
}

/// The skeleton's slow pulse; held still with Reduce Motion.
private struct Pulse: ViewModifier {
    let still: Bool
    @State private var dim = false
    func body(content: Content) -> some View {
        content
            .opacity(dim ? 0.6 : 1)
            .onAppear {
                guard !still else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true }
            }
    }
}

// MARK: - Catch-up list

/// The catch-up rows in one card, divided by inset lines. Each row is one button with one VoiceOver sentence.
/// Rows fade up one after another (40 ms apart) on the first visit of the day only; Reduce Motion makes it a fade.
struct FloorBriefList: View {
    let rows: [FloorBrief.Row]
    var calloutArt: UIImage? = nil
    let open: (FloorBrief.Row) -> Void
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("floorBriefDay") private var lastDay = ""
    @State private var shown = true
    @ScaledMetric(relativeTo: .body) private var iconSize: CGFloat = 36

    var body: some View {
        if !rows.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 {
                        Rectangle().fill(line).frame(height: 1).padding(.leading, 16 + iconSize + 14)
                            .accessibilityHidden(true)
                    }
                    Button { open(row) } label: { label(row) }
                        .buttonStyle(BriefRowStyle())
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(row.title)
                        .accessibilityHint(hint(row))
                        .accessibilityAddTraits(.isButton)
                        .opacity(shown ? 1 : 0)
                        .offset(y: shown || reduceMotion ? 0 : 8)
                        .animation(reduceMotion ? .easeOut(duration: 0.2) : .spring(response: 0.35, dampingFraction: 1).delay(Double(index) * 0.04),
                                   value: shown)
                }
            }
            .background(Color.boothCard)
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(line, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .onAppear(perform: stagger)
        }
    }

    /// Increase Contrast: the Field grey instead of the hairline (behaviour 8).
    private var line: Color { contrast == .increased ? .boothField : .boothLine }

    private func label(_ row: FloorBrief.Row) -> some View {
        HStack(spacing: 14) {
            // A count row leads with its number in a chip, like the new-track banner (owner, 4 Dec); the closing
            // callout keeps its icon square. Over a week stays amber.
            Group {
                if let count = row.count {
                    NewCountChip(text: "\(count)", tint: row.kind == .stale ? .warn : .bone)
                } else if case .callout = row.kind, let calloutArt {
                    // The callout's cover fills the square (owner, 4 Dec: no calendar mark on it).
                    Image(uiImage: calloutArt)
                        .resizable()
                        .scaledToFill()
                        .frame(width: iconSize, height: iconSize)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .accessibilityHidden(true)
                } else {
                    Image(systemName: icon(row.kind))
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Color.bone)
                        .frame(width: iconSize, height: iconSize)
                        .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
            }
            .frame(minWidth: iconSize, alignment: .leading)
            Text(verbatim: row.words)
                .font(.body.weight(.semibold))
                .foregroundStyle(Color.bone)
                .monospacedDigit()
                .contentTransition(.numericText())
                .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.faint)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
    }

    private func icon(_ kind: FloorBrief.Row.Kind) -> String {
        switch kind {
        case .new: "arrow.down.to.line"
        case .stale: "clock"
        case .callout: "calendar"
        case .crate: "list.bullet"
        }
    }

    private func hint(_ row: FloorBrief.Row) -> String {
        switch row.kind {
        case .new, .stale: "Opens the Queue tab"
        case .crate: "Opens the Prepare tab"
        case .callout: "Opens the callout"
        }
    }

    private func stagger() {
        let today = Date.now.formatted(.iso8601.year().month().day())
        guard lastDay != today else { return }
        lastDay = today
        shown = false
        DispatchQueue.main.async { shown = true }
    }
}

/// One slim banner for the place with the most new tracks: "3 new" in a chip, then where (owner, 4 Dec; board #306).
/// Neutral like the rest of the page: green belongs to the selected tab only.
struct NewTracksBanner: View {
    let banner: FloorBanners.Banner
    let open: (FloorBanners.Banner) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { open(banner) } label: {
            HStack(spacing: 12) {
                // At the largest text sizes the chip sits above the words, so the place name isn't cut into scraps.
                let words = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                    : AnyLayout(HStackLayout(spacing: 12))
                words {
                    NewCountChip(text: banner.badge, tint: .primary, fill: .onPrimary)
                    Text(verbatim: banner.place)
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.onPrimary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.onPrimary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 16)
            .frame(minHeight: 60)
            // Filled like the main button, so the newest news stands above the catch-up rows (owner, 4 Dec).
            .background(Color.bannerFill, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(BriefRowStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(banner.title)
        .accessibilityHint(banner.collection == nil ? "Opens the Queue tab" : "Opens the collection")
        .accessibilityAddTraits(.isButton)
    }
}

/// "3 new", on the Floor banner and on each collection's row.
struct NewCountChip: View {
    let text: String
    var tint: Color = .bone
    var fill: Color = .boothRaised
    var body: some View {
        Text(verbatim: text)
            .font(.footnote.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(fill, in: Capsule())
            .fixedSize()
    }
}

/// Touch-down: the row darkens and shrinks a little; release springs back with no bounce. Dragging off cancels
/// (the system button does that) (behaviour 4).
private struct BriefRowStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Color.boothRaised.opacity(0.6) : Color.clear)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.98 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 1), value: configuration.isPressed)
    }
}

/// Contacts, Activity and How it works, below the Your link card (owner, 9 Dec: moved here from Settings). Same card
/// and row look as the brief list above. Contacts and Activity open their own screens (board #506).
struct FloorMoreRows: View {
    var rows = Row.allCases
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .body) private var iconSize: CGFloat = 28

    enum Row: CaseIterable, Identifiable {
        case contacts, activity, howItWorks
        var id: Self { self }
        var title: String {
            switch self {
            case .contacts: "Contacts"
            case .activity: "Activity"
            case .howItWorks: "How it works"
            }
        }
        var icon: String {
            switch self {
            case .contacts: "person.2"
            case .activity: "waveform.path.ecg"
            case .howItWorks: "questionmark.circle"
            }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element) { index, row in
                if index > 0 {
                    Rectangle().fill(line).frame(height: 1).padding(.leading, 16 + iconSize + 14)
                        .accessibilityHidden(true)
                }
                NavigationLink { destination(row) } label: { label(row) }
                    .buttonStyle(BriefRowStyle())
            }
        }
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(line, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var line: Color { contrast == .increased ? .boothField : .boothLine }

    @ViewBuilder private func destination(_ row: Row) -> some View {
        switch row {
        case .howItWorks: HowItWorksView()
        case .contacts: ContactsView()
        case .activity: ActivityView()
        }
    }

    private func label(_ row: Row) -> some View {
        HStack(spacing: 14) {
            Image(systemName: row.icon).foregroundStyle(Color.bone).frame(width: iconSize, height: iconSize)
                .accessibilityHidden(true)
            Text(row.title).font(.body).foregroundStyle(Color.bone)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.mute)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
    }
}
