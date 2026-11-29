import SwiftUI

struct FloorView: View {
    @EnvironmentObject var session: SessionStore
    /// The menu's shared player, so one track plays at a time across tabs.
    @EnvironmentObject var player: PlayerStore
    @State var tracks: [FloorTrack] = []; @State var error: String?; @State var loading = true; @State var refreshing = false
    /// Set only when loading takes longer than `skeletonDelay`, so a fast load never flashes the skeleton.
    @State var showSkeleton = false
    /// The getting-started card's steps, or nil when the server says the card is gone (or it couldn't be read).
    @State var steps: [StartStep]?
    /// The person's public link, shown with Copy and Share.
    @State var link: URL?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        // Signing out stops the sound in MainTabView, which holds the player for every tab; switching tabs keeps it.
        floor
    }

    private var floor: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                if let steps { GettingStartedCard(steps: steps) }
                if let link { YourLink(url: link, onShared: noteShared) }
                Group {
                    if loading {
                        if showSkeleton { skeleton } else { Color.clear.accessibilityHidden(true) }
                    }
                    else if let track = tracks.first { card(track) }
                    else {
                        VStack(spacing: 12) {
                            Image(systemName: error == nil ? "checkmark.circle" : "wifi.exclamationmark")
                                .font(.largeTitle)
                                .foregroundStyle(error == nil ? Color.cueLimeText : Color.danger)
                                .accessibilityHidden(true)
                            Text(error == nil ? "Floor clear" : "Could not refresh")
                                .font(.title2.bold()).foregroundStyle(Color.bone)
                            Text(error ?? "There are no tracks waiting for a decision.")
                                .foregroundStyle(Color.mute)
                                .multilineTextAlignment(.center)
                            if error != nil {
                                Button("Try again") { Task { await load() } }
                                    .buttonStyle(FloorButtonStyle(prominent: false))
                                    .padding(.top, 6)
                                    .disabled(refreshing)
                            }
                        }
                    }
                }
                }
                .padding(16)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity, minHeight: 520)
            }
                .refreshable { beginPullRefresh() }
                .background(Color.boothBlack)
                .navigationTitle("The Floor")
                .toolbarBackground(Color.boothBlack, for: .navigationBar)
                // Sent lives in Prepare & send and Sign out in Settings now (owner, 27 Nov).
                .toolbar { TopRightButtons() }
                .task { await load(showLoading: true) }
                .task(id: loading) {
                    guard loading else { showSkeleton = false; return }
                    try? await Task.sleep(for: Self.skeletonDelay)
                    if loading { showSkeleton = true }
                }
        }
    }
    /// A load shorter than this shows nothing in the card's place, then the card; longer shows the skeleton.
    static let skeletonDelay: Duration = .milliseconds(300)
    /// Stand-in words of about a real track's length; only their shapes show (redacted), never as text.
    static let placeholder = FloorTrack(id: -1, title: "Track title goes here", artist: "Artist name", genre: "Genre",
                                        bpm: 124, duration: 240, setsOk: false, createdAt: 0, sender: "Sender name",
                                        collection: nil, audio: "")

    /// While the Floor loads: the real card drawn with stand-in words as placeholder shapes, so the rows, spacing
    /// and header are the same and nothing moves when the track swaps in. Nothing private; no taps; a slow pulse
    /// unless Reduce Motion. VoiceOver hears one "Loading the Floor".
    var skeleton: some View {
        card(Self.placeholder)
            .redacted(reason: .placeholder)
            .disabled(true)
            .allowsHitTesting(false)
            .modifier(Pulse(still: reduceMotion))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading the Floor")
    }

    func card(_ track: FloorTrack) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Eyebrow(track.artist)
                Text(track.title)
                    .font(.title2.weight(.bold))
                    .foregroundStyle(Color.bone)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    Text([track.genre, track.sender].filter { !$0.isEmpty }.joined(separator: " · "))
                        .foregroundStyle(Color.faint)
                    if let bpm = track.bpm {
                        Text("\(Int(bpm)) BPM").font(.readout()).foregroundStyle(Color.mute)
                    }
                }
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
            }
            Button { Task { await play(track) } } label: {
                Label(
                    player.trackID == track.id && player.playing ? "Pause" : "Play",
                    systemImage: player.trackID == track.id && player.playing ? "pause.fill" : "play.fill"
                )
            }
            .buttonStyle(FloorButtonStyle(prominent: false))
            .accessibilityHint(player.trackID == track.id && player.playing ? "Pauses this track" : "Starts this track")
            playbackProgress(track)
            ViewThatFits(in: .horizontal) {
                decisionButtons(track, vertical: false)
                decisionButtons(track, vertical: true)
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Color.danger) }
        }
        .padding(16)
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }
    @ViewBuilder
    func decisionButtons(_ track: FloorTrack, vertical: Bool) -> some View {
        let buttons = Group {
            Button { Task { await decide(track, "passed") } } label: {
                Label("Not for me", systemImage: "xmark")
            }
            .buttonStyle(FloorButtonStyle(prominent: false))
            .accessibilityHint("Removes this track from The Floor")
            Button { Task { await decide(track, "kept") } } label: {
                Label("Keep", systemImage: "checkmark")
            }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .accessibilityHint("Keeps this track and advances to the next one")
        }
        if vertical {
            VStack(spacing: 12) { buttons }
        } else {
            HStack(spacing: 12) { buttons }
        }
    }
    @ViewBuilder
    func playbackProgress(_ track: FloorTrack) -> some View {
        let elapsed = player.trackID == track.id ? player.elapsed : 0
        let duration = player.trackID == track.id ? (player.duration ?? track.duration) : track.duration
        VStack(spacing: 6) {
            ProgressView(value: duration.flatMap { $0 > 0 ? min(elapsed / $0, 1) : nil } ?? 0)
                .tint(Color.cueLimeText)
            HStack {
                Text(playbackTime(elapsed))
                Spacer()
                Text(duration.map(playbackTime) ?? "—:—")
            }
            .font(.readout(.caption))
            .foregroundStyle(Color.faint)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Playback progress")
        .accessibilityValue(duration.map { "\(playbackTime(elapsed)) of \(playbackTime($0))" } ?? playbackTime(elapsed))
    }
    func playbackTime(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "0:00" }
        let whole = Int(seconds.rounded(.down))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }
    func load(showLoading: Bool = false) async {
        guard !refreshing else { return }
        refreshing = true
        if showLoading { loading = true }
        error = nil
        defer { refreshing = false; loading = false }
        // The card and the link are extras: if they can't be read the Floor still loads, without them.
        Task { await loadExtras() }
        do {
            tracks = try await session.access { try await APIClient.shared.queue(token: $0) }
        } catch is CancellationError {
            self.error = "The refresh was interrupted. Try again."
        } catch let urlError as URLError where urlError.code == .cancelled {
            self.error = "The refresh was interrupted. Try again."
        } catch {
            self.error = error.localizedDescription
        }
    }
    func loadExtras() async {
        steps = try? await session.access { try await APIClient.shared.gettingStarted(token: $0) }
        if let handle = try? await session.access({ try await APIClient.shared.myHandle(token: $0) }) {
            link = PublicLink.url(host: APIClient.shared.host, handle: handle)
        }
    }
    /// Copy or Share ticks "Share your link" on the server, then the card is read again so the tick shows.
    func noteShared() {
        Task {
            _ = try? await session.access { try await APIClient.shared.noteLinkShared(token: $0) }
            steps = try? await session.access { try await APIClient.shared.gettingStarted(token: $0) }
        }
    }
    func beginPullRefresh() {
        // SwiftUI may cancel its refresh task as the pull gesture settles. Keep the
        // network request in an independent task so releasing the gesture cannot
        // turn a successful reload into URLError.cancelled.
        Task { await load() }
    }
    func play(_ track: FloorTrack) async {
        do { player.toggle(track, url: try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }) }
        catch { self.error = error.localizedDescription }
    }
    func decide(_ track: FloorTrack, _ decision: String) async {
        do { try await session.access { try await APIClient.shared.decide(trackID: track.id, decision: decision, token: $0) }; player.stop(); tracks.removeAll { $0.id == track.id } }
        catch { self.error = error.localizedDescription }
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


/// Getting started (web card, board #122): the five steps, ticked from what the person has really done. The server
/// decides when it shows; the app only lists the steps.
struct GettingStartedCard: View {
    let steps: [StartStep]
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("Getting started").font(.headline).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Text(StartCard.progress(steps)).font(.footnote).foregroundStyle(Color.mute)
            }
            ForEach(steps) { step in
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: step.done ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(step.done ? Color.bone : Color.faint)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.label).font(.subheadline.weight(.semibold))
                            .foregroundStyle(step.done ? Color.mute : Color.bone)
                            .strikethrough(step.done, color: Color.mute)
                        if !step.done {
                            Text(step.hint).font(.footnote).foregroundStyle(Color.faint)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(step.done ? "Done" : "To do")
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }
}

/// Your link, as on the website's Floor: the address, Copy and Share. Either one counts as sharing it.
struct YourLink: View {
    let url: URL
    let onShared: () -> Void
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your link").font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
            Text(PublicLink.display(url))
                .font(.readout())
                .foregroundStyle(Color.bone)
                .lineLimit(1).truncationMode(.middle)
                .textSelection(.enabled)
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

    @ViewBuilder private var buttons: some View {
        Button {
            UIPasteboard.general.url = url
            copied = true
            UIAccessibility.post(notification: .announcement, argument: "Link copied")
            onShared()
        } label: {
            Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
        }
        .buttonStyle(FloorButtonStyle(prominent: false))
        ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .simultaneousGesture(TapGesture().onEnded { onShared() })
    }
}
