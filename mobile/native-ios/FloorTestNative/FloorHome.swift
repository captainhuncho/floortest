import Foundation

/// The Floor's numbers from GET /api/v1/floor: counts only, the same as the website's Floor. A missing count reads
/// as 0, so an older or newer server can't break the screen.
struct FloorStats: Decodable, Equatable, Sendable {
    var waiting = 0
    var stale = 0
    var keptWeek = 0
    var receivedWeek = 0
    /// A desk that has never had a track: sharing the link is the first job.
    var fresh = false

    enum CodingKeys: String, CodingKey { case waiting, stale, keptWeek, receivedWeek, fresh }

    init(waiting: Int = 0, stale: Int = 0, keptWeek: Int = 0, receivedWeek: Int = 0, fresh: Bool = false) {
        self.waiting = waiting; self.stale = stale; self.keptWeek = keptWeek; self.receivedWeek = receivedWeek
        self.fresh = fresh
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        waiting = (try? c.decodeIfPresent(Int.self, forKey: .waiting)) ?? 0
        stale = (try? c.decodeIfPresent(Int.self, forKey: .stale)) ?? 0
        keptWeek = (try? c.decodeIfPresent(Int.self, forKey: .keptWeek)) ?? 0
        receivedWeek = (try? c.decodeIfPresent(Int.self, forKey: .receivedWeek)) ?? 0
        fresh = (try? c.decodeIfPresent(Bool.self, forKey: .fresh)) == true
    }
}

/// The Floor's words, kept out of the view so they can be tested (floor-queue-spec.md, 29 Nov).
enum FloorHome {
    /// The website's hour bands (src/app/dashboard/floor/page.tsx).
    static func dayPart(hour: Int) -> String {
        hour < 5 ? "Late night" : hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"
    }

    /// "Welcome, Ama" for a new account, otherwise "Morning, Ama"; no name, just the first word.
    static func greeting(stats: FloorStats, firstName: String?, hour: Int) -> String {
        let opener = stats.fresh ? "Welcome" : dayPart(hour: hour)
        let name = firstName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? opener : "\(opener), \(name)"
    }

    static func summary(_ stats: FloorStats) -> String {
        if stats.fresh { return "Your link is ready. Share it and tracks land here." }
        if stats.waiting > 0 { return "\(stats.waiting) \(stats.waiting == 1 ? "track" : "tracks") waiting for you." }
        return "You're all caught up."
    }

    static let offline = "You're offline. Check your connection and try again."
    static let partial = "Couldn't load the count. Pull to refresh."
    static let loadFailedTitle = "Couldn't load your Floor"
    static let loadFailed = "Check your connection and try again."
    static let stillLoading = "Still loading…"
    static let linkHelp = "Senders upload a WAV or MP3. They don't need an account."
    static let startSteps = [
        "Share your link with artists, labels or promoters.",
        "Play a track in Queue, then tap Keep or Not for me.",
        "Prepare your kept tracks for a set.",
    ]
}

/// The Floor as a catch-up list (owner's pick B, 30 Nov; board #277): up to four rows in the owner's order, each a
/// whole-row tap. Built only from what the server already sends (/floor, /queue, /collections, /prepare); there is
/// no last-visit record, so the words say "this week", never "since Friday".
enum FloorBrief {
    struct Row: Identifiable, Equatable, Sendable {
        enum Kind: Equatable, Sendable { case new, stale, callout(CollectionSummary), crate }
        let kind: Kind
        /// The number shown in the row's chip; nil for a row with an icon instead (the closing callout).
        var count: Int? = nil
        /// The words after the chip, or the whole title when there's no count.
        let words: String
        /// "5 waiting to review", for VoiceOver and tests.
        var title: String { count.map { "\($0) \(words)" } ?? words }
        var id: String {
            switch kind {
            case .new: "new"
            case .stale: "stale"
            case .callout(let c): "callout-\(c.id)"
            case .crate: "crate"
            }
        }
    }

    static let dayMS = 86_400_000.0
    static let staleDays = 7.0

