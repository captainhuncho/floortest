import SwiftUI

/// The Floor is home (floor-queue-spec.md, decision 1a, 29 Nov): a greeting, what's waiting, your crate and your
/// link. Decisions happen only in Queue. The numbers come from GET /api/v1/floor, the link from /me and the crate
/// count from /prepare; each is read on open and on pull to refresh, never in a loop.
struct FloorView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.switchTab) private var switchTab
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State var stats: FloorStats?
    @State var me: Me?
    @State var crate = 0
    @State var error: String?
    @State var offline = false
    @State var loading = true
    @State var refreshing = false
    /// Set only when loading takes longer than `skeletonDelay`, so a fast load never flashes the skeleton.
    @State var showSkeleton = false
    @State var stillLoading = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) { content }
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
            .task { await load(showLoading: true) }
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
                StartHere(link: link, onShared: noteShared)
            } else {
                tiles(stats)
                linkCard
                howItWorksLink
            }
        } else {
            failed
            // Offline with a link already read: the card still works (sharing needs no connection to FloorTest).
            linkCard
        }
    }

    // MARK: Parts

    private func header(_ stats: FloorStats) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: FloorHome.greeting(stats: stats, firstName: me?.firstName, hour: Calendar.current.component(.hour, from: .now)))
                .font(.title.weight(.bold))
                .foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
            Text(FloorHome.summary(stats))
                .font(.subheadline)
                .foregroundStyle(Color.mute)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private var link: URL? { me?.handle.flatMap { PublicLink.url(host: APIClient.shared.host, handle: $0) } }

    @ViewBuilder private var linkCard: some View {
        if let link { YourLink(url: link, onShared: noteShared) }
    }

    private var howItWorksLink: some View {
        NavigationLink { HowItWorksView() } label: { HowItWorksLabel() }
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
        async let floorRead = read { try await APIClient.shared.floor(token: $0) }
        async let meRead = read { try await APIClient.shared.me(token: $0) }
        async let crateRead = read { try await APIClient.shared.prepare(token: $0) }
        let (floor, person, kept) = await (floorRead, meRead, crateRead)
        if case .success(let value) = person { me = value }
        if case .success(let value) = kept { crate = value.tracks.count }
        switch floor {
        case .success(let value):
            stats = value
            error = nil
            offline = false
        case .failure(let failure):
            offline = Self.isOffline(failure)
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

extension FloorView {
    /// Waiting and the crate side by side (owner, 30 Nov), each half the row and the same height; stacked at the
    /// accessibility text sizes. Waiting alone fills the row.
    @ViewBuilder func tiles(_ stats: FloorStats) -> some View {
        let waiting = WaitingTile(stats: stats) { switchTab(.queue) }
        if let line = FloorHome.crateLine(crate) {
            let kept = CrateTile(line: line) { switchTab(.prepare) }
            if typeSize.isAccessibilitySize {
                VStack(spacing: 12) { waiting; kept }
            } else {
                HStack(alignment: .top, spacing: 12) { waiting; kept }.fixedSize(horizontal: false, vertical: true)
            }
        } else {
            waiting
        }
    }
}

/// Lets a tab send the person to another tab (the Floor's Waiting and crate tiles). MainTabView sets it.
private struct SwitchTabKey: EnvironmentKey {
    static let defaultValue: (AppTab) -> Void = { _ in }
}

extension EnvironmentValues {
    var switchTab: (AppTab) -> Void {
        get { self[SwitchTabKey.self] }
        set { self[SwitchTabKey.self] = newValue }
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

/// The button look inside a tile (the tile itself is the button, so this is only its label).
private struct TileAction: View {
    let title: String
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Text(title)
            .font(.body.weight(.semibold))
            // Half a phone is narrow: shrink a little, then wrap, never cut off.
            .lineLimit(2)
            .minimumScaleFactor(0.9)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 8)
            .foregroundStyle(Color.bone)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(Color.boothRaised)
            // At night the raised fill is close to the card's, so the Field edge marks the button (3:1).
            .overlay {
                if scheme == .dark {
                    RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothField, lineWidth: 1)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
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

struct WaitingTile: View {
    let stats: FloorStats
    let review: () -> Void
    var body: some View {
        if stats.waiting > 0 {
            Button(action: review) {
                Tile {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(stats.waiting)").font(.system(size: 34, weight: .semibold, design: .monospaced))
                            Text("waiting").font(.headline)
                        }
                        .foregroundStyle(Color.bone)
                        if let stale = FloorHome.staleLine(stats) {
                            Label(stale, systemImage: "clock").font(.subheadline).foregroundStyle(Color.warn)
                        }
                        Spacer(minLength: 0)
                        TileAction(title: "Review in Queue")
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(FloorHome.waitingLabel(stats))
            .accessibilityHint("Opens the Queue tab")
            .accessibilityAddTraits(.isButton)
        } else {
            Tile { Text("Nothing waiting").font(.headline).foregroundStyle(Color.bone) }
        }
    }
}

struct CrateTile: View {
    let line: String
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            Tile {
                VStack(alignment: .leading, spacing: 10) {
                    Text(line).font(.headline).foregroundStyle(Color.bone)
                    Spacer(minLength: 0)
                    TileAction(title: "Open Prepare")
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line)
        .accessibilityHint("Opens the Prepare tab")
        .accessibilityAddTraits(.isButton)
    }
}

/// New accounts only: three steps, the first one a real Share button.
struct StartHere: View {
    let link: URL?
    let onShared: () -> Void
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
                    if index == 0, let link {
                        ShareLink(item: link) { Label("Share your link", systemImage: "square.and.arrow.up") }
                            .buttonStyle(FloorButtonStyle(prominent: true))
                            .simultaneousGesture(TapGesture().onEnded { onShared() })
                    }
                }
                NavigationLink { HowItWorksView() } label: { HowItWorksLabel() }
            }
        }
    }
}

/// Your link: the address, Share link and Copy link. Either one counts as sharing it.
struct YourLink: View {
    let url: URL
    let onShared: () -> Void
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Eyebrow("Your link")
            Text(verbatim: PublicLink.display(url))
                .font(.readout(.body))
                .foregroundStyle(Color.bone)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { buttons }
                VStack(spacing: 12) { buttons }
            }
            Text(FloorHome.linkHelp).font(.footnote).foregroundStyle(Color.faint)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }

    @ViewBuilder private var buttons: some View {
        ShareLink(item: url) { Label("Share link", systemImage: "square.and.arrow.up") }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .simultaneousGesture(TapGesture().onEnded { onShared() })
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
