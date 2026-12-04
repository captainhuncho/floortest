import Foundation

/// One collection in the list (GET /api/v1/collections), only the fields the screen shows.
struct CollectionSummary: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let active: Bool
    let closed: Bool
    let closesAt: Double?
    let tracks: Int
    let waiting: Int
    let kept: Int

    /// "12 tracks · 3 waiting · 4 kept" for the detail header. The status has its own label (CollectionStatus).
    var counts: String {
        "\(tracks) \(tracks == 1 ? "track" : "tracks") · \(waiting) waiting · \(kept) kept"
    }

    var status: CollectionStatus { closed ? .closed : (active ? .receiving : .notReceiving) }

    /// The one line under a card's title: the waiting count when above 0, else the closing day when the collection
    /// is open and closes within 14 days. The waiting count wins when both apply.
    func cardNote(now: Date = Date()) -> CardNote? {
        if waiting > 0 { return .waiting(waiting) }
        guard !closed, let closesAt else { return nil }
        let left = closesAt / 1000 - now.timeIntervalSince1970
        return left >= 0 && left <= CollectionSummary.closingSoon ? .closes(closesAt) : nil
    }

    /// Fourteen days, in seconds: how soon a closing day must be to show on the card.
    static let closingSoon: TimeInterval = 14 * 24 * 60 * 60

    enum CardNote: Equatable {
        case waiting(Int)
        /// Milliseconds since 1970, as the server sends it.
        case closes(Double)
    }

    /// The whole card read as one VoiceOver element. The closing day is always said when there is one and the
    /// collection isn't closed; `closesDay` is that day already written out ("Fri 5 Dec").
    func spokenLabel(closesDay: String?) -> String {
        var parts = [name, status.spoken, "\(waiting) waiting"]
        if !closed, closesAt != nil, let closesDay { parts.append("closes \(closesDay)") }
        return parts.joined(separator: ", ") + ". Opens its tracks."
    }
}

/// Whether a collection takes sends. Shown in words on every card, never by colour alone. "Not receiving", not
/// "Paused", so it doesn't clash with "Pause your link".
enum CollectionStatus: Equatable, Sendable {
    case receiving, notReceiving, closed

    var label: String {
        switch self {
        case .receiving: "RECEIVING"
        case .notReceiving: "NOT RECEIVING"
        case .closed: "CLOSED"
        }
    }

    var spoken: String { label.lowercased() }

    /// Order for "Receiving first".
    fileprivate var rank: Int {
        switch self {
        case .receiving: 0
        case .notReceiving: 1
        case .closed: 2
        }
    }
}

/// The sort menu. Ties keep the server's order, so the grid doesn't reshuffle on refresh.
enum CollectionSort: String, CaseIterable, Identifiable, Sendable {
    case receivingFirst = "Receiving first"
    case newest = "Newest"
    case mostWaiting = "Most waiting"
    case name = "Name"

    var id: String { rawValue }

    func apply(_ list: [CollectionSummary]) -> [CollectionSummary] {
        let indexed = Array(list.enumerated())
        func before(_ a: (offset: Int, element: CollectionSummary), _ b: (offset: Int, element: CollectionSummary)) -> Bool {
            let x = a.element, y = b.element
            switch self {
            case .receivingFirst where x.status.rank != y.status.rank: return x.status.rank < y.status.rank
            // The list carries no created date; ids only grow, so the highest id is the newest.
            case .newest where x.id != y.id: return x.id > y.id
            case .mostWaiting where x.waiting != y.waiting: return x.waiting > y.waiting
            case .name:
                let order = x.name.localizedStandardCompare(y.name)
                if order != .orderedSame { return order == .orderedAscending }
            default: break
            }
            return a.offset < b.offset
        }
        return indexed.sorted(by: before).map(\.element)
    }
}

/// The Sleeve grid's columns and spacing for the space the screen has (collections-spec, Direction 1): 2 across on
/// a phone, 3 on an iPad upright, 4 on its side; one column at the accessibility text sizes.
struct CollectionsGrid: Equatable, Sendable {
    let columns: Int
    let gutter: Double
    let gap: Double
    /// Widest a card may be in one column, so a single card doesn't fill an iPad.
    static let singleColumnMax: Double = 440

    init(width: Double, accessibilitySize: Bool) {
        let phone = width < 600
        gutter = phone ? 16 : 24
        gap = phone ? 12 : 16
        if accessibilitySize { columns = 1 } else if phone { columns = 2 } else if width < 1000 { columns = 3 } else { columns = 4 }
    }
}

/// The website's Collections page, for what the app can't do yet. A fixed path on the server's own host: nothing
/// from the person goes in it.
enum CollectionsWebsite {
    static let path = "/dashboard/collections"

    static func url(host: String?) -> URL {
        var c = URLComponents()
        c.scheme = "https"
        c.host = host ?? "floortest.app"
        c.path = path
        return c.url!
    }
}

/// Add (a "+ Add" pill and a dashed "New callout" tile) is built but stays hidden until the app has create routes
/// (collections-spec decision 8a). Turning this on today shows Add opening the website instead (decision 8b).
enum CollectionsAdd {
    static let visible = false
}

/// One collection's tracks (GET /api/v1/collections/[id]), newest first.
struct CollectionDetail: Decodable, Sendable {
    struct Info: Decodable, Sendable { let id: Int; let name: String }

    struct Track: Decodable, Identifiable, Equatable, Sendable {
        let id: Int
        let title: String
        let artist: String
        let sender: String
        let genre: String
        let duration: Double?
        let bpm: Double?
        let decision: String?
        let createdAt: Double
        let audio: String

        /// The shared player plays FloorTrack, so a collection track becomes one (sets aren't shown here).
        var floorTrack: FloorTrack {
            FloorTrack(
                id: id, title: title, artist: artist, genre: genre, bpm: bpm, duration: duration,
                setsOk: false, createdAt: createdAt, sender: sender, collection: nil, audio: audio
            )
        }

        /// "Kept", "Not for me" or "Waiting", in the product's words.
        var decisionLabel: String {
            switch decision {
            case "kept": "Kept"
            case "passed": "Not for me"
            default: "Waiting"
            }
        }
    }

    let collection: Info
    let tracks: [Track]
}