    static func rows(stats: FloorStats, queue: [FloorTrack]?, collections: [CollectionSummary]?, crate: Int,
                     now: Double, calendar: Calendar = .current) -> [Row] {
        var rows: [Row] = []
        // A track waiting over a week counts only in its own row, never in both (owner, 2 Dec).
        let fresh = max(0, stats.waiting - stats.stale)
        // Titles only, no detail lines under them (owner, 2 Dec).
        if fresh > 0 {
            // "Waiting", not "new": only the banner above says new (owner, 4 Dec; board #306).
            rows.append(Row(kind: .new, count: fresh, words: "waiting to review"))
        }
        if stats.stale > 0 {
            rows.append(Row(kind: .stale, count: stats.stale, words: "waiting over a week"))
        }
        if let c = closingCallout(collections, now: now) {
            rows.append(Row(kind: .callout(c), words: "\(c.name) closes \(closingDay(c.closesAt ?? now, now: now, calendar: calendar))"))
        }
        if crate > 0 {
            rows.append(Row(kind: .crate, count: crate, words: "kept, ready for your set"))
        }
        return rows
    }

    /// The open callout that closes soonest, if it closes within the next 7 days.
    static func closingCallout(_ collections: [CollectionSummary]?, now: Double) -> CollectionSummary? {
        (collections ?? [])
            .filter { c in
                guard c.active, !c.closed, let at = c.closesAt else { return false }
                return at > now && at - now <= staleDays * dayMS
            }
            .min { ($0.closesAt ?? 0) < ($1.closesAt ?? 0) }
    }

    static func closingDay(_ at: Double, now: Double, calendar: Calendar) -> String {
        let close = Date(timeIntervalSince1970: at / 1000), today = Date(timeIntervalSince1970: now / 1000)
        if calendar.isDate(close, inSameDayAs: today) { return "today" }
        if let next = calendar.date(byAdding: .day, value: 1, to: today), calendar.isDate(close, inSameDayAs: next) {
            return "tomorrow"
        }
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = Locale(identifier: "en_GB")
        f.dateFormat = "EEEE"
        return f.string(from: close)
    }

    /// "3 things this week.": the count in figures, like the rows below (owner, 4 Dec).
    static func headline(_ rows: [Row]) -> String {
        guard !rows.isEmpty else { return "Nothing waiting. You're caught up." }
        return countLine(rows) + "."
    }

    /// "3 things this week", for the line that adds the listening time after a dot.
    static func countLine(_ rows: [Row]) -> String {
        "\(rows.count) \(rows.count == 1 ? "thing" : "things") this week"
    }

    /// Minutes to hear everything waiting, only when the queue matches the count and every length is known.
    static func minutes(queue: [FloorTrack]?, waiting: Int) -> Int? {
        guard let queue, !queue.isEmpty, queue.count == waiting else { return nil }
        let lengths = queue.compactMap(\.duration)
        guard lengths.count == queue.count else { return nil }
        return max(1, Int((lengths.reduce(0, +) / 60).rounded()))
    }

    static func minutesLine(_ minutes: Int) -> String {
        "\(minutes) min to listen"
    }

    /// "MONDAY 30 NOVEMBER"
    static func dateLine(now: Double, calendar: Calendar = .current) -> String {
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = Locale(identifier: "en_GB")
        f.dateFormat = "EEEE d MMMM"
        return f.string(from: Date(timeIntervalSince1970: now / 1000)).uppercased()
    }
}

/// New-track counts (owner, 4 Dec; board #306): each collection, and the main link, counts the waiting tracks that
/// arrived since you last opened it. Opening a collection clears its count; opening the Queue clears the link's.
/// The Floor shows one banner, for the place with the most new tracks, and the Collections tab shows each count.
/// The times are kept on this phone (owner's pick, 4 Dec), so the website and other devices keep their own.
/// Built from the waiting tracks GET /api/v1/queue already sends, so a track already decided isn't counted.
enum FloorBanners {
    struct Banner: Identifiable, Equatable, Sendable {
        /// The collection's name; nil for tracks sent to the main link.
        let collection: String?
        let count: Int
        var id: String { FloorBanners.key(collection) }
        /// "3 new"
        var badge: String { "\(count) new" }
        /// "in Harmattan Callout" or "on your link"
        var place: String { collection.map { "in \($0)" } ?? "on your link" }
        /// "3 new tracks in Harmattan Callout", for VoiceOver.
        var title: String { "\(count) new \(count == 1 ? "track" : "tracks") \(place)" }
    }

