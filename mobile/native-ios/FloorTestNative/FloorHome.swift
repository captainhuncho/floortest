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

    /// The warn line under the waiting count, only when a track is past the 7-day mark.
    static func staleLine(_ stats: FloorStats) -> String? {
        stats.stale > 0 ? "\(stats.stale) over 7 days" : nil
    }

    /// The Waiting tile as VoiceOver reads it.
    static func waitingLabel(_ stats: FloorStats) -> String {
        guard stats.waiting > 0 else { return "Nothing waiting" }
        return [ "\(stats.waiting) waiting", staleLine(stats) ].compactMap { $0 }.joined(separator: ", ")
    }

    /// The crate tile, shown only when something is kept and ready for a set.
    static func crateLine(_ count: Int) -> String? {
        count > 0 ? "\(count) in your crate" : nil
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
