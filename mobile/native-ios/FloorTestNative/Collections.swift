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

    /// "Receiving", "Not receiving" or "Closed": the line under a callout page's name.
    var stateWords: String {
        let spoken = status.spoken
        return spoken.prefix(1).uppercased() + spoken.dropFirst()
    }

    /// "12 tracks · 3 waiting · 4 kept": the callout page's counts, its state said on the line above.
    var countsLine: String {
        "\(tracks) \(tracks == 1 ? "track" : "tracks") · \(waiting) waiting · \(kept) kept"
    }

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
    /// The project folder it sits in, or nil (GET /api/v1/projects `folderId`; older servers send none).
    var folderId: Int? = nil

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

/// One track in a project (GET /api/v1/projects/[id]/tracks): one of the desk's own files, not a received track.
struct ProjectTrack: Decodable, Identifiable, Equatable, Sendable {
    let id: Int
    let title: String
    let artist: String
    let genre: String?
    let duration: Double?
    let createdAt: Double

    /// The shared player plays FloorTrack; a library track has no sender, BPM or sets.
    var floorTrack: FloorTrack {
        FloorTrack(
            id: id, title: title, artist: artist, genre: genre ?? "", bpm: nil, duration: duration,
            setsOk: false, createdAt: createdAt, sender: "", collection: nil, audio: ""
        )
    }

    /// "Artist · 4:12", the length left out when it isn't known.
    var line: String {
        guard let duration, duration > 0 else { return artist }
        let s = Int(duration.rounded())
        return "\(artist) · \(s / 60):\(String(format: "%02d", s % 60))"
    }
}

/// A track's length as "4:12", or nil when it isn't known.
enum TrackLength {
    static func text(_ duration: Double?) -> String? {
        guard let duration, duration > 0 else { return nil }
        let s = Int(duration.rounded())
        return "\(s / 60):\(String(format: "%02d", s % 60))"
    }
}

/// The search on a project or callout page: the words typed, found in a track's title or artist, case and accents
/// ignored. Nothing typed shows every track.
enum FolderSearch {
    static func matches(_ query: String, title: String, artist: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return true }
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        return title.range(of: q, options: options) != nil || artist.range(of: q, options: options) != nil
    }
}

/// Your projects, newest first, and whether you may make one. `canCreate` arrives with board #369; until then it's
/// absent and read as false.
struct ProjectsPage: Decodable, Sendable {
    let projects: [ProjectSummary]
    var canCreate: Bool? = nil
    /// The desk's project folders, oldest first (#375). Older servers send none.
    var folders: [ProjectFolder]? = nil

    var sorted: [ProjectSummary] { projects.sorted { $0.createdAt > $1.createdAt } }
    /// Projects in no folder (or in a folder the list doesn't carry), newest first: the ones shown loose on the tab.
    var loose: [ProjectSummary] {
        let known = Set((folders ?? []).map(\.id))
        return sorted.filter { $0.folderId.map { !known.contains($0) } ?? true }
    }
    /// One folder's projects, newest first.
    func projects(in folder: ProjectFolder) -> [ProjectSummary] { sorted.filter { $0.folderId == folder.id } }
}

/// A folder of projects (GET /api/v1/projects `folders`, #375): only the owner and A&R / Admin make and fill them.
struct ProjectFolder: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    /// How many projects are in it.
    let count: Int
    let createdAt: Double
    /// The folder's own cover link, or nil.
    let art: String?

    var note: String { "\(count) \(count == 1 ? "project" : "projects")" }
}

/// PATCH /api/v1/projects/[id] (#382): a new name, a move into or out of a folder, or both. A key left nil isn't sent;
/// `folder: .some(nil)` sends null, which takes the project out of its folder.
struct ProjectChange: Encodable, Equatable, Sendable {
    var name: String? = nil
    var folder: Int?? = nil

    enum CodingKeys: String, CodingKey { case name, folderId }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        if let folder {
            if let id = folder { try c.encode(id, forKey: .folderId) } else { try c.encodeNil(forKey: .folderId) }
        }
    }
}

/// What the centred + Add offers on each tab, with the website's words. An item shows only once the app can do it,
/// and + Add hides when its menu would be empty.
enum CollectionsAddItem: String, CaseIterable, Identifiable, Sendable {
    case callout = "Callout"
    case project = "Project"
    case importAudio = "Import"
    case folder = "Folder"

    var id: String { rawValue }

    var line: String {
        switch self {
        case .callout: "A playlist people send tracks into"
        case .project: "A playlist of your own tracks"
        case .importAudio: "Bring in tracks from your files"
        case .folder: "A folder to keep projects together"
        }
    }

    var symbol: String {
        switch self {
        case .callout: "dot.radiowaves.left.and.right"
        case .project: "music.note.list"
        case .importAudio: "square.and.arrow.down"
        case .folder: "folder.badge.plus"
        }
    }

