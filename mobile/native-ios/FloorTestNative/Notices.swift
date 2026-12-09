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

/// What the Notify me page calls each kind, in the order and groups it shows them. A kind the server adds later still
/// shows, under Other, so no choice is ever out of reach.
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
            Kind(key: "submissions", title: "New tracks", detail: "Someone sends you a track"),
            Kind(key: "deletions", title: "Tracks removed", detail: "The keep-time clean-up removed tracks"),
        ]),
        Group(title: "Share links", kinds: [
            Kind(key: "plays", title: "Plays", detail: "Every play through your share links"),
            Kind(key: "downloads", title: "Downloads", detail: "Someone downloads a track"),
            Kind(key: "opens", title: "Opens", detail: "Someone opens a collection you shared"),
        ]),
        Group(title: "Collections", kinds: [
            Kind(key: "requests", title: "Requests to listen", detail: "Someone asks for access"),
            Kind(key: "shared", title: "Shared with you", detail: "A collection is shared with you"),
            Kind(key: "collection_alerts", title: "Collection alerts", detail: "Changes to your collections and link"),
        ]),
        Group(title: "FloorTest", kinds: [
            Kind(key: "announcements", title: "News from FloorTest", detail: "New features and notices"),
        ]),
        Group(title: "Account", kinds: [
            Kind(key: "security", title: "Sign-in and security", detail: "Always sent by email"),
        ]),
    ]

    /// The groups for the kinds the server offers: known kinds in their place, unknown ones under Other.
    static func groups(for choices: [String: [String]]) -> [Group] {
        var out = known.compactMap { group -> Group? in
            let kinds = group.kinds.filter { choices[$0.key] != nil }
            return kinds.isEmpty ? nil : Group(title: group.title, kinds: kinds)
        }
        let knownKeys = Set(known.flatMap(\.kinds).map(\.key))
        let other = choices.keys.filter { !knownKeys.contains($0) }.sorted().map {
            Kind(key: $0, title: $0.replacingOccurrences(of: "_", with: " ").capitalized, detail: "")
        }
        if !other.isEmpty { out.append(Group(title: "Other", kinds: other)) }
        return out
    }

    /// How a choice reads. Plays and downloads go by email only in the daily summary.
    static func label(_ channel: String, kind: String) -> String {
        switch channel {
        case "in_app": return "In the app"
        case "email": return kind == "plays" || kind == "downloads" ? "App and daily email" : "App and email"
        case "off": return "Off"
        default: return channel
        }
    }

    static func modeLabel(_ mode: String) -> String {
        switch mode {
        case "instant": return "As it happens"
        case "digest": return "Daily summary"
        default: return "Off"
        }
    }

    static func hourLabel(_ hour: Int) -> String { String(format: "%02d:00", hour) }
}
