import Foundation

/// The player's rules with no sound attached, so they can be tested (spec docs/specs/player/mini-and-expanded.md, 4, 7, 8).
/// The store asks these; the mini and full players (PRs B and C) will read the same answers.

/// Where the loaded track came from. Only `queue` will show Keep / Not for me in the full player.
enum PlayerOrigin: Equatable {
    case queue
    case prepare
    case collection
    /// The desk's own project tracks (library): they never send listens.
    case project
    case single
}

enum PlayerFailure: Equatable {
    /// The link or the connection failed: Try again fetches a fresh link and carries on where it stopped.
    case network
    /// The server refused the track (gone, or no longer yours): nothing to retry.
    case unavailable
}

enum PlayerStatus: Equatable {
    case idle
    case loading
    case playing
    case paused
    case ended
    case failed(PlayerFailure)
}

/// The tracks a play came from, in play order, and which one is loaded.
struct PlayerSource: Equatable {
    let origin: PlayerOrigin
    let trackIDs: [Int]
    var index: Int

    var currentID: Int? { trackIDs.indices.contains(index) ? trackIDs[index] : nil }
}

enum PlayerControls: Equatable {
    case previousNext
    case skip10
}

/// Which lock-screen and Control Center commands are on. Each mirrors a control the app shows.
struct PlayerCommands: Equatable {
    var playPause = false
    var next = false
    var previous = false
    var skip = false
    var seek = false

    static let none = PlayerCommands()
}

enum PlayerRules {
    /// Previous restarts the track once it has played longer than this.
    static let restartAfter: Double = 3
    static let skipSeconds: Double = 10

    // Owner decisions 4 and 5 (spec, end) are answered only here. Working defaults 4A and 5A (hub, 7 Dec):
    // lists step with Previous / Next and carry on at a track's end; the Queue and single tracks skip 10 s and stop.
    static func isList(_ origin: PlayerOrigin) -> Bool {
        switch origin {
        case .prepare, .collection, .project: return true
        case .queue, .single: return false
        }
    }

    /// Decision 5.
    static func controls(for origin: PlayerOrigin) -> PlayerControls { isList(origin) ? .previousNext : .skip10 }

    /// Decision 4.
    static func autoAdvances(_ origin: PlayerOrigin) -> Bool { isList(origin) }

    static func hasPrevious(_ source: PlayerSource) -> Bool {
        controls(for: source.origin) == .previousNext && source.index > 0 && source.index < source.trackIDs.count
    }

    static func hasNext(_ source: PlayerSource) -> Bool {
        controls(for: source.origin) == .previousNext && source.index >= 0 && source.index + 1 < source.trackIDs.count
    }

    enum Previous: Equatable {
        case restart
        case track(index: Int)
    }

    /// Past 3 s Previous restarts; on the first track it only ever restarts.
    static func previous(_ source: PlayerSource, elapsed: Double) -> Previous {
        if elapsed > restartAfter || !hasPrevious(source) { return .restart }
        return .track(index: source.index - 1)
    }

    enum End: Equatable {
        case next(index: Int)
        case stay
    }

    /// What follows a track playing to its end. Never a verdict: only the server earns Listened.
    static func afterEnd(_ source: PlayerSource) -> End {
        autoAdvances(source.origin) && hasNext(source) ? .next(index: source.index + 1) : .stay
    }

    /// Back or forward 10 s, kept inside the track (and above 0 when the length isn't known yet).
    static func skip(from elapsed: Double, by delta: Double, duration: Double?) -> Double {
        let target = max(0, elapsed + delta)
        guard let duration, duration.isFinite, duration > 0 else { return target }
        return min(target, duration)
    }

    static func commands(source: PlayerSource?, status: PlayerStatus) -> PlayerCommands {
        guard let source, status != .idle else { return .none }
        if status == .failed(.unavailable) { return .none }
        let playable = status != .loading && !isFailed(status)
        let list = controls(for: source.origin) == .previousNext
        return PlayerCommands(
            playPause: true,
            next: hasNext(source),
            previous: hasPrevious(source),
            skip: !list && playable,
            seek: playable
        )
    }

