import Foundation

/// The Notifications list in time groups (owner, 8 Dec: "notifications never clear, they get classified with days,
/// weeks, months, years"). Live alerts sit on top on their own; everything else falls under Today, This week, This
/// month, then each earlier month of this year by name, then each earlier year. Items keep the server's newest-first
/// order inside each group.
enum NoticeSections {
    struct Section: Equatable, Identifiable {
        let title: String
        let items: [AppNotice]
        var id: String { title }
    }

    static let liveTitle = "Needs attention"

    static func group(_ items: [AppNotice], now: Date, calendar: Calendar) -> [Section] {
        var order: [String] = []
        var buckets: [String: [AppNotice]] = [:]
        for item in items {
            let title = item.isAlert ? liveTitle : title(for: Date(timeIntervalSince1970: item.at / 1000), now: now, calendar: calendar)
            if buckets[title] == nil { order.append(title) }
            buckets[title, default: []].append(item)
        }
        if let live = order.firstIndex(of: liveTitle), live > 0 { order.insert(order.remove(at: live), at: 0) }
        return order.map { Section(title: $0, items: buckets[$0] ?? []) }
    }

    static func title(for date: Date, now: Date, calendar: Calendar) -> String {
        if calendar.isDate(date, inSameDayAs: now) || date > now { return "Today" }
        if calendar.isDate(date, equalTo: now, toGranularity: .weekOfYear) { return "This week" }
        if calendar.isDate(date, equalTo: now, toGranularity: .month) { return "This month" }
        if calendar.isDate(date, equalTo: now, toGranularity: .year) {
            let month = calendar.component(.month, from: date)
            return calendar.standaloneMonthSymbols[month - 1]
        }
        return String(calendar.component(.year, from: date))
    }
}

/// The person's notification choices (GET/POST /api/v1/settings/notifications): email timing, quiet hours, the three
/// email types, and a choice per kind of notification with what each kind may be set to.
struct NotifySettings: Decodable, Equatable, Sendable {
    var mode: String
    var digestHour: Int
    var quietStart: Int?
    var quietEnd: Int?
    var tz: String
    var alerts: Bool
    var product: Bool
    var marketing: Bool
    var kinds: [String: String]
    var kindChoices: [String: [String]]
    var email: String? = nil

    var quietOn: Bool { quietStart != nil && quietEnd != nil }
}

/// One change to save. Only the fields set are sent; the server keeps the rest.
struct NotifyChange: Encodable, Equatable, Sendable {
    var mode: String?
    var digestHour: Int?
    var quiet: Bool?
    var quietStart: Int?
    var quietEnd: Int?
    var tz: String?
    var alerts: Bool?
    var product: Bool?
    var marketing: Bool?
    var kinds: [String: String]?

    /// The same change made to a local copy, so the screen moves at once and can step back if the save fails.
    func applied(to settings: NotifySettings) -> NotifySettings {
        var s = settings
        if let mode { s.mode = mode }
        if let digestHour { s.digestHour = digestHour }
        if quiet == false { s.quietStart = nil; s.quietEnd = nil }
        if let quietStart { s.quietStart = quietStart }
        if let quietEnd { s.quietEnd = quietEnd }
        if let tz { s.tz = tz }
        if let alerts { s.alerts = alerts }
        if let product { s.product = product }
        if let marketing { s.marketing = marketing }
        if let kinds { s.kinds.merge(kinds) { _, new in new } }
        return s
    }
}

/// What the Notify me page calls each kind, in the order and groups it shows them (DESIGN spec, hub #458; every word
/// still needs the owner's approval at his try). A kind the app has no name for is not shown; a kind missing from the
/// server's kindChoices is not shown either, so a choice the server doesn't allow can never be picked.
enum NotifyCatalog {
    struct Kind: Equatable {
        let key: String
        let title: String
        let detail: String
    }

    struct Group: Equatable, Identifiable {
        let title: String
        let kinds: [Kind]
        var id: String { title }
    }

    static let known: [Group] = [
        Group(title: "Tracks", kinds: [
            Kind(key: "submissions", title: "New tracks", detail: "When someone sends you a track"),
            Kind(key: "plays", title: "Plays", detail: "When your tracks are played through a link"),
            Kind(key: "downloads", title: "Downloads", detail: "When your tracks are downloaded"),
            Kind(key: "deletions", title: "Tracks removed", detail: "When a track you received is removed by the keep-time clean-up"),
        ]),
        Group(title: "Collections and sharing", kinds: [
            Kind(key: "opens", title: "Collection opened", detail: "When someone you shared with confirms their email and opens it"),
            Kind(key: "requests", title: "Requests to listen", detail: "When someone asks to hear a collection through its link and waits for your approval"),
            Kind(key: "shared", title: "Shared with you", detail: "When someone shares a collection with you"),
            Kind(key: "collection_alerts", title: "Link moved", detail: "When a link points elsewhere because its collection is closing or closed"),
        ]),
        Group(title: "FloorTest", kinds: [
            Kind(key: "announcements", title: "News from FloorTest", detail: "Product news in the app"),
            Kind(key: "security", title: "Security", detail: "Sign-ins and account changes"),
        ]),
    ]

    static let tracksFooter = "Email also shows it in the app. New tracks by email follow your email timing. Plays and downloads by email come as counts in the daily email, even if new-track emails are off. Off removes that kind from the bell."

    /// The groups for the kinds the server offers, in the fixed order above.
    static func groups(for choices: [String: [String]]) -> [Group] {
        known.compactMap { group -> Group? in
            let kinds = group.kinds.filter { choices[$0.key] != nil }
            return kinds.isEmpty ? nil : Group(title: group.title, kinds: kinds)
        }
    }

    /// How a choice reads. "Email" means in the app and by email too; the Tracks footer says so once.
    static func label(_ channel: String) -> String {
        switch channel {
        case "in_app": return "In app"
        case "email": return "Email"
        case "off": return "Off"
        default: return channel
        }
    }

    struct Mode: Equatable {
        let value: String
        let title: String
        let detail: String
    }

    /// New track emails, in the website's own words.
    static let modes: [Mode] = [
        Mode(value: "instant", title: "Every new track", detail: "An email as tracks arrive, one per send (held during quiet hours)"),
        Mode(value: "digest", title: "Daily digest", detail: "One email a day listing new tracks"),
        Mode(value: "off", title: "No track emails", detail: "No emails about new tracks. Check the bell instead"),
    ]

    /// The digest hour matters while the digest is on, and also while plays or downloads go by email (they come in
    /// that daily email).
    static func showsSendAt(_ s: NotifySettings) -> Bool {
        s.mode == "digest" || s.kinds["plays"] == "email" || s.kinds["downloads"] == "email"
    }

    static func hourLabel(_ hour: Int) -> String { String(format: "%02d:00", hour) }
}
