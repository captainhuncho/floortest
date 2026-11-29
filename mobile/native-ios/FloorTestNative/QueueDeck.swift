import Foundation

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
}

/// The tracks waiting on Queue, plus the one decision that waits for Undo before it goes to the server.
struct QueueDeck: Equatable {
    struct Pending: Equatable {
        let track: FloorTrack
        let decision: String
    }

    private(set) var tracks: [FloorTrack]
    private(set) var pending: Pending?

    init(_ tracks: [FloorTrack] = []) { self.tracks = tracks }

    var current: FloorTrack? { tracks.first }

    /// Takes the top track off and holds its decision for Undo. Returns the decision that was held before: it is
    /// final now and must be sent.
    mutating func decide(_ decision: String) -> Pending? {
        guard let top = tracks.first else { return nil }
        let earlier = pending
        tracks.removeFirst()
        pending = Pending(track: top, decision: decision)
        return earlier
    }

    /// Puts the held track back on top. Nothing was sent, so the server has nothing to undo.
    mutating func undo() {
        guard let held = pending else { return }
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

    /// A fresh list from the server, without the track whose decision is still held.
    mutating func replace(with fresh: [FloorTrack]) {
        tracks = fresh.filter { $0.id != pending?.track.id }
    }
}