    /// A refused link (the server answered) means the track isn't there for us; anything else is the connection.
    static func failure(for error: Error) -> PlayerFailure {
        error is URLError ? .network : .unavailable
    }

    static func isFailed(_ status: PlayerStatus) -> Bool {
        if case .failed = status { return true }
        return false
    }
}

/// When the mini player shows (spec 5.4). Decision 6 lives here: 6A hid it on the Queue tab while the loaded track was
/// the Queue's top card. Owner, 8 Dec: show it there too, so progress lives in the mini player and the card keeps one size.
enum MiniPlayerRules {
    static let hideOnQueueTopCard = false

    struct Context: Equatable {
        var trackID: Int?
        /// A project (library) track: it plays in its own slot, so `trackID` is nil while it plays.
        var libraryTrackID: Int?
        var keyboardUp = false
        var onQueueTab = false
        var queueTopID: Int?
        var expandedOpen = false
    }

    static func isShown(_ c: Context) -> Bool {
        guard c.trackID != nil || c.libraryTrackID != nil, !c.keyboardUp, !c.expandedOpen else { return false }
        // Only a received track can be the Queue's top card; a library id is a different track.
        if hideOnQueueTopCard, c.onQueueTab, let id = c.trackID, c.queueTopID == id { return false }
        return true
    }

    /// The play button's look and words for each state (spec 5.3); nil hides the button (track not available).
    static func button(for status: PlayerStatus) -> (symbol: String, label: String)? {
        switch status {
        case .playing: ("pause.fill", "Pause")
        case .paused, .idle: ("play.fill", "Play")
        case .loading: ("", "Loading")
        case .ended: ("arrow.counterclockwise", "Replay")
        case .failed(.network): ("arrow.clockwise", "Try again")
        case .failed(.unavailable): nil
        }
    }
}

/// The full player's layout and gesture rules (spec 6). Decision 1A (a custom overlay) and 7A (portrait first, a
/// centred column no wider than 440 pt) live here.
enum ExpandedPlayerRules {
    static let maxColumn: CGFloat = 440
    static let sideMargin: CGFloat = 24
    static let minArt: CGFloat = 120
    /// Header, title block, scrubber, times, transport and margins; 64 pt more with the decision row.
    static func fixedStack(decisions: Bool) -> CGFloat { decisions ? 432 : 368 }

    /// Square art: as wide as the column allows, never taller than the room left, never under 120 pt.
    static func artSide(width: CGFloat, height: CGFloat, decisions: Bool, accessibilityType: Bool = false) -> CGFloat {
        let column = min(width, maxColumn) - sideMargin * 2
        var side = min(column, height - fixedStack(decisions: decisions))
        if accessibilityType { side = min(side, 200) }
        return max(minArt, side)
    }

    /// Dragging the top half down closes past 120 pt, or on a flick that would carry past 300 pt.
    static func shouldDismiss(translation: CGFloat, predictedEnd: CGFloat) -> Bool {
        translation > 120 || predictedEnd > 300
    }

    /// Keep and Not for me show only for a track played from the Queue.
    static func showsDecisions(_ origin: PlayerOrigin?) -> Bool { origin == .queue }

    /// Decision 3A: after Keep or Not for me the player stops and closes, and the Queue tab shows the next card.
    static let decisionOpensQueue = true
}

/// The sizes the players fetch a cover in, in order (board #450, owner 8 Dec). The large copy is the one every screen
/// already holds in memory, so the mini, full and lock screen players show the cover at once; the original then
/// replaces it where the route serves one. A route that only serves the small copy is fetched once.
enum PlayerArt {
    static func sizes(for path: String) -> [ArtSize] {
        // The route without its "?v=" part, as APIClient.artURL checks it.
        let route = URLComponents(string: path)?.percentEncodedPath ?? path
        let first = ArtSize.served(.large, for: route)
        let last = ArtSize.served(.original, for: route)
        return first == last ? [first] : [first, last]
    }
}

extension FloorTrack {
    /// Played from a project or a callout: the player shows that project's or callout's cover. With no cover set,
    /// the track keeps its own art (and with none of either, the player shows the Crest).
    func showingCover(_ cover: String?) -> FloorTrack {
        guard let cover else { return self }
        var track = self
        track.art = cover
        return track
    }
}
