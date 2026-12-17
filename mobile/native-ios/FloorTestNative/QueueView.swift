import SwiftUI
import UIKit

/// Queue (owner, 8 Dec makeover): a small "N waiting · M min" line, the top track as a card, then Up next as a
/// tracklist. Tap the artwork to play or pause (no autoplay). Swipe right to Keep, left for Not for me, up for Later
/// (the track goes to the end with a mark, on the phone only), or use the floating ✓ and ✕. The last choice is held,
/// not sent, until the next one (or until the screen goes away), so Undo never needs the server.
struct QueueView: View {
    /// How many Up next covers load at once; the rest show the placeholder until they move up.
    static let rowArtLimit = 20
    /// Callout covers fetched ahead, so a card from that callout shows its cover the moment it reaches the top.
    static let calloutCoverLimit = 6

    @EnvironmentObject var session: SessionStore
    @ObservedObject var player: PlayerStore
    /// Opens the Floor tab, where the share link is. Nil hides "Share your link".
    var openFloor: (() -> Void)? = nil
    /// Tells the menu which track is on top, so the mini player can step aside for it (decision 6A).
    var onTopCard: (Int?) -> Void = { _ in }
    /// Keep or Not for me chosen in the full player; carried out here so it gets the same Undo hold and toast.
    var decisionRequest: Binding<QueueDecisionRequest?> = .constant(nil)
    /// Open in Queue from a callout's track menu: that track becomes the card, nothing plays by itself.
    var focusRequest: Binding<Int?> = .constant(nil)
    @AppStorage("queueSwipeHintSeen") private var hintSeen = false
    /// The ✓ and ✕ tucked off the right edge; remembered on this phone.
    @AppStorage("queueButtonsTucked") private var tucked = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.displayScale) private var displayScale
    @Environment(\.scenePhase) private var scenePhase
    @State private var deck = QueueDeck()
    @State private var loaded = false
    @State private var refreshing = false
    @State private var error: String?
    @State private var drag: CGSize = .zero
    @State private var swiping = false
    @State private var exitEdge: Edge = .trailing
    @State private var toast: String?
    /// Large covers by cover path: one callout cover is fetched once and shared by every card from that callout.
    @State private var art: [String: UIImage] = [:]
    @State private var artTried: Set<String> = []
    /// The person's callouts, for the cover of a track that has no artwork of its own.
    @State private var callouts: [CollectionSummary] = []
    @State private var rowArt: [Int: UIImage] = [:]
    @State private var rowArtTried: Set<Int> = []
    @State private var artSide: CGFloat = 0
    /// The card's width: covers are decoded at this size, since they fill the card's width.
    @State private var cardWidth: CGFloat = 0
    @State private var controlFrames: [CGRect] = []
    @State private var scrolling = false
    @State private var scrollIdle: Task<Void, Never>?

    var body: some View {
        GeometryReader { geo in
            let side = CGFloat(QueueLayout.artSide(
                cardWidth: min(geo.size.width, 560) - 32,
                // Height plus the bottom bars, which stays the same when the mini player comes and goes,
                // so the card never changes size when a track starts (owner, 8 Dec).
                containerHeight: geo.size.height + geo.safeAreaInsets.bottom,
                accessibilitySize: typeSize.isAccessibilitySize
            ))
            VStack(spacing: 0) {
                // The hero card stays put; only Up next scrolls, and its rows slide under the card (owner, 8 Dec).
                if loaded, let track = deck.current {
                    VStack(alignment: .leading, spacing: 16) { hero(track, side: side) }
                        .padding([.horizontal, .top], 16)
                        .frame(maxWidth: 560)
                        .frame(maxWidth: .infinity)
                }
                list(side: side)
            }
            .overlay(alignment: .bottomTrailing) { floating }
            .onAppear { artSide = side; cardWidth = min(geo.size.width, 560) - 32 }
            .onChange(of: side) { artSide = $0 }
            .onChange(of: geo.size.width) { cardWidth = min($0, 560) - 32 }
        }
        .refreshable { Task { await load() } }
        .background(Color.boothBlack)
        .navigationTitle("Queue")
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task { if !loaded { await load() } }
        .task(id: deck.tracks.map(\.id) + [callouts.count]) { await loadArt() }
        .task(id: deck.upNext.prefix(Self.rowArtLimit).map(\.id) + [callouts.count]) { await loadRowArt() }
        .onDisappear { flush() }
        .onChange(of: scenePhase) { phase in if phase != .active { flush() } }
        .onAppear {
            onTopCard(deck.current?.id)
            takeDecisionRequest()
            takeFocusRequest()
            player.queueTrackEnded = { id in await playNextAfterEnd(id) }
        }
        .onChange(of: deck.current?.id) { onTopCard($0) }
        .onChange(of: decisionRequest.wrappedValue) { _ in takeDecisionRequest() }
        .onChange(of: loaded) { _ in takeDecisionRequest(); takeFocusRequest() }
        .onChange(of: focusRequest.wrappedValue) { _ in takeFocusRequest() }
    }

    /// Held until the Queue has loaded. A track not in the list yet (it arrived since) is read fresh first; one that
    /// isn't waiting any more leaves the card as it is.
    private func takeFocusRequest() {
        guard loaded, let id = focusRequest.wrappedValue else { return }
        focusRequest.wrappedValue = nil
        if deck.tracks.contains(where: { $0.id == id }) { deck.playFirst(id); return }
        Task {
            await load()
            deck.playFirst(id)
        }
    }

    private func takeDecisionRequest() {
        // Held until the Queue has loaded, so a choice made before the tab first opens isn't lost.
        guard loaded, let request = decisionRequest.wrappedValue else { return }
        decisionRequest.wrappedValue = nil
        // Only for the card on top; anything else (the Queue changed meanwhile) is dropped rather than guessed.
        guard deck.current?.id == request.trackID else { return }
        decide(request.decision)
    }

    /// The buttons fade while the page moves and come back once it rests.
    private func noteScroll() {
        guard loaded else { return }
        if !scrolling { scrolling = true }
        scrollIdle?.cancel()
        scrollIdle = Task {
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            scrolling = false
        }
    }

    /// Up next (or the skeleton, or the empty state) in the page's only scroll view.
    private func list(side: CGFloat) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !loaded {
                    skeleton(side: side)
                } else if deck.current != nil {
                    upNext
                } else {
                    empty
                }
            }
            .padding(16)
            // Room under the last row, so the floating buttons never sit on it.
            .padding(.bottom, deck.current == nil ? 0 : 112)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(GeometryReader {
                Color.clear.preference(key: QueueScrollOffset.self, value: $0.frame(in: .named("queueScroll")).minY)
            })
        }
        .coordinateSpace(name: "queueScroll")
        .onPreferenceChange(QueueScrollOffset.self) { _ in noteScroll() }
        // A short fade at the top, so rows read as passing under the card rather than being cut.
        .mask(VStack(spacing: 0) {
            LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: 12)
            Color.black
        })
    }

    /// The summary, the first-time hint, the card and any error: pinned above Up next.
    @ViewBuilder private func hero(_ track: FloorTrack, side: CGFloat) -> some View {
        if let summary = QueueCopy.summary(deck.tracks) {
            Text(verbatim: summary).font(.footnote).foregroundStyle(Color.faint)
        }
        if !hintSeen {
            Text("Swipe right to keep, left for not for me, up for later. Tap the artwork to play.")
                .font(.footnote).foregroundStyle(Color.mute)
                .fixedSize(horizontal: false, vertical: true)
        }
        card(track, side: side)
            .id(track.id)
            .transition(.asymmetric(insertion: .opacity, removal: reduceMotion ? .opacity : .move(edge: exitEdge)))
        if let error {
            Text(verbatim: error).font(.footnote).foregroundStyle(Color.danger)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Card

    private func card(_ track: FloorTrack, side: CGFloat) -> some View {
        let loadedHere = player.trackID == track.id
        return QueueCard(
            track: track,
            art: QueueCover.path(for: track, callouts: callouts).flatMap { art[$0] },
            artSide: side,
            playing: loadedHere && player.playing,
            drag: drag,
            onPlay: { Task { await play(track) } },
            onDecide: decide,
            onLater: putOff,
            swipe: swipe(track)
        )
        .offset(x: drag.width, y: drag.height)
        .rotationEffect(.degrees(reduceMotion ? 0 : Double(drag.width) / 25), anchor: .bottom)
        .onPreferenceChange(QueueControlFrames.self) { controlFrames = $0 }
    }

    /// Tap and swipe in one: a touch that barely moves plays or pauses; sideways decides, up puts off. It starts at
    /// once, so a drag that begins on the artwork or words belongs to the card and the page scrolls from below it.
    private func swipe(_ track: FloorTrack) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .onChanged { value in
                guard QueueSwipe.cardOwnsDrag(start: value.startLocation, controls: controlFrames) else { return }
                let t = value.translation
                if !swiping, hypot(t.width, t.height) < 12 { return }
                swiping = true
                drag = abs(t.width) > abs(t.height)
                    ? CGSize(width: t.width, height: 0)
                    : CGSize(width: 0, height: min(0, t.height))
            }
            .onEnded { value in
                defer { swiping = false }
                guard swiping else {
                    if QueueSwipe.cardOwnsDrag(start: value.startLocation, controls: controlFrames) {
                        Task { await play(track) }
                    }
                    return
                }
                let t = value.translation, p = value.predictedEndTranslation
                let laterDistance = QueueSwipe.laterDistance(artSide: Double(artSide))
                if drag.height < 0, QueueSwipe.later(dx: t.width, dy: t.height, required: laterDistance) {
                    putOff()
                } else if drag.width != 0,
                          let decision = QueueSwipe.decision(translation: t.width, predictedEnd: p.width) {
                    decide(decision)
                } else {
                    withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 1)) {
                        drag = .zero
                    }
                }
            }
    }

    // MARK: Up next

    @ViewBuilder private var upNext: some View {
        let rows = deck.upNext
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Eyebrow("Up next")
                    .padding(.top, 8)
                    .accessibilityAddTraits(.isHeader)
                ForEach(rows) { track in
                    QueueUpNextRow(
                        track: track,
                        art: rowArt[track.id],
                        later: deck.laterIDs.contains(track.id),
                        onPlay: { playFromList(track) }
                    )
                }
            }
        }
    }

    /// A tapped Up next row becomes the card and plays; the card it replaces goes second, nothing is decided (owner, 8 Dec).
    private func playFromList(_ track: FloorTrack) {
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 0.85)) {
            deck.playFirst(track.id)
        }
        Task { await play(track) }
    }

    /// The card's track ended undecided: it goes to the bottom of Up next and the next card plays at once (owner, 9 Dec).
    private func playNextAfterEnd(_ id: Int) async {
        var moved = false
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 0.85)) {
            moved = deck.moveEndedToBottom(id)
        }
        guard moved, let next = deck.current else { return }
        await play(next)
    }

    // MARK: Floating buttons

    /// The ✓ and ✕ (or their tab) bottom right, with the Undo note to their left.
    @ViewBuilder private var floating: some View {
        if loaded, deck.current != nil || toast != nil {
            HStack(alignment: .bottom, spacing: 12) {
                if let toast, let held = deck.pending {
                    QueueUndoToast(text: toast, undoHint: "Puts \(held.track.title) back on top", onUndo: undo)
                }
                if deck.current != nil {
                    QueueDecisionRail(tucked: $tucked, faded: scrolling, onDecide: decide)
                }
            }
            .padding(.leading, 16)
            .padding(.trailing, tucked && deck.current != nil ? 0 : 16)
            .padding(.bottom, 16)
        }
    }

    // MARK: Decisions

    private func decide(_ decision: String) {
        guard let track = deck.current else { return }
        if player.trackID == track.id { player.stop() }
        exitEdge = decision == "kept" ? .trailing : .leading
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        move { deck.decide(decision) }
    }

    /// Later: the top track goes to the end with a mark. Nothing is decided and nothing is sent.
    /// Later decides nothing, so a playing track keeps playing (owner, 8 Dec).
    private func putOff() {
        guard deck.current != nil else { return }
        exitEdge = .top
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        move { deck.putOff() }
    }

    /// Runs one Keep, Not for me or Later on the deck, sends the choice it releases, then shows and speaks the result.
    private func move(_ change: () -> QueueDeck.Pending?) {
        hintSeen = true
        error = nil
        var earlier: QueueDeck.Pending?
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 0.85)) {
            earlier = change()
            drag = .zero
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

    /// The note stays, with Undo, until the next choice or until the screen goes away, so Undo is never hidden.
    private func showToast(_ text: String) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { toast = text }
    }

    private func undo() {
        toast = nil
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .spring(response: 0.3, dampingFraction: 1)) { deck.undo() }
    }

    /// Sends the held decision now: when the screen goes away or the app leaves the foreground.
    private func flush() {
        toast = nil
        // Inside an ask for time, so iOS doesn't end the app before the choice reaches the server (board #144). If
        // iOS gives no time at all, the track stays on top and nothing is sent.
        guard let due = deck.commit() else { return }
        if BackgroundWork.run("Queue choice", { await send(due) }) == nil { deck.restore(due) }
    }

    /// Sends one decision, only on the desk and sign-in it was made on: after a desk switch or a sign-out it is
    /// dropped, and the track simply shows again there next time (Safety, board #144).
    private func send(_ pending: QueueDeck.Pending) async {
        guard pending.needsSending, pending.stillOurs(), session.isSignedIn else { return }
        do {
            try await session.access {
                try await APIClient.shared.decide(trackID: pending.track.id, decision: pending.decision, token: $0)
            }
        } catch {
            guard pending.stillOurs() else { return }
            deck.restore(pending)
            // Cancelled (iOS took the time back): it may have landed, so the track comes back with no error shown.
            if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = QueueCopy.saveFailed(error)
        }
    }

    // MARK: Loading

    private func load() async {
        guard !refreshing else { return }
        refreshing = true
        defer { refreshing = false; loaded = true }
        do {
            async let calloutsRead = try? session.access { try await APIClient.shared.collections(token: $0) }
            let tracks = try await session.access { try await APIClient.shared.queue(token: $0) }
            // Callouts first, so the first card already knows its callout cover instead of showing a placeholder.
            if let list = await calloutsRead { callouts = list }
            deck.replace(with: tracks)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Covers for the current and next two tracks, then the callout covers the rest of the queue uses, so a card
    /// coming up is already drawn. Anything else is let go. A failure keeps the placeholder, silently.
    private func loadArt() async {
        let wanted = QueueCover.prefetchPaths(deck.tracks, callouts: callouts, ahead: 3, calloutLimit: Self.calloutCoverLimit)
        let keep = Set(wanted)
        art = art.filter { keep.contains($0.key) }
        artTried = artTried.filter { keep.contains($0) }
        for path in wanted where art[path] == nil && !artTried.contains(path) {
            guard let url = APIClient.shared.artURL(path, size: .large) else { continue }
            artTried.insert(path)
            let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) })
            if Task.isCancelled { artTried.remove(path); return }
            guard let data else { continue }
            art[path] = QueueArtLoader.image(data, side: max(artSide, cardWidth), scale: displayScale)
        }
    }

    /// Small covers for the first Up next rows; a failure keeps the placeholder, silently.
    private func loadRowArt() async {
        let wanted = Array(deck.upNext.prefix(Self.rowArtLimit))
        for track in wanted where rowArt[track.id] == nil && !rowArtTried.contains(track.id) {
            guard let url = APIClient.shared.artURL(QueueCover.path(for: track, callouts: callouts), size: .thumb) else { continue }
            rowArtTried.insert(track.id)
            guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
                  !Task.isCancelled
            else { continue }
            rowArt[track.id] = QueueArtLoader.image(data, side: 44, scale: displayScale)
        }
    }

    private func play(_ track: FloorTrack) async {
        // Same picture as the card: the track's own art, else its callout's cover, for the mini, full and lock screen players.
        let item = PlayerItem(track: track.showingCover(QueueCover.path(for: track, callouts: callouts))) {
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

/// Where the card's controls (the scrubber) sit on screen, so a drag that starts on one never swipes.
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

/// Where the Queue's content sits in its scroll, so the floating buttons can fade while it moves.
private struct QueueScrollOffset: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// A Keep or Not for me made in the full player, for one Queue track.
struct QueueDecisionRequest: Equatable {
    let trackID: Int
    let decision: String
}
