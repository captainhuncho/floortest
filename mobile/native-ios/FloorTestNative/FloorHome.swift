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
        let title: String
        let detail: String?
        var id: String {
            switch kind {
            case .new: "new"
            case .stale: "stale"
            case .callout(let c): "callout-\(c.id)"
            case .crate: "crate"
            }
        }
        /// The row as VoiceOver reads it: one button, one sentence.
        var label: String { [title, detail].compactMap { $0 }.joined(separator: ". ") }
    }

    static let dayMS = 86_400_000.0
    static let staleDays = 7.0

    static func rows(stats: FloorStats, queue: [FloorTrack]?, collections: [CollectionSummary]?, crate: Int,
                     now: Double, calendar: Calendar = .current) -> [Row] {
        var rows: [Row] = []
        // A track waiting over a week counts only in its own row, never in both (owner, 2 Dec).
        let fresh = max(0, stats.waiting - stats.stale)
        if fresh > 0 {
            let recent = queue?.filter { now - $0.createdAt <= staleDays * dayMS }
            rows.append(Row(kind: .new, title: "\(fresh) new \(fresh == 1 ? "track" : "tracks") to hear", detail: newDetail(recent)))
        }
        if stats.stale > 0 {
            rows.append(Row(kind: .stale, title: "\(stats.stale) waiting over a week", detail: oldest(queue, now: now)))
        }
        if let c = closingCallout(collections, now: now) {
            rows.append(Row(kind: .callout(c), title: "\(c.name) closes \(closingDay(c.closesAt ?? now, now: now, calendar: calendar))",
                            detail: c.waiting > 0 ? "\(c.waiting) still to hear, \(c.kept) kept so far" : "\(c.kept) kept so far"))
        }
        if crate > 0 {
            rows.append(Row(kind: .crate, title: "\(crate) kept, ready for your set",
                            detail: stats.keptWeek > 0 ? "\(stats.keptWeek) kept this week" : nil))
        }
        return rows
    }

    /// "Kwame Ofori sent 2. Mostly Afro House." Only what is true: a sender who sent more than one, a genre that is
    /// more than half of what's waiting. One track: who sent it.
    static func newDetail(_ queue: [FloorTrack]?) -> String? {
        guard let queue, !queue.isEmpty else { return nil }
        if queue.count == 1 { return "From \(queue[0].sender)." }
        var parts: [String] = []
        if let top = mostCommon(queue.map(\.sender)), top.count > 1 { parts.append("\(top.value) sent \(top.count).") }
        if let genre = mostCommon(queue.map(\.genre)), genre.count * 2 > queue.count { parts.append("Mostly \(genre.value).") }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    private static func mostCommon(_ values: [String]) -> (value: String, count: Int)? {
        let clean = values.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        let counts = Dictionary(clean.map { ($0, 1) }, uniquingKeysWith: +)
        // Ties go to the name that came first in the queue, so the line doesn't change between loads.
        guard let best = counts.values.max() else { return nil }
        return clean.first { counts[$0] == best }.map { ($0, best) }
    }

    /// "Oldest from Tunde Bello, 9 days ago" (no title: titles run long and wrap the row)
    static func oldest(_ queue: [FloorTrack]?, now: Double) -> String? {
        guard let t = queue?.filter({ now - $0.createdAt > staleDays * dayMS }).min(by: { $0.createdAt < $1.createdAt })
        else { return nil }
        let days = Int((now - t.createdAt) / dayMS)
        return "Oldest from \(t.sender), \(days) days ago"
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

    private static let counts = ["One", "Two", "Three", "Four"]

    static func headline(_ rows: [Row]) -> String {
        guard !rows.isEmpty else { return "Nothing waiting. You're caught up." }
        let n = rows.count <= counts.count ? counts[rows.count - 1] : "\(rows.count)"
        return "\(n) \(rows.count == 1 ? "thing" : "things") this week."
    }

    /// Minutes to hear everything waiting, only when the queue matches the count and every length is known.
    static func minutes(queue: [FloorTrack]?, waiting: Int) -> Int? {
        guard let queue, !queue.isEmpty, queue.count == waiting else { return nil }
        let lengths = queue.compactMap(\.duration)
        guard lengths.count == queue.count else { return nil }
        return max(1, Int((lengths.reduce(0, +) / 60).rounded()))
    }

    static func minutesLine(_ minutes: Int) -> String {
        "About \(minutes) \(minutes == 1 ? "minute" : "minutes") of listening."
    }

    /// "MONDAY 30 NOVEMBER"
    static func dateLine(now: Double, calendar: Calendar = .current) -> String {
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = Locale(identifier: "en_GB")
        f.dateFormat = "EEEE d MMMM"
        return f.string(from: Date(timeIntervalSince1970: now / 1000)).uppercased()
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