    /// The items for one tab, given what the app and the person can do.
    /// Folder shows only when the server sends folders (#375), so an older server never offers a button that fails.
    static func items(callouts: Bool, canCreateCallout: Bool, canCreateProject: Bool, canImport: Bool,
                      canCreateFolder: Bool = false) -> [CollectionsAddItem] {
        callouts
            ? (canCreateCallout ? [.callout] : [])
            : (canImport ? [.importAudio] : []) + (canCreateProject ? [.project] : []) + (canCreateFolder ? [.folder] : [])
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
    /// May set a track cap (the plan decides).
    var canStopAt: Bool? = nil
    /// May switch on private sharing (a site switch).
    var canShare: Bool? = nil
    var genres: GenreChoice? = nil
}

/// The genres the website suggests for a callout, and how many a callout may have.
struct GenreChoice: Decodable, Sendable, Equatable {
    let suggested: [String]
    let max: Int
    let maxLength: Int
}

/// A new callout as the owner's sheet fills it (mock S1-create): kept as typed, checked and shaped only on save.
struct CalloutDraft: Equatable, Sendable {
    var name: String
    var receiving = true
    var closesOn: Date? = nil
    var stopAt = ""
    var wanted = ""
    var bpmMin = ""
    var bpmMax = ""
    var vibe = ""
    var genres: [String] = []
    var sharePrivately = false

    static let wantedMax = 120
    static let vibeMax = 200
    static let bpmRange = 40...250
    static let stopAtRange = 1...100_000

    init(name: String) { self.name = name }

    /// The offset the website sends (JavaScript's getTimezoneOffset: minutes behind UTC, so UTC+1 is -60), which the
    /// server uses to close the callout at the end of the receiver's own day.
    static func browserOffset(_ zone: TimeZone, at date: Date = .now) -> Int { -zone.secondsFromGMT(for: date) / 60 }

    private static func number(_ s: String) -> Int? { Int(s.trimmingCharacters(in: .whitespaces)) }
    private static func blank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespaces).isEmpty }

    /// The first thing that stops a save, in plain words; nil when it can be saved.
    var problem: String? {
        if NewCollectionName.valid(name) == nil { return "Name the callout." }
        if !Self.blank(stopAt), !(Self.number(stopAt).map(Self.stopAtRange.contains) ?? false) {
            return "Stop at takes a number from 1 to 100,000."
        }
        for b in [bpmMin, bpmMax] where !Self.blank(b) {
            if !(Self.number(b).map(Self.bpmRange.contains) ?? false) { return "BPM goes from 40 to 250." }
        }
        if let lo = Self.number(bpmMin), let hi = Self.number(bpmMax), lo > hi { return "The lowest BPM is above the highest." }
        return nil
    }

    /// Adds or removes a genre, never past the callout's limit.
    mutating func toggle(genre: String, max: Int) {
        if let i = genres.firstIndex(of: genre) { genres.remove(at: i) }
        else if genres.count < max { genres.append(genre) }
    }

    /// The whole settings form, as PATCH /api/v1/collections/[id] takes it (every key, null clears).
    func settings(tzOffsetMinutes: Int, calendar: Calendar = .current) -> CalloutSettings {
        let day = closesOn.map { d -> String in
            let c = calendar.dateComponents([.year, .month, .day], from: d)
            return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
        }
        return CalloutSettings(
            name: NewCollectionName.valid(name) ?? "",
            closesOn: day,
            tzOffsetMinutes: tzOffsetMinutes,
            stopAt: Self.number(stopAt),
            wanted: String(wanted.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.wantedMax)),
            bpmMin: Self.number(bpmMin),
            bpmMax: Self.number(bpmMax),
            vibe: String(vibe.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.vibeMax)),
            genres: genres,
            sharePrivately: sharePrivately
        )
    }
}

/// The body of PATCH /api/v1/collections/[id]. Every key is always sent, null included, so nothing is wiped by omission.
struct CalloutSettings: Encodable, Equatable, Sendable {
    let name: String
    let closesOn: String?
    let tzOffsetMinutes: Int
    let stopAt: Int?
    let wanted: String
    let bpmMin: Int?
    let bpmMax: Int?
    let vibe: String
    let genres: [String]
    let sharePrivately: Bool

    private enum Keys: String, CodingKey { case name, closesOn, tzOffsetMinutes, stopAt, wanted, bpmMin, bpmMax, vibe, genres, sharePrivately }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(name, forKey: .name)
        try c.encode(closesOn, forKey: .closesOn)
        try c.encode(tzOffsetMinutes, forKey: .tzOffsetMinutes)
        try c.encode(stopAt, forKey: .stopAt)
        try c.encode(wanted, forKey: .wanted)
        try c.encode(bpmMin, forKey: .bpmMin)
        try c.encode(bpmMax, forKey: .bpmMax)
        try c.encode(vibe, forKey: .vibe)
        try c.encode(genres, forKey: .genres)
        try c.encode(sharePrivately, forKey: .sharePrivately)
    }
}

/// A new callout's or project's name, as the website takes it: trimmed, 1 to 60 characters.
enum NewCollectionName {
    static let maxLength = 60

