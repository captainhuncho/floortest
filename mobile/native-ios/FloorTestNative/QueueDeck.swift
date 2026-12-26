import Foundation
import SwiftUI

/// Queue direction D (owner, 20 Nov) without the screen: when a swipe counts as a decision.
enum QueueSwipe {
    /// How far the card must travel, in points, to decide when the finger lifts.
    static let commitDistance: Double = 110
    /// A quick flick decides from less travel when the throw would carry the card this far.
    static let flickDistance: Double = 260
    /// Below this travel a flick is a wobble, not a decision.
    static let flickMinimum: Double = 30

    /// "kept" for a swipe right, "passed" for a swipe left, nil when the card should spring back.
    static func decision(translation: Double, predictedEnd: Double) -> String? {
        let far = abs(translation) >= commitDistance
        let flicked = abs(translation) >= flickMinimum
            && abs(predictedEnd) >= flickDistance
            && (predictedEnd > 0) == (translation > 0)
        guard far || flicked else { return nil }
        return translation > 0 ? "kept" : "passed"
    }

    /// The card's words and progress under the artwork, roughly, for sizing the swipe up.
    static let cardTextHeight: Double = 130

    /// How far up the finger must travel for Later: about half the card, never less than a decision swipe, so a
    /// scroll that starts on the card can't put a track off by mistake (owner, 8 Dec).
    static func laterDistance(artSide: Double) -> Double {
        max(commitDistance, (max(artSide, 0) + cardTextHeight) / 2)
    }

    /// True for a swipe up (Later): the drag goes up more than sideways, the whole required distance. A quick
    /// flick doesn't count, and pulling back down before letting go cancels it.
    static func later(dx: Double, dy: Double, required: Double) -> Bool {
        -dy > abs(dx) && -dy >= required
    }

    /// A drag belongs to the card only when it starts outside every control on it (the scrubber, the play button):
    /// scrubbing or pressing play must never Keep or pass a track. Frames share the drag's (global) space.
    static func cardOwnsDrag(start: CGPoint, controls: [CGRect]) -> Bool {
        !controls.contains { !$0.isNull && !$0.isEmpty && $0.contains(start) }
    }
}

/// What a touch on the floating ✓ / ✕ (or their tab) means: a tap, a swipe right to tuck them away, a swipe left to
/// bring them back, or nothing.
enum QueueRailGesture: Equatable {
    case tap, tuck, bringBack, none

    static let tapSlop: Double = 10
    static let swipeDistance: Double = 30

    static func outcome(dx: Double, dy: Double) -> QueueRailGesture {
        if abs(dx) < tapSlop, abs(dy) < tapSlop { return .tap }
        guard abs(dx) > abs(dy), abs(dx) >= swipeDistance else { return .none }
        return dx > 0 ? .tuck : .bringBack
    }
}

/// Where a sliding title is at a moment: it rests at 0 for `pause` seconds, then slides `width` points (one copy
/// plus the gap) at `speed`, which lands the second copy exactly where the first began, and starts again.
enum MarqueeMotion {
    static func offset(elapsed: Double, width: Double, speed: Double, pause: Double) -> Double {
        guard width > 0, speed > 0, elapsed.isFinite, elapsed > 0 else { return 0 }
        let slide = width / speed
        let t = elapsed.truncatingRemainder(dividingBy: pause + slide)
        return t < pause ? 0 : min((t - pause) * speed, width)
    }
}

/// The picture for a Queue track: its own artwork, else its callout's cover (owner, 8 Dec). The Queue names the
/// callout, so it is matched by name among the person's own callouts and left out when two share the name.
enum QueueCover {
    static func path(for track: FloorTrack, callouts: [CollectionSummary]) -> String? {
        if let art = track.art, !art.isEmpty { return art }
        guard let name = track.collection, !name.isEmpty else { return nil }
        let matches = callouts.filter { $0.name == name }
        guard matches.count == 1 else { return nil }
        return matches[0].covers?.first
    }

    /// Covers to have ready, in order: the next `ahead` tracks' covers, then the callout covers used further down the
    /// queue (at most `calloutLimit`). Each path appears once, so one callout cover is fetched once for all its tracks.
    static func prefetchPaths(_ tracks: [FloorTrack], callouts: [CollectionSummary], ahead: Int, calloutLimit: Int) -> [String] {
        var paths: [String] = []
        for track in tracks.prefix(ahead) {
            if let path = path(for: track, callouts: callouts), !paths.contains(path) { paths.append(path) }
        }
        var calloutCovers = 0
        for track in tracks.dropFirst(ahead) where calloutCovers < calloutLimit && (track.art ?? "").isEmpty {
            if let path = path(for: track, callouts: callouts), !paths.contains(path) {
                paths.append(path)
                calloutCovers += 1
            }
        }
        return paths
    }
}

