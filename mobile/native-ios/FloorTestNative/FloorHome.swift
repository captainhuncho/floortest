import Foundation

/// The Floor's numbers from GET /api/v1/floor: counts only, the same as the website's Floor. A missing count reads
/// as 0, so an older or newer server can't break the screen.
struct FloorStats: Decodable, Equatable, Sendable {
    var waiting = 0
    var stale = 0
    /// A desk that has never had a track: sharing the link is the first job.
    var fresh = false

    enum CodingKeys: String, CodingKey { case waiting, stale, fresh }

    init(waiting: Int = 0, stale: Int = 0, fresh: Bool = false) {
        self.waiting = waiting; self.stale = stale; self.fresh = fresh
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        waiting = (try? c.decodeIfPresent(Int.self, forKey: .waiting)) ?? 0
        stale = (try? c.decodeIfPresent(Int.self, forKey: .stale)) ?? 0
        fresh = (try? c.decodeIfPresent(Bool.self, forKey: .fresh)) == true
    }
}

/// The Floor's words, kept out of the view so they can be tested (floor-queue-spec.md, 29 Nov).
enum FloorHome {
    /// How often an open Floor re-reads itself in the background (owner, 5 Dec: every 60 seconds; live push later).
    static let quietRefreshSeconds: Double = 60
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