    static let linkKey = "link"
    static func key(_ collection: String?) -> String { collection.map { "c:\($0)" } ?? linkKey }

    /// Every place with new tracks, the most first; a tie puts the link first, then collections by name.
    /// `since` gives when a place was last opened (ms).
    static func banners(queue: [FloorTrack]?, since: (String) -> Double) -> [Banner] {
        guard let queue else { return [] }
        var counts: [String?: Int] = [:]
        for track in queue {
            let name = track.collection?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let collection: String? = name.isEmpty ? nil : name
            if track.createdAt > since(key(collection)) { counts[collection, default: 0] += 1 }
        }
        return counts.map { Banner(collection: $0.key, count: $0.value) }.sorted { a, b in
            if a.count != b.count { return a.count > b.count }
            if (a.collection == nil) != (b.collection == nil) { return a.collection == nil }
            return (a.collection ?? "") < (b.collection ?? "")
        }
    }

    /// The one banner the Floor shows.
    static func top(queue: [FloorTrack]?, since: (String) -> Double) -> Banner? {
        banners(queue: queue, since: since).first
    }

    /// New tracks in one collection, for its row on the Collections tab.
    static func count(collection: String, queue: [FloorTrack]?, since: (String) -> Double) -> Int {
        banners(queue: queue, since: since).first { $0.collection == collection }?.count ?? 0
    }
}

/// When each place was last opened, kept on the phone. Before anything is opened, counts start from the first
/// time the app asked, so a fresh install shows nothing as new.
struct NewTrackMarks {
    let defaults: UserDefaults
    static let standard = NewTrackMarks(defaults: .standard)
    static let startKey = "newTracksStart"
    static let prefix = "newTracksSeen."

    static var nowMS: Double { Date.now.timeIntervalSince1970 * 1000 }

    func since(_ key: String) -> Double {
        if let seen = defaults.object(forKey: Self.prefix + key) as? Double { return seen }
        if let start = defaults.object(forKey: Self.startKey) as? Double { return start }
        let now = Self.nowMS
        defaults.set(now, forKey: Self.startKey)
        return now
    }

    func markSeen(_ key: String, at now: Double = NewTrackMarks.nowMS) {
        defaults.set(now, forKey: Self.prefix + key)
    }
}

/// How FloorTest works: the website's tour steps (src/lib/tour.ts), worded for the phone (no keyboard keys).
enum HowItWorks {
    struct Step: Identifiable, Equatable, Sendable {
        let id: String
        let title: String
        let lines: [String]
    }

    static let steps: [Step] = [
        Step(id: "link", title: "Your link is your inbox", lines: [
            "Senders open your link and upload the original file. They don't need an account.",
            "Each sender gets an honest receipt: Delivered, Listened, Downloaded, Played out.",
        ]),
        Step(id: "floor", title: "The Floor shows what needs you", lines: [
            "New tracks, the next one to hear, and how your week is going.",
            "A track waiting more than 7 days is marked, so nothing sits forgotten.",
        ]),
        Step(id: "queue", title: "Keep or Not for me", lines: [
            "In the Queue, play a track, then tap Keep or Not for me.",
            "Your decisions stay private. Senders see Listened, Downloaded, Played out and any reply you send.",
        ]),
        Step(id: "collections", title: "Collections for callouts", lines: [
            "Optional. A collection adds a brief to your link: genres, BPM and a closing date.",
            "Senders see what you're after, so more of what lands fits.",
        ]),
        Step(id: "prepare", title: "Take kept tracks to your set", lines: [
            "Prepare saves your kept tracks for your set.",
            "Mark what you played, and the sender's receipt says Played out.",
        ]),
    ]

    static let finish = (
        title: "Share your link",
        line: "Your first track arrives when someone has your link. Put it in your bio, a story or a callout."
    )
}
