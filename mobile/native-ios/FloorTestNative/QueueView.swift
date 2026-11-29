import SwiftUI
import UIKit

/// Queue direction D (owner, 20 Nov): one hero card per track. Tap the card to play or pause (no autoplay); swipe
/// right to Keep, left for Not for me; the slim buttons under the card do the same. A decision waits a few seconds
/// for Undo before it is sent, so Undo never needs the server.
struct QueueView: View {
    static let undoSeconds: UInt64 = 5

    @EnvironmentObject var session: SessionStore
    @ObservedObject var player: PlayerStore
    @AppStorage("queueSwipeHintSeen") private var hintSeen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var deck = QueueDeck()
    @State private var loaded = false
    @State private var refreshing = false
    @State private var error: String?
    @State private var drag: CGFloat = 0
    @State private var exitEdge: Edge = .trailing
    @State private var undoTask: Task<Void, Never>?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !loaded {
                    skeleton
                } else if let track = deck.current {
                    if !hintSeen {
                        Text("Swipe right to keep, left for not for me. Tap the card to play.")
                            .font(.footnote).foregroundStyle(Color.mute)
                    }
                    hero(track)
                        .id(track.id)
                        .transition(.asymmetric(insertion: .opacity, removal: reduceMotion ? .opacity : .move(edge: exitEdge)))
                } else {
                    empty
                }
                if let pending = deck.pending { undoToast(pending) }
                if loaded, deck.current != nil { decisionButtons }
                if let error, loaded, deck.current != nil {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
            }
            .padding(16)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .refreshable { Task { await load() } }
        .background(Color.boothBlack)
        .navigationTitle("Queue")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task { if !loaded { await load() } }
        .onDisappear { flush() }
        .onChange(of: scenePhase) { phase in if phase != .active { flush() } }
    }

    // MARK: Card

    private func hero(_ track: FloorTrack) -> some View {
        let playing = player.trackID == track.id && player.playing
        return VStack(alignment: .leading, spacing: 14) {
            Eyebrow(track.artist)
            Text(track.title)
                .font(.title.weight(.bold))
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
            Spacer(minLength: 24)
            if playing {
                Text("Playing")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.onLime)
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(Color.cueLime, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            } else {
                Label(player.trackID == track.id ? "Paused. Tap to play" : "Tap to play", systemImage: "play.fill")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.mute)
            }
            if player.trackID == track.id { progress(track) }
        }
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: 300, alignment: .topLeading)
        .background(Color.boothCard)
        .overlay(alignment: .topTrailing) { stamp }
        .overlay(
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                .stroke(playing ? Color.cueLimeText : Color.boothLine, lineWidth: playing ? 2 : 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .contentShape(Rectangle())
        .offset(x: drag)
        .rotationEffect(.degrees(reduceMotion ? 0 : Double(drag) / 25), anchor: .bottom)
        .onTapGesture { Task { await play(track) } }
        .gesture(swipe)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(playing ? "Pauses this track" : "Plays this track")
        .accessibilityAction(named: "Keep") { decide("kept") }
        .accessibilityAction(named: "Not for me") { decide("passed") }
    }

    /// Shows which way the card will go while it is dragged.
    @ViewBuilder private var stamp: some View {
        if drag != 0 {
            Text(drag > 0 ? "Keep" : "Not for me")
                .font(.headline)
                .foregroundStyle(drag > 0 ? Color.cueLimeText : Color.mute)
                .padding(16)
                .opacity(min(Double(abs(drag)) / QueueSwipe.commitDistance, 1))
                .accessibilityHidden(true)
        }
    }

    /// Horizontal only, so a vertical drag still scrolls and pulls to refresh.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 20)
            .onChanged { value in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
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

    private func progress(_ track: FloorTrack) -> some View {
        let duration = player.duration ?? track.duration
        return ProgressView(value: duration.flatMap { $0 > 0 ? min(player.elapsed / $0, 1) : nil } ?? 0)
            .tint(Color.cueLimeText)
            .accessibilityLabel("Playback progress")
    }

    // MARK: Decisions

    private var decisionButtons: some View {
        HStack(spacing: 12) {
            Button { decide("passed") } label: { Label("Not for me", systemImage: "xmark") }
                .buttonStyle(FloorButtonStyle(prominent: false))
                .accessibilityHint("Removes this track from the Queue")
            Button { decide("kept") } label: { Label("Keep", systemImage: "checkmark") }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .accessibilityHint("Keeps this track and shows the next one")
        }
    }

    private func undoToast(_ pending: QueueDeck.Pending) -> some View {
        HStack(spacing: 12) {
            Text("\(pending.decision == "kept" ? "Kept" : "Not for me"): \(pending.track.title)")
                .font(.footnote)
                .foregroundStyle(Color.bone)
                .lineLimit(2)
            Spacer(minLength: 8)
            Button("Undo") { undo() }
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.cueLimeText)
                .frame(minWidth: 44, minHeight: 44)
        }
        .padding(.horizontal, 14)
        .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
        .accessibilityElement(children: .contain)
    }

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
        undoTask?.cancel()
        undoTask = Task {
            try? await Task.sleep(nanoseconds: Self.undoSeconds * 1_000_000_000)
            guard !Task.isCancelled else { return }
            if let due = deck.commit() { await send(due) }
        }
    }

    private func undo() {
        undoTask?.cancel()
        withAnimation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 1)) { deck.undo() }
    }

    /// Sends the held decision now: when the screen goes away or the app leaves the foreground.
    private func flush() {
        undoTask?.cancel()
        if let due = deck.commit() { Task { await send(due) } }
    }

    private func send(_ pending: QueueDeck.Pending) async {
        do {
            try await session.access {
                try await APIClient.shared.decide(trackID: pending.track.id, decision: pending.decision, token: $0)
            }
        } catch {
            deck.restore(pending)
            self.error = "That decision didn't save, so the track is back on top. \(error.localizedDescription)"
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

    private func play(_ track: FloorTrack) async {
        do {
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }
            player.toggle(track, url: url)
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: States

    private var skeleton: some View {
        RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
            .fill(Color.boothCard)
            .frame(height: 300)
            .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
            .accessibilityLabel("Loading the Queue")
    }

    private var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: error == nil ? "checkmark.circle" : "wifi.exclamationmark")
                .font(.largeTitle)
                .foregroundStyle(error == nil ? Color.cueLimeText : Color.danger)
                .accessibilityHidden(true)
            Text(error == nil ? "All caught up" : "Could not refresh")
                .font(.title2.bold()).foregroundStyle(Color.bone)
            Text(error ?? "There are no tracks waiting for a decision.")
                .foregroundStyle(Color.mute)
                .multilineTextAlignment(.center)
            if error != nil {
                Button("Try again") { Task { await load() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    .disabled(refreshing)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 360)
    }
}