/// The tracks waiting on Queue, plus the one decision that waits for Undo before it goes to the server.
/// Later is kept on the phone only: the track moves to the end with a mark, nothing is decided and nothing is sent.
struct QueueDeck: Equatable {
    static let later = "later"

    struct Pending: Equatable {
        let track: FloorTrack
        let decision: String
        /// The desk and sign-in it was decided on: it is sent only while they are still the open ones.
        var scope: SendScope = .current

        /// Keep and Not for me go to the server; Later never does.
        var needsSending: Bool { decision != QueueDeck.later }
        /// False after a desk switch or a sign-out: the decision is dropped, never sent somewhere else.
        func stillOurs(_ now: SendScope = .current) -> Bool { scope == now }
    }

    private(set) var tracks: [FloorTrack]
    private(set) var pending: Pending?
    /// Tracks put off with Later, shown with a mark in Up next. Phone only, gone when the app closes.
    private(set) var laterIDs: Set<Int> = []

    init(_ tracks: [FloorTrack] = []) { self.tracks = tracks }

    var current: FloorTrack? { tracks.first }
    var upNext: [FloorTrack] { Array(tracks.dropFirst()) }

    /// Takes the top track off and holds its decision for Undo. Returns the decision that was held before: it is
    /// final now and must be sent (when it needs sending).
    mutating func decide(_ decision: String) -> Pending? {
        guard let top = tracks.first else { return nil }
        let earlier = pending
        tracks.removeFirst()
        laterIDs.remove(top.id)
        pending = Pending(track: top, decision: decision)
        return earlier
    }

    /// Moves the top track to the end with a Later mark, held for Undo like a decision. Returns the earlier held one.
    mutating func putOff() -> Pending? {
        guard let top = tracks.first else { return nil }
        let earlier = pending
        tracks.removeFirst()
        tracks.append(top)
        laterIDs.insert(top.id)
        pending = Pending(track: top, decision: Self.later)
        return earlier
    }

    /// Puts the held track back on top. Nothing was sent, so the server has nothing to undo.
    mutating func undo() {
        guard let held = pending else { return }
        if held.decision == Self.later {
            tracks.removeAll { $0.id == held.track.id }
            laterIDs.remove(held.track.id)
        }
        tracks.insert(held.track, at: 0)
        pending = nil
    }

    /// The Undo window closed: hands back the decision to send.
    mutating func commit() -> Pending? {
        defer { pending = nil }
        return pending
    }

    /// Sending failed: the track comes back on top, so no decision is lost.
    mutating func restore(_ failed: Pending) {
        guard !tracks.contains(where: { $0.id == failed.track.id }) else { return }
        tracks.insert(failed.track, at: 0)
    }

    /// A tapped Up next row becomes the card and plays (owner, 8 Dec: "the card next to switch also"). The track that
    /// was on the card goes second, so nothing is skipped and nothing is decided; a tapped Later track loses its mark.
    mutating func playFirst(_ id: Int) {
        guard let index = tracks.firstIndex(where: { $0.id == id }), index > 0 else { return }
        let tapped = tracks.remove(at: index)
        tracks.insert(tapped, at: 0)
        laterIDs.remove(id)
    }

    /// The card's track played to the end with no decision (owner, 9 Dec: "continue and skip the other song if no
    /// decision was made", pick "End of the queue"): it goes to the bottom of Up next, still undecided and unmarked,
    /// and the next track becomes the card. Nothing is held for Undo and nothing is sent. False when there is no next.
    mutating func moveEndedToBottom(_ id: Int) -> Bool {
        guard tracks.count > 1, tracks.first?.id == id else { return false }
        tracks.append(tracks.removeFirst())
        return true
    }

    /// A fresh list from the server, without the track whose decision is still held. Later tracks stay at the end.
    mutating func replace(with fresh: [FloorTrack]) {
        let held = pending.flatMap { $0.needsSending ? $0.track.id : nil }
        let kept = fresh.filter { $0.id != held }
        laterIDs.formIntersection(kept.map(\.id))
        tracks = kept.filter { !laterIDs.contains($0.id) } + kept.filter { laterIDs.contains($0.id) }
    }
}

/// Queue's sizes without the screen (floor-queue-spec.md, Queue).
enum QueueLayout {
    static let artMax: Double = 440
    /// 0.38 of the full height including the bottom bars (was 0.58 of the height above them): a little smaller, so
    /// the pinned card and the mini player leave room for Up next, and the same size with or without the mini player (owner, 8 Dec).
    static let artHeightShare: Double = 0.38
    static let artAccessibilityMax: Double = 240

    /// The square artwork's side: min(card width, 440, 0.38 × container height); 240 at most at accessibility sizes.
    static func artSide(cardWidth: Double, containerHeight: Double, accessibilitySize: Bool) -> Double {
        let side = max(0, min(cardWidth, artMax, artHeightShare * containerHeight))
        return accessibilitySize ? min(side, artAccessibilityMax) : side
    }
}