    static func rows(stats: FloorStats, collections: [CollectionSummary]?, crate: Int,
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
            rows.append(Row(kind: .crate, count: crate, words: "kept, go to Prepare"))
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

/// The Your link card's switch and callout line (owner, 4 Dec; board #308). Closing asks first; opening is instant.
/// Both change at once on screen and undo themselves, with a message, if the server says no.
enum LinkSwitch {
    /// The switch names the state it is in: "Open for tracks" or "Closed for tracks" (owner, 5 Dec).
    static let openLabel = "Open for tracks"
    static let closedLabel = "Closed for tracks"
    static func label(open: Bool) -> String { open ? openLabel : closedLabel }
    static let confirmTitle = "Close your link?"
    static let confirmMessage = "Senders will see that you're not taking music right now. You can open it again any time."
    static let confirmButton = "Close link"
    static let dontAskButton = "Close link, don't ask again"
    /// "Don't ask again" shows from the second time the close question is asked (owner, 5 Dec).
    static func offersDontAsk(timesAsked: Int) -> Bool { timesAsked >= 1 }
    /// Opening sends the website's one email to anyone who asked to hear when the link reopens (owner, 5 Dec).
    static let openedNote = "Link open. Anyone waiting will get an email."
    static let failed = "Couldn't change your link. Try again."
    /// The line under an open link, so the card keeps its height whichever way the switch is.
    static let openLine = "Open. Anyone with your link can send you tracks."

    /// The one line under the switch: the emailed note for 5 seconds after opening, then `openLine`; `closedLine` when closed.
    static func statusLine(_ link: LinkReceiving, justOpened: Bool, now: Double, calendar: Calendar) -> String {
        if let closed = closedLine(link, now: now, calendar: calendar) { return closed }
        return justOpened ? openedNote : openLine
    }

    /// The server's own words when it sent some (a 429 says "Too many tries. Try again shortly."; owner, 5 Dec),
    /// else `failed`. FloorTest's "no words" fallback counts as none.
    static func failure(_ error: Error) -> String {
        guard case FloorTestError.message(let words) = error, !words.isEmpty, words != FloorTestError.noWords else { return failed }
        return words
    }

    /// The line under a closed link: "Closed until 12 December." for a pause with an end date set on the website,
    /// else "Closed. Senders see you're not taking music right now.". Nil while the link is open.
    static func closedLine(_ link: LinkReceiving, now: Double, calendar: Calendar) -> String? {
        guard link.paused else { return nil }
        guard let until = link.pauseUntil, until > now else { return "Closed. Senders see you're not taking music right now." }
        return "Closed until \(dayMonth(until, calendar: calendar))."
    }

    /// "Harmattan Callout open until Friday" for the open callout that closes soonest ("closes today" on its last day;
    /// a date when it's over a week away). Nil when no open callout has a closing date.
    static func calloutLine(_ collections: [CollectionSummary]?, now: Double, calendar: Calendar) -> String? {
        let open = (collections ?? []).filter { c in
            guard c.active, !c.closed, let at = c.closesAt else { return false }
            return at > now
        }
        guard let c = open.min(by: { ($0.closesAt ?? 0) < ($1.closesAt ?? 0) }), let at = c.closesAt else { return nil }
        let day = FloorBrief.closingDay(at, now: now, calendar: calendar)
        if day == "today" { return "\(c.name) closes today" }
        let soon = at - now <= FloorBrief.staleDays * FloorBrief.dayMS
        return "\(c.name) open until \(soon ? day : dayMonth(at, calendar: calendar))"
    }

    private static func dayMonth(_ at: Double, calendar: Calendar) -> String {
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = Locale(identifier: "en_GB")
        f.dateFormat = "d MMMM"
        return f.string(from: Date(timeIntervalSince1970: at / 1000))
    }
}

/// New-track counts (owner, 4 Dec; board #306): a waiting track stays new until it has been played (heard past the
/// listen threshold, on the website or in the app; owner, 4 Dec), so every device agrees and a fresh install isn't blank.
/// Each collection, and the main link, counts its unplayed waiting tracks. The Floor shows one banner, for the place
/// with the most, and the Collections tab shows each count. Built from GET /api/v1/queue, so a decided track isn't counted.
enum FloorBanners {
    struct Banner: Identifiable, Equatable, Sendable {
        /// The collection's name; nil for tracks sent to the main link.
        let collection: String?
        let count: Int
        var id: String { collection.map { "c:\($0)" } ?? "link" }
        /// "3 new"
        var badge: String { "\(count) new" }
        /// "in Harmattan Callout" or "on your link"
        var place: String { collection.map { "in \($0)" } ?? "on your link" }
        /// "3 new tracks in Harmattan Callout", for VoiceOver.
        var title: String { "\(count) new \(count == 1 ? "track" : "tracks") \(place)" }
    }

    /// Every collection with unplayed tracks, the most first, a tie by name. Tracks sent to the main link make no banner:
    /// they wait in Queue, counted in the Floor's "waiting to review" row (owner, 4 Dec).
    static func banners(queue: [FloorTrack]?) -> [Banner] {
        guard let queue else { return [] }
        var counts: [String?: Int] = [:]
        for track in queue where track.played != true {
            let name = track.collection?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !name.isEmpty { counts[name, default: 0] += 1 }
        }
        return counts.map { Banner(collection: $0.key, count: $0.value) }.sorted { a, b in
            if a.count != b.count { return a.count > b.count }
            if (a.collection == nil) != (b.collection == nil) { return a.collection == nil }
            return (a.collection ?? "") < (b.collection ?? "")
        }
    }

    /// The one banner the Floor shows.
    static func top(queue: [FloorTrack]?) -> Banner? { banners(queue: queue).first }

    /// New tracks in one collection, for its row on the Collections tab.
    static func count(collection: String, queue: [FloorTrack]?) -> Int {
        banners(queue: queue).first { $0.collection == collection }?.count ?? 0
    }
}

/// The plan line in Your link (owner, 5 Dec; board #309): "Free plan · 2 of 20 tracks", amber from 80% full.
/// The count is every track on the desk (the server's limit has no monthly reset). No tap until the app has a plan screen.
enum PlanLine {
    struct Line: Equatable { let words: String; let nearLimit: Bool }

    /// Nil when the server didn't send a plan name, count and limit.
    static func line(_ me: Me?) -> Line? {
        guard let name = me?.planName?.trimmingCharacters(in: .whitespaces), !name.isEmpty,
              let used = me?.used, let limit = me?.limit, limit > 0, used >= 0 else { return nil }
        let plan = name.lowercased().hasSuffix("plan") ? name : "\(name) plan"
        return Line(words: "\(plan) · \(used) of \(limit) \(limit == 1 ? "track" : "tracks")", nearLimit: used * 5 >= limit * 4)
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

/// What a share button can send (owner, 6 Dec; board #347): every share in the app opens one card preview first.
enum ShareTarget: Hashable, Sendable {
    case link
    case callout(id: Int, name: String)
}

/// The card preview's picker (owner, 6 Dec; Jessy's spec #345): each open callout closing soonest first (no end date
/// last), then your link. It starts on the callout closing soonest, or on the link when none is open. Closed, paused and past
/// callouts are never offered, as the card route refuses them.
enum ShareCard {
    static func targets(_ collections: [CollectionSummary]?, now: Double) -> [ShareTarget] {
        let open = (collections ?? []).filter { c in c.active && !c.closed && (c.closesAt.map { $0 > now } ?? true) }
        let ordered = open.sorted { a, b in
            switch (a.closesAt, b.closesAt) {
            case let (x?, y?): return x < y
            case (nil, _?): return false
            case (_?, nil): return true
            case (nil, nil): return a.name < b.name
            }
        }
        return ordered.map { .callout(id: $0.id, name: $0.name) } + [.link]
    }

    static func start(_ targets: [ShareTarget]) -> ShareTarget {
        targets.first { if case .callout = $0 { true } else { false } } ?? .link
    }

    /// A callout the server won't draw (closed, full, paused) leaves the picker and the next one is chosen, or your link
    /// when none is left. Your link always stays.
    static func drop(_ target: ShareTarget, from targets: [ShareTarget]) -> (targets: [ShareTarget], next: ShareTarget) {
        guard target != .link, let index = targets.firstIndex(of: target) else { return (targets, target) }
        let left = targets.filter { $0 != target }
        return (left, left.indices.contains(index) ? left[index] : .link)
    }
}
