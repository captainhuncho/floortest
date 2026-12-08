import SwiftUI
import UIKit

/// Queue (floor-queue-spec.md, Queue, with nothing-hidden-changes.md 3): one card per track. Tap the artwork to play
/// or pause (no autoplay); swipe right to Keep, left for Not for me, or use the pinned bar. The last decision is held,
/// not sent, until the next one (or until the screen goes away), so the bar's Undo never needs the server.
struct QueueView: View {
    static let toastSeconds: UInt64 = 5

    @EnvironmentObject var session: SessionStore
    @ObservedObject var player: PlayerStore
    /// Opens the Floor tab, where the share link is. Nil hides "Share your link".
    var openFloor: (() -> Void)? = nil
    /// Tells the menu which track is on top, so the mini player can step aside for it (decision 6A).
    var onTopCard: (Int?) -> Void = { _ in }
    /// Keep or Not for me chosen in the full player; carried out here so it gets the same Undo hold and toast.
    var decisionRequest: Binding<QueueDecisionRequest?> = .constant(nil)
    @AppStorage("queueSwipeHintSeen") private var hintSeen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.displayScale) private var displayScale
    @Environment(\.scenePhase) private var scenePhase
    @State private var deck = QueueDeck()
    @State private var loaded = false
    @State private var refreshing = false
    @State private var error: String?
    @State private var drag: CGFloat = 0
    @State private var exitEdge: Edge = .trailing
    @State private var toast: String?
    @State private var toastTask: Task<Void, Never>?
    @State private var art: [Int: UIImage] = [:]
    @State private var artTried: Set<Int> = []
    @State private var artSide: CGFloat = 0
    @State private var barHeight: CGFloat = 0
    @State private var controlFrames: [CGRect] = []

    var body: some View {
        GeometryReader { geo in
            let screen = geo.size.height + geo.safeAreaInsets.top + geo.safeAreaInsets.bottom
            let inScroll = QueueLayout.buttonsInScroll(
                barHeight: barHeight, screenHeight: screen, accessibilitySize: typeSize.isAccessibilitySize
            )
            let side = CGFloat(QueueLayout.artSide(
                cardWidth: min(geo.size.width, 560) - 32,
                containerHeight: geo.size.height,
                accessibilitySize: typeSize.isAccessibilitySize
            ))
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    content(side: side)
                    if showBar, inScroll { barContent }
                }
                .padding(16)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .safeAreaInset(edge: .bottom) {
                if showBar, !inScroll { pinnedBar }
            }
            .onAppear { artSide = side }
            .onChange(of: side) { artSide = $0 }
        }
        .onPreferenceChange(QueueBarHeight.self) { barHeight = $0 }
        .refreshable { Task { await load() } }
        .background(Color.boothBlack)
        .navigationTitle("Queue")
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task { if !loaded { await load() } }
        .task(id: deck.tracks.prefix(2).map(\.id)) { await loadArt() }
        .onDisappear { flush() }
        .onChange(of: scenePhase) { phase in if phase != .active { flush() } }
        .onAppear { onTopCard(deck.current?.id); takeDecisionRequest() }
        .onChange(of: deck.current?.id) { onTopCard($0) }
        .onChange(of: decisionRequest.wrappedValue) { _ in takeDecisionRequest() }
        .onChange(of: loaded) { _ in takeDecisionRequest() }
    }

    private func takeDecisionRequest() {
        // Held until the Queue has loaded, so a choice made before the tab first opens isn't lost.
        guard loaded, let request = decisionRequest.wrappedValue else { return }
        decisionRequest.wrappedValue = nil
        // Only for the card on top; anything else (the Queue changed meanwhile) is dropped rather than guessed.
        guard deck.current?.id == request.trackID else { return }
        decide(request.decision)
    }

    @ViewBuilder private func content(side: CGFloat) -> some View {
        if !loaded {
            skeleton(side: side)
        } else if let track = deck.current {
            if !hintSeen {
                Text("Swipe right to keep, left for not for me. Tap the artwork to play.")
                    .font(.footnote).foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
            }
            card(track, side: side)
                .id(track.id)
                .transition(.asymmetric(insertion: .opacity, removal: reduceMotion ? .opacity : .move(edge: exitEdge)))
            if let waiting = QueueCopy.waiting(deck.tracks.count) {
                Text(verbatim: waiting).font(.footnote).foregroundStyle(Color.faint).frame(maxWidth: .infinity)
            }
            if let error {
                Text(verbatim: error).font(.footnote).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            empty
        }
    }

    // MARK: Card

    private func card(_ track: FloorTrack, side: CGFloat) -> some View {
        let loadedHere = player.trackID == track.id
        return QueueCard(
            track: track,
            art: art[track.id],
            artSide: side,
            loaded: loadedHere,
            playing: loadedHere && player.playing,
            elapsed: loadedHere ? player.elapsed : 0,
            duration: loadedHere ? (player.duration ?? track.duration) : track.duration,
            drag: drag,
            onSeek: loadedHere ? { player.seek(to: $0) } : nil,
            onPlay: { Task { await play(track) } },
            onDecide: decide
        )
        .offset(x: drag)
        .rotationEffect(.degrees(reduceMotion ? 0 : Double(drag) / 25), anchor: .bottom)
        .gesture(swipe)
        .onPreferenceChange(QueueControlFrames.self) { controlFrames = $0 }
    }

    /// Horizontal only, so a vertical drag still scrolls and pulls to refresh.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 20, coordinateSpace: .global)
            .onChanged { value in
                guard QueueSwipe.cardOwnsDrag(start: value.startLocation, controls: controlFrames),
                      abs(value.translation.width) > abs(value.translation.height) else { return }
                drag = value.translation.width
            }
            .onEnded { value in
                let decision = drag == 0 ? nil : QueueSwipe.decision(
                    translation: value.translation.width,
                    predictedEnd: value.predictedEndTranslation.width
                )
                if let decision {
                    decide(decision)
                } else {
                    withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 1)) { drag = 0 }
                }
            }
    }

    // MARK: Decision bar

    private var showBar: Bool { loaded && (deck.current != nil || deck.pending != nil) }

    /// Pinned above the tab bar: Booth Black with a top hairline.
    private var pinnedBar: some View {
        barContent
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(Color.boothBlack)
            .overlay(alignment: .top) { Rectangle().fill(Color.boothLine).frame(height: 1) }
    }

    private var barContent: some View {
        VStack(spacing: 8) {
            if let toast { toastView(toast) }
            buttons.background(GeometryReader { Color.clear.preference(key: QueueBarHeight.self, value: $0.size.height) })
        }
    }

    /// The announcement after a decision. Undo itself stays in the bar until the next decision.
    private func toastView(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.footnote)
            .foregroundStyle(Color.bone)
            .lineLimit(2)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 14)
            .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            .transition(.opacity)
            .accessibilityHidden(true) // VoiceOver hears the same words as an announcement.
    }

    /// Side by side; stacked at accessibility sizes.
    private var buttons: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            // Always in the bar, so Undo is never hidden; it works until the next decision.
            Button { undo() } label: {
                Text("Undo")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(deck.pending == nil ? Color.faint : Color.cueLimeText)
                    .padding(.horizontal, 8)
                    .frame(minWidth: 44, minHeight: 48)
                    .contentShape(Rectangle())
            }
            .disabled(deck.pending == nil)
            .accessibilityHint(Text(verbatim: deck.pending.map { "Puts \($0.track.title) back on top" } ?? "Nothing to undo yet"))
            if deck.current != nil {
                Button("Not for me") { decide("passed") }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    .accessibilityHint("Removes this track from the Queue")
                Button("Keep") { decide("kept") }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .accessibilityHint("Keeps this track and shows the next one")
            }
        }
    }

    // MARK: Decisions

    private func decide(_ decision: String) {
        guard let track = deck.current else { return }
        if player.trackID == track.id { player.stop() }
        hintSeen = true
        error = nil
        exitEdge = decision == "kept" ? .trailing : .leading
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        var earlier: QueueDeck.Pending?
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 0.85)) {
            earlier = deck.decide(decision)
            drag = 0
        }
        if let earlier { Task { await send(earlier) } }
        guard let held = deck.pending else { return }
        showToast(QueueCopy.toast(held))
        let words = QueueCopy.announcement(after: held, next: deck.current)
        Task {
            // After the card swap, so moving focus doesn't cut it off.
            try? await Task.sleep(nanoseconds: 350_000_000)
            UIAccessibility.post(notification: .announcement, argument: words)
        }
    }

    private func showToast(_ text: String) {
        toastTask?.cancel()
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { toast = text }
        toastTask = Task {
            try? await Task.sleep(nanoseconds: Self.toastSeconds * 1_000_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { toast = nil }
        }
    }

    private func undo() {
        toastTask?.cancel()
        toast = nil
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 1)) { deck.undo() }
    }

    /// Sends the held decision now: when the screen goes away or the app leaves the foreground.
    private func flush() {
        toastTask?.cancel()
        toast = nil
        if let due = deck.commit() { Task { await send(due) } }
    }

    private func send(_ pending: QueueDeck.Pending) async {
        do {
            try await session.access {
                try await APIClient.shared.decide(trackID: pending.track.id, decision: pending.decision, token: $0)
            }
        } catch {
            deck.restore(pending)
            self.error = QueueCopy.saveFailed(error)
        }
    }

    // MARK: Loading

    private func load() async {
        guard !refreshing else { return }
        refreshing = true
        defer { refreshing = false; loaded = true }
        do {
            deck.replace(with: try await session.access { try await APIClient.shared.queue(token: $0) })
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Artwork for the current and next track only; the rest is let go. A failure keeps the placeholder, silently.
    private func loadArt() async {
        let wanted = Array(deck.tracks.prefix(2))
        let ids = Set(wanted.map(\.id))
        art = art.filter { ids.contains($0.key) }
        for track in wanted where art[track.id] == nil && !artTried.contains(track.id) {
            guard let url = APIClient.shared.artURL(track.art, size: .original) else { continue }
            artTried.insert(track.id)
            guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
                  !Task.isCancelled
            else { continue }
            art[track.id] = QueueArtLoader.image(data, side: artSide, scale: displayScale)
        }
    }

    private func play(_ track: FloorTrack) async {
        let item = PlayerItem(track: track) {
            try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }
        }
        if !(await player.play(item, origin: .queue)) { error = "That track couldn't play. Try again." }
    }

    // MARK: States

    /// Still shapes of the card: art and three bars. No movement, so nothing to turn off for Reduce Motion.
    private func skeleton(side: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Color.boothRaised.frame(width: side, height: side).frame(maxWidth: .infinity)
            VStack(alignment: .leading, spacing: 10) {
                ForEach([0.35, 0.8, 0.55], id: \.self) { share in
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(Color.boothRaised)
                        .frame(height: 14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .scaleEffect(x: share, y: 1, anchor: .leading)
                }
            }
            .padding(16)
        }
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the Queue")
    }

    private var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: error == nil ? "checkmark.circle" : "wifi.exclamationmark")
                .font(.largeTitle)
                .foregroundStyle(error == nil ? Color.faint : Color.danger)
                .accessibilityHidden(true)
            Text(error == nil ? "All caught up" : "Could not refresh")
                .font(.title2.bold()).foregroundStyle(Color.bone)
            Group {
                if let error { Text(verbatim: error) } else { Text("There are no tracks waiting for a decision.") }
            }
            .foregroundStyle(Color.mute)
            .multilineTextAlignment(.center)
            if error != nil {
                Button("Try again") { Task { await load() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    .disabled(refreshing)
            } else if let openFloor {
                Button("Share your link", action: openFloor)
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        }
        .frame(maxWidth: .infinity, minHeight: 360)
    }
}

/// Where the card's controls (scrubber, play button) sit on screen, so a drag that starts on one never swipes.
struct QueueControlFrames: PreferenceKey {
    static var defaultValue: [CGRect] = []
    static func reduce(value: inout [CGRect], nextValue: () -> [CGRect]) { value += nextValue() }
}

extension View {
    /// Reports this control's frame to the card's swipe, which then leaves drags that start here alone.
    func queueControlFrame() -> some View {
        background(GeometryReader { Color.clear.preference(key: QueueControlFrames.self, value: [$0.frame(in: .global)]) })
    }
}

/// The decision buttons' height, for the 40% rule at accessibility sizes.
private struct QueueBarHeight: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// A Keep or Not for me made in the full player, for one Queue track.
struct QueueDecisionRequest: Equatable {
    let trackID: Int
    let decision: String
}