/// The space for a cover: the full width it is offered, `height` tall. The picture lies over it and is cropped, so one
/// of any shape never makes the card wider. Kept with the size rule so it can be tested.
struct CoverSpace<Picture: View>: View {
    let height: CGFloat
    @ViewBuilder let picture: Picture

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .overlay { picture }
            .clipped()
    }
}

/// The progress bar as a scrubber: where a touch lands, a VoiceOver step, and the times shown and spoken.
enum QueueScrubber {
    /// One VoiceOver swipe up or down moves this many seconds.
    static let step: Double = 10

    static func fraction(elapsed: Double, duration: Double?) -> Double {
        guard let duration, duration > 0, elapsed.isFinite else { return 0 }
        return min(max(elapsed / duration, 0), 1)
    }

    /// The second under a finger at `x` on a bar `width` wide, kept inside the track.
    static func seconds(atX x: Double, width: Double, duration: Double) -> Double {
        guard width > 0, duration > 0, x.isFinite else { return 0 }
        return min(max(x / width, 0), 1) * duration
    }

    static func stepped(_ elapsed: Double, forward: Bool, duration: Double) -> Double {
        min(max(elapsed + (forward ? step : -step), 0), max(duration, 0))
    }

    /// "1:12", or "1:02:03" past an hour.
    static func clock(_ seconds: Double) -> String {
        let total = seconds.isFinite ? max(0, Int(seconds)) : 0
        let (h, m, s) = (total / 3600, total / 60 % 60, total % 60)
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    /// "1:12 of 3:40" for VoiceOver ("Playback progress, 1:12 of 3:40").
    static func spoken(elapsed: Double, duration: Double?) -> String {
        guard let duration, duration > 0 else { return clock(elapsed) }
        return "\(clock(elapsed)) of \(clock(duration))"
    }
}

/// Queue's words (docs/brand-voice.md: Keep / Not for me, "track", no exclamation marks).
enum QueueCopy {
    static let offlineSaveFailed = "That didn't save because you're offline. The track is back on top."

    static func decisionWord(_ decision: String) -> String {
        switch decision {
        case "kept": return "Kept"
        case QueueDeck.later: return "Later"
        default: return "Not for me"
        }
    }

    /// "Kept: {title}" / "Not for me: {title}" / "Later: {title}".
    static func toast(_ held: QueueDeck.Pending) -> String { "\(decisionWord(held.decision)): \(held.track.title)" }

    /// What VoiceOver says after a decision: the result, then the next title.
    static func announcement(after held: QueueDeck.Pending, next: FloorTrack?) -> String {
        toast(held) + (next.map { ". Next: \($0.title)" } ?? ". All caught up")
    }

    /// "{title} by {artist}, {genre}, {bpm} BPM, sent by {sender}", leaving out what the track doesn't have.
    static func cardLabel(_ track: FloorTrack) -> String {
        var parts = ["\(track.title) by \(track.artist)"]
        if !track.genre.isEmpty { parts.append(track.genre) }
        if let bpm = track.bpm { parts.append("\(Int(bpm)) BPM") }
        if !track.sender.isEmpty { parts.append("sent by \(track.sender)") }
        return parts.joined(separator: ", ")
    }

    /// The line at the top: "{n} waiting · {m} min", minutes left out when no track has a length.
    static func summary(_ tracks: [FloorTrack]) -> String? {
        guard !tracks.isEmpty else { return nil }
        let seconds = tracks.compactMap(\.duration).filter { $0.isFinite && $0 > 0 }.reduce(0, +)
        let minutes = Int((seconds / 60).rounded())
        return minutes > 0 ? "\(tracks.count) waiting · \(minutes) min" : "\(tracks.count) waiting"
    }

    /// Under the title in an Up next row: "{artist} · {genre}", leaving out what is empty.
    static func rowSubtitle(_ track: FloorTrack) -> String {
        [track.artist, track.genre].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The BPM in an Up next row, or a dash when the track has none.
    static func rowBPM(_ track: FloorTrack) -> String { track.bpm.map { "\(Int($0)) BPM" } ?? "—" }

    /// The length in an Up next row, or nothing when unknown.
    static func rowLength(_ track: FloorTrack) -> String? {
        guard let duration = track.duration, duration > 0 else { return nil }
        return QueueScrubber.clock(duration)
    }

    static func isOffline(_ error: Error) -> Bool {
        guard let error = error as? URLError else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff].contains(error.code)
    }

    /// A decision that failed to send: the track is back on top either way.
    static func saveFailed(_ error: Error) -> String {
        isOffline(error) ? offlineSaveFailed : "That decision didn't save, so the track is back on top. \(error.localizedDescription)"
    }
}
