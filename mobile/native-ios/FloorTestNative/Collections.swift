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
    /// Up to four picture links, the callout's own cover first (else its newest track art); older servers send none.
    var covers: [String]? = nil

    /// "12 tracks · 3 waiting · 4 kept", with "Closed" or "Paused" first when it isn't taking sends.
    var summary: String {
        var parts = ["\(tracks) \(tracks == 1 ? "track" : "tracks")", "\(waiting) waiting", "\(kept) kept"]
        if closed { parts.insert("Closed", at: 0) } else if !active { parts.insert("Paused", at: 0) }
        return parts.joined(separator: " · ")
    }

    var status: CollectionStatus { closed ? .closed : (active ? .receiving : .notReceiving) }

    /// Up to two letters for a sleeve with no picture and nothing waiting: the first letters of the first two words
    /// ("Summer Edits" is "SE"), or the first two letters of a one-word name.
    var initials: String {
        let words = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        let letters = words.count >= 2 ? words.prefix(2).compactMap(\.first).map(String.init).joined() : String(words.first?.prefix(2) ?? "")
        return letters.uppercased()
    }

    /// The line under a card's name: the closing day while it's open and has one, else how many tracks it holds.
    func cardNote(day: (Double) -> String) -> String {
        if !closed, let closesAt { return "Closes \(day(closesAt))" }
        return "\(tracks) \(tracks == 1 ? "track" : "tracks")"
    }

    /// The whole card read as one VoiceOver element.
    func spokenLabel(new: Int, day: (Double) -> String) -> String {
        var parts = [name, status.spoken, "\(waiting) waiting"]
        if new > 0 { parts.append("\(new) new") }
        parts.append(cardNote(day: day))
        return parts.joined(separator: ", ")
    }
}

/// Whether a collection takes sends, in words on every card (never colour alone). "Not receiving", not "Paused",
/// so it doesn't clash with "Pause your link".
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

/// The grid's columns for the space the screen has: 2 across on a phone, 3 on an iPad upright, 4 on its side, one
/// column at the accessibility text sizes.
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

/// One project (GET /api/v1/projects): a playlist of the desk's own tracks.
struct ProjectSummary: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let tracks: Int
    /// Seconds, all its tracks together.
    let duration: Double
    let createdAt: Double
    /// The project's own cover link, or nil.
    let art: String?

    var initials: String {
        let words = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        let letters = words.count >= 2 ? words.prefix(2).compactMap(\.first).map(String.init).joined() : String(words.first?.prefix(2) ?? "")
        return letters.uppercased()
    }

    /// "14 tracks · 1 h 32 min", the length left out while there are no tracks.
    var note: String {
        let count = "\(tracks) \(tracks == 1 ? "track" : "tracks")"
        guard tracks > 0, duration >= 60 else { return count }
        let minutes = Int(duration / 60)
        let length = minutes >= 60 ? "\(minutes / 60) h \(minutes % 60) min" : "\(minutes) min"
        return "\(count) · \(length)"
    }
}

/// Your projects, newest first, and whether you may make one. `canCreate` arrives with board #369; until then it's
/// absent and read as false.
struct ProjectsPage: Decodable, Sendable {
    let projects: [ProjectSummary]
    var canCreate: Bool? = nil

    var sorted: [ProjectSummary] { projects.sorted { $0.createdAt > $1.createdAt } }
}

/// What the centred + Add offers on each tab, with the website's words. An item shows only once the app can do it,
/// and + Add hides when its menu would be empty.
enum CollectionsAddItem: String, CaseIterable, Identifiable, Sendable {
    case callout = "Callout"
    case project = "Project"
    case importAudio = "Import"

    var id: String { rawValue }

    var line: String {
        switch self {
        case .callout: "A playlist people send tracks into"
        case .project: "A playlist of your own tracks"
        case .importAudio: "Bring in tracks from your files"
        }
    }

    var symbol: String {
        switch self {
        case .callout: "dot.radiowaves.left.and.right"
        case .project: "music.note.list"
        case .importAudio: "square.and.arrow.down"
        }
    }

    /// The items for one tab, given what the app and the person can do.
    static func items(callouts: Bool, canCreateCallout: Bool, canCreateProject: Bool, canImport: Bool) -> [CollectionsAddItem] {
        callouts
            ? (canCreateCallout ? [.callout] : [])
            : (canImport ? [.importAudio] : []) + (canCreateProject ? [.project] : [])
    }
}

/// Import from the phone waits for its upload route (board #376). Making callouts and projects is read from the
/// routes themselves (`canCreate` on GET /api/v1/collections and GET /api/v1/projects).
enum CollectionsAbilities {
    static let importAudio = false
}

/// GET /api/v1/collections: the callouts, plus whether this person may make one. An older server sends no
/// `canCreate`, which means no.
struct CollectionsPage: Decodable, Sendable {
    let collections: [CollectionSummary]
    var canCreate: Bool? = nil
}

/// A new callout's or project's name, as the website takes it: trimmed, 1 to 60 characters.
enum NewCollectionName {
    static let maxLength = 60

    static func valid(_ raw: String) -> String? {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return (1...maxLength).contains(name.count) ? name : nil
    }
}


/// Whether the person's own link takes tracks (GET /api/v1/settings/receiving). Other fields in the answer are ignored.
struct LinkReceiving: Decodable, Equatable, Sendable {
    let paused: Bool
    /// When a pause set on the website ends, in ms; nil for no end date.
    var pauseUntil: Double? = nil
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

/// The two halves of Collections, in the order the switch shows them.
enum CollectionsTab: String, CaseIterable, Hashable {
    case callouts = "Callouts"
    case projects = "Projects"
}

/// Swiping across Collections moves to the neighbouring tab (#379), but only on a clear sideways swipe: long enough,
/// at least twice as wide as it is tall (so the grid's scroll wins), and not from the screen's left edge (the
/// system's back swipe). Swiping past either end does nothing.
enum CollectionsSwipe {
    static let minDistance: CGFloat = 60
    static let edge: CGFloat = 24

    static func target(from tab: CollectionsTab, dx: CGFloat, dy: CGFloat, startX: CGFloat) -> CollectionsTab? {
        guard startX > edge, abs(dx) >= minDistance, abs(dx) >= 2 * abs(dy) else { return nil }
        let all = CollectionsTab.allCases
        guard let i = all.firstIndex(of: tab) else { return nil }
        let next = dx < 0 ? i + 1 : i - 1
        return all.indices.contains(next) ? all[next] : nil
    }
}