    static func valid(_ raw: String) -> String? {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return (1...maxLength).contains(name.count) ? name : nil
    }

    /// The name a project gets when the person leaves it blank: "FloorTest Project 01", then 02 and on, one past the
    /// highest number already used that way, so each unnamed project can still be told apart.
    static func defaultProject(existing: [String]) -> String { nextDefault("FloorTest Project ", existing: existing) }

    /// The name a folder gets when the person leaves it blank: "FloorTest Folder 01", then 02 and on, as projects do.
    static func defaultFolder(existing: [String]) -> String { nextDefault("FloorTest Folder ", existing: existing) }

    private static func nextDefault(_ prefix: String, existing: [String]) -> String {
        let used = existing.compactMap { name -> Int? in
            guard name.hasPrefix(prefix) else { return nil }
            return Int(name.dropFirst(prefix.count))
        }
        return prefix + String(format: "%02d", (used.max() ?? 0) + 1)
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

/// Covers set from the app (POST and DELETE /api/v1/collections|projects/[id]/art, board #385). The owner wants the
/// uploaded quality kept (8 Dec): the app sends the photo at full size up to 4000 px, as a high-quality JPEG (iPhone
/// photos are often HEIC), stepping the quality down only if needed to stay under the upload cap.
enum CoverUpload {
    enum Kind: String, Sendable { case callout = "collections", project = "projects" }

    /// The longest side sent (owner, 8 Dec: 2a). Any phone photo fits whole.
    static let maxSide: Double = 4000
    /// JPEG qualities tried in turn; the first that fits `maxBytes` is sent.
    static let qualities: [CGFloat] = [0.92, 0.88, 0.84, 0.8, 0.75, 0.7, 0.6]
    /// The server's cap for covers, folder covers and the profile picture (BACKEND, 8 Dec: at most 4,000,000 bytes).
    static let maxBytes = 4_000_000

    /// The size to draw a picked photo at: never larger than it is, the longest side at most `maxSide`.
    static func fitted(width: Double, height: Double) -> (width: Double, height: Double) {
        let longest = max(width, height)
        guard longest > maxSide, longest > 0 else { return (width.rounded(), height.rounded()) }
        let k = maxSide / longest
        return ((width * k).rounded(), (height * k).rounded())
    }

    /// One "file" part, as the route reads it.
    static func multipart(jpeg: Data, boundary: String) -> Data {
        var body = Data()
        body.append(Data("--\(boundary)\r\n".utf8))
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"cover.jpg\"\r\n".utf8))
        body.append(Data("Content-Type: image/jpeg\r\n\r\n".utf8))
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return body
    }
}

/// The colour covers (owner, 7 Dec: nobody should be forced to add a photo). Each pair runs top-left to bottom-right.
/// A callout or project with no cover of its own shows the one its id picks, so it looks the same every time.
enum CoverGradient {
    static let palette: [(UInt32, UInt32)] = [
        (0xFDB8DA, 0xE24FE0), (0xFFD3A5, 0xFD6585), (0xA1C4FD, 0x4A6CF7), (0xB8F5D0, 0x1FA97A),
        (0xFFF1A8, 0xF7A23B), (0xD4C1FF, 0x7A4CF0), (0x9EEBF5, 0x2A8FD6), (0xFFB6A3, 0xE0433A),
        (0xC9F2A0, 0x4FA83D), (0xF5C6FF, 0x9B3FD1), (0xFFE0B5, 0xE07A2E), (0xB5E8FF, 0x5B6BE8),
        (0xFFC4D6, 0xC2306B), (0xD8F7C2, 0x2E9C8E), (0xE6D3FF, 0x4B3BB5), (0xFFF3C4, 0xD1A21F),
        (0xBFE9E1, 0x23807A), (0xFFCFB8, 0xB4452C), (0xCDE0FF, 0x2F4FA8), (0xF2D4C9, 0x8C4A5C),
        (0x2B2B2B, 0x7A7A7A), (0x1E2A44, 0x6E8BD9), (0x3A1F3D, 0xD9659B), (0x1F3A2E, 0x6FD99A),
    ]

    /// The default cover for an id: the same id always gives the same pair.
    static func index(for seed: Int) -> Int {
        let count = palette.count
        return ((seed % count) + count) % count
    }
}

/// Which pictures the app fetches as it opens (owner, 7 Dec: "artworks pre loaded on everything"), in the order they
/// are most likely seen: the Queue's next cards, then callout covers, then projects and their folders. Each once.
enum ArtWarmUp {
    /// The Queue can be long; only the cards coming up next are fetched ahead.
    static let queueAhead = 20

    static func paths(queue: [String?], callouts: [CollectionSummary], projects: [ProjectSummary], folders: [ProjectFolder]) -> [String] {
        let all = queue.prefix(queueAhead).compactMap { $0 }
            + callouts.flatMap { $0.covers ?? [] }
            + projects.compactMap(\.art)
            + folders.compactMap(\.art)
        var seen = Set<String>()
        return all.filter { seen.insert($0).inserted }
    }
}
