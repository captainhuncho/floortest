import Foundation

// Contacts and Activity in the app (board #506 / #560, spec v2, owner approved). The website's words, filters, views
// and limits; the shapes are the app routes under /api/v1/contacts and /api/v1/activity.

// MARK: - Shapes

/// GET /api/v1/contacts: the readout, one page of people (100), and whether there are more.
struct ContactsList: Codable, Equatable, Sendable {
    struct Readout: Codable, Equatable, Sendable {
        let tracks: Int
        let people: Int
        let keptOrReplied: Int
    }
    struct Person: Codable, Equatable, Identifiable, Hashable, Sendable {
        let id: Int
        let name: String
        let email: String
        let verified: Bool
        let blocked: Bool
        let tracks: Int
        let lastSentAt: Double?
    }
    let readout: Readout
    let people: [Person]
    let more: Bool
}

/// GET /api/v1/contacts/messages: the latest 200, newest first, each text cut for the list. Plain text only.
struct ContactMessages: Codable, Equatable, Sendable {
    struct Message: Codable, Equatable, Identifiable, Sendable {
        struct Track: Codable, Equatable, Sendable {
            let id: Int
            let title: String
        }
        let id: String
        let contactId: Int
        let name: String
        let text: String
        let at: Double
        let mine: Bool
        let track: Track?
    }
    let messages: [Message]
}

/// GET /api/v1/contacts/<id>: one contact's page.
struct ContactPage: Codable, Equatable, Sendable {
    struct Contact: Codable, Equatable, Sendable {
        let id: Int
        let name: String
        let email: String
        let verified: Bool
        let blocked: Bool
        let blockedAt: Double?
        let since: Double?
        let firstSent: Double?
        let lastSent: Double?
    }
    struct Readout: Codable, Equatable, Sendable {
        let sent: Int
        let kept: Int
        let downloaded: Int
    }
    /// One line of the conversation: their message ("them"), a reply by email ("you") or a private note ("note").
    struct Line: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let kind: String
        let text: String
        let at: Double
    }
    struct Track: Codable, Equatable, Identifiable, Sendable {
        let id: Int
        let title: String
        let callout: String?
        let sentAt: Double?
        let listened: Bool
        let decision: String
        let deleted: Bool
    }
    let contact: Contact
    let readout: Readout
    let conversation: [Line]
    let tracks: [Track]
    let moreTracks: Bool
    let canBlock: Bool
}

/// GET /api/v1/activity: one page (50) of the desk's log for one view.
struct ActivityLog: Codable, Equatable, Sendable {
    struct Who: Codable, Equatable, Sendable {
        /// you, teammate, sender or auto.
        let kind: String
        let name: String
    }
    struct Entry: Codable, Equatable, Sendable {
        let what: String
        let title: String?
        let trackId: Int?
        let contactId: Int?
        let who: Who
        let at: Double
        let deleted: Bool
    }
    let entries: [Entry]
    let more: Bool
    /// True on a team desk: the holder's sign-ins and settings aren't in the log.
    let teammate: Bool
}

// MARK: - Choices

enum ContactsPane: String, CaseIterable, Identifiable, Sendable {
    case people, messages
    var id: Self { self }
    var title: String { self == .people ? "People" : "Messages" }
}

/// The People filter menu. The raw value is the route's `show` key.
enum ContactsFilter: String, CaseIterable, Identifiable, Sendable {
    case everyone, verified, messages, blocked
    var id: Self { self }
    var title: String {
        switch self {
        case .everyone: "Everyone"
        case .verified: "Verified"
        case .messages: "With messages"
        case .blocked: "Blocked"
        }
    }
    /// A filter with nobody in it (owner, 11 Dec: "Words ok"). Everyone has its own empty line.
    var emptyLine: String? {
        switch self {
        case .everyone: nil
        case .verified: "Nobody with a verified email yet."
        case .messages: "Nobody has sent you a message yet."
        case .blocked: "You haven't blocked anyone."
        }
    }
}

/// The Messages menu. The raw value is the route's `from` key.
enum MessagesFilter: String, CaseIterable, Identifiable, Sendable {
    case all, them, you
    var id: Self { self }
    var title: String {
        switch self {
        case .all: "All"
        case .them: "From them"
        case .you: "Your replies"
        }
    }
}

/// The Activity view menu. The raw value is the route's `view` key; Your actions comes first (owner, 10 Dec).
enum ActivityChoice: String, CaseIterable, Identifiable, Sendable {
    case mine, all, decisions, sent, arrivals
    var id: Self { self }
    var title: String {
        switch self {
        case .mine: "Your actions"
        case .all: "Everything"
        case .decisions: "Decisions"
        case .sent: "Sent to senders"
        case .arrivals: "Arrivals"
        }
    }
    /// The empty view's line and its one action (spec v2 §4).
    var emptyLine: String {
        switch self {
        case .mine: "What's done on your desk shows up here, newest first: keeps, replies, settings."
        case .all: "Everything that happens on your desk shows up here, starting with the first track someone sends to your link."
        case .decisions: "Every Keep and Not for me shows up here as you review."
        case .sent: "What senders see from you shows up here: listens, downloads and replies."
        case .arrivals: "Tracks show up here as they arrive through your link."
        }
    }
    var emptyAction: ActivityEmptyAction { self == .all || self == .arrivals ? .shareLink : .startReviewing }
}

enum ActivityEmptyAction: Sendable {
    case startReviewing, shareLink
    var title: String { self == .startReviewing ? "Start reviewing" : "Share your link" }
}

// MARK: - Words

enum ContactsWords {
    static let title = "Contacts"
    static let search = "Search names or emails"
    static let showMore = "Show more"
    static let loadFailed = "Can't load contacts."
    static let tryAgain = "Try again"
    static let noContacts = "Everyone who sends you a track shows up here, with what they sent and what you did with it."
    static let noMessages = "Messages from senders, and your replies, show up here."
    static let showEveryone = "Show everyone"
    static let clearSearch = "Clear the search"
    static let verified = "Verified"
    static let blocked = "Blocked"
    static let byEmail = "You, by email"
    static let privateNote = "Private note"
    static let openContact = "Open contact"
    static let reply = "Reply"
    static let addNote = "Add a note"
    static let conversation = "Conversation"
    static let tracks = "Tracks"
    static let contactSince = "Contact since"
    static let firstSent = "First sent"
    static let lastSent = "Last sent"
    static let verifiedEmail = "Verified email"
    static let unverifiedEmail = "Unverified email"
    static let copied = "Copied"
    static let block = "Block sender"
    static let unblock = "Unblock sender"
    static let deleted = "deleted"

    /// "6 tracks from 4 people · 1 kept or replied", as the website's readout.
    static func readout(_ r: ContactsList.Readout) -> String {
        "\(r.tracks) \(r.tracks == 1 ? "track" : "tracks") from \(r.people) \(r.people == 1 ? "person" : "people") · \(r.keptOrReplied) kept or replied"
    }

    /// A person's second line: "4 tracks · last sent 3 Oct".
    static func personLine(_ p: ContactsList.Person, now: Date = Date(), calendar: Calendar = .current) -> String {
        let count = "\(p.tracks) \(p.tracks == 1 ? "track" : "tracks")"
        guard let last = p.lastSentAt else { return count }
        return "\(count) · last sent \(ContactDates.short(last, now: now, calendar: calendar))"
    }

    /// What VoiceOver reads for a person: "name, verified, 4 tracks, last sent 3 October".
    static func personSpoken(_ p: ContactsList.Person, now: Date = Date(), calendar: Calendar = .current) -> String {
        var parts = [display(p.name)]
        if p.verified { parts.append("verified") }
        if p.blocked { parts.append("blocked") }
        parts.append("\(p.tracks) \(p.tracks == 1 ? "track" : "tracks")")
        if let last = p.lastSentAt { parts.append("last sent \(ContactDates.spoken(last, now: now, calendar: calendar))") }
        return parts.joined(separator: ", ")
    }

    /// "6 sent · 2 kept · 1 downloaded · since 3 Oct".
    static func contactReadout(_ page: ContactPage, now: Date = Date(), calendar: Calendar = .current) -> String {
        let r = page.readout
        var line = "\(r.sent) sent · \(r.kept) kept · \(r.downloaded) downloaded"
        if let since = page.contact.since { line += " · since \(ContactDates.short(since, now: now, calendar: calendar))" }
        return line
    }

    static func emailName(_ name: String) -> String { "Email \(display(name))" }
    static func noConversation(_ name: String) -> String {
        "No messages yet. Email \(display(name)) below, or keep a private note only you can see."
    }
    static func noMatch(_ search: String) -> String {
        "No contacts match \u{201C}\(search)\u{201D}. Try part of a name or an email address."
    }
    static func blockLine(_ email: String) -> String { "Blocking refuses future uploads from \(email). Existing tracks stay." }
    static func blockedLine(_ day: String, _ email: String) -> String { "Blocked on \(day). Uploads from \(email) are refused." }
    static func blockAsk(_ name: String) -> String {
        "Block \(display(name))? They can't send to your link any more, and they won't be told. You can unblock them here."
    }
    static func unblockAsk(_ name: String) -> String { "Unblock \(display(name))? They can send to your link again." }
    static func offline(_ time: String) -> String { "Offline. Showing what was loaded at \(time)." }

    /// A track's line on a contact's page: "{callout} · 3 days ago · listened".
    static func trackLine(_ t: ContactPage.Track, now: Date = Date()) -> String {
        var parts: [String] = []
        if let c = t.callout, !c.isEmpty { parts.append(c) }
        if let at = t.sentAt { parts.append(ContactDates.ago(at, now: now)) }
        if t.listened { parts.append("listened") }
        return parts.joined(separator: " · ")
    }

    /// Kept, Not for me or Needs review.
    static func decision(_ d: String) -> String {
        switch d {
        case "kept": "Kept"
        case "passed": "Not for me"
        default: "Needs review"
        }
    }

    /// Only https: and mailto: links in a message may be tapped (Safety); everything else stays plain text.
    static func tappable(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "https" || scheme == "mailto"
    }
}

extension ContactsWords {
    /// A mailto: address for exactly one plain email: nil when it could carry anything else (cc, bcc, a body).
    static func mailto(_ email: String) -> URL? {
        let bad = CharacterSet(charactersIn: "?&,;:/<>\"'%#").union(.whitespacesAndNewlines).union(.controlCharacters)
        guard email.split(separator: "@", omittingEmptySubsequences: false).count == 2,
              email.unicodeScalars.allSatisfy({ !bad.contains($0) }) else { return nil }
        var c = URLComponents()
        c.scheme = "mailto"
        c.path = email
        return c.url
    }

    /// Text from senders as shown: direction marks, zero-width marks and line separators removed, so a name or message
    /// can't reorder what is around it.
    static func display(_ text: String) -> String {
        let hidden: [ClosedRange<UInt32>] = [0x061C...0x061C, 0x200B...0x200F, 0x2028...0x202E, 0x2060...0x2064, 0x2066...0x2069, 0xFEFF...0xFEFF]
        return String(String.UnicodeScalarView(text.unicodeScalars.filter { s in !hidden.contains { $0.contains(s.value) } }))
    }

    /// A message as plain text: never Markdown; only https: and mailto: addresses become links.
    static func linked(_ raw: String) -> AttributedString {
        let text = display(raw)
        var out = AttributedString(text)
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return out }
        let ns = text as NSString
        for match in detector.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            guard let url = match.url, tappable(url),
                  let range = Range(match.range, in: text),
                  let lower = AttributedString.Index(range.lowerBound, within: out),
                  let upper = AttributedString.Index(range.upperBound, within: out) else { continue }
            out[lower..<upper].link = url
        }
        return out
    }
}

enum ActivityWords {
    static let title = "Activity"
    static let subtitle = "Everything done on your desk, newest first."
    static let teammateSubtitle = "Everything done on this desk, newest first. The account holder's sign-ins and settings aren't shown."
    static let loadFailed = "Can't load activity."

    /// "Kept · Glass Hour", or the action alone when there's no title.
    static func firstLine(_ e: ActivityLog.Entry) -> String {
        guard let t = e.title, !t.isEmpty else { return e.what }
        return "\(e.what) · \(t)"
    }

    /// "{Who} · 18:42".
    static func secondLine(_ e: ActivityLog.Entry, calendar: Calendar = .current) -> String {
        "\(e.who.name) · \(ContactDates.clock(e.at, calendar: calendar))"
    }

    /// Day headings, newest first: Today, Yesterday, then "Mon 13 Oct" ("Mon 13 Oct 2025" in another year).
    static func days(_ entries: [ActivityLog.Entry], now: Date = Date(), calendar: Calendar = .current) -> [(day: String, entries: [ActivityLog.Entry])] {
        var out: [(day: String, entries: [ActivityLog.Entry])] = []
        for e in entries {
            let day = ContactDates.heading(e.at, now: now, calendar: calendar)
            if out.last?.day == day { out[out.count - 1].entries.append(e) } else { out.append((day, [e])) }
        }
        return out
    }
}

/// Dates in the phone's own time zone. Server times are milliseconds since 1970.
enum ContactDates {
    static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }

    private static func formatter(_ format: String, _ calendar: Calendar) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = format
        return f
    }

    /// "3 Oct", or "3 Oct 2025" in another year.
    static func short(_ ms: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let d = date(ms)
        let sameYear = calendar.component(.year, from: d) == calendar.component(.year, from: now)
        return formatter(sameYear ? "d MMM" : "d MMM yyyy", calendar).string(from: d)
    }

    /// "3 October" (VoiceOver), with the year when it isn't this year.
    static func spoken(_ ms: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let d = date(ms)
        let sameYear = calendar.component(.year, from: d) == calendar.component(.year, from: now)
        return formatter(sameYear ? "d MMMM" : "d MMMM yyyy", calendar).string(from: d)
    }

    static func clock(_ ms: Double, calendar: Calendar = .current) -> String { formatter("HH:mm", calendar).string(from: date(ms)) }

    static func heading(_ ms: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let d = date(ms)
        if calendar.isDate(d, inSameDayAs: now) { return "Today" }
        if let y = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(d, inSameDayAs: y) { return "Yesterday" }
        let sameYear = calendar.component(.year, from: d) == calendar.component(.year, from: now)
        return formatter(sameYear ? "EEE d MMM" : "EEE d MMM yyyy", calendar).string(from: d)
    }

    /// "just now", "5 minutes ago", "3 hours ago", "3 days ago", then the day.
    static func ago(_ ms: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let seconds = max(0, now.timeIntervalSince(date(ms)))
        func n(_ v: Int, _ unit: String) -> String { "\(v) \(unit)\(v == 1 ? "" : "s") ago" }
        if seconds < 60 { return "just now" }
        if seconds < 3600 { return n(Int(seconds / 60), "minute") }
        if seconds < 86_400 { return n(Int(seconds / 3600), "hour") }
        if seconds < 30 * 86_400 { return n(Int(seconds / 86_400), "day") }
        return short(ms, now: now, calendar: calendar)
    }
}

// MARK: - The per-desk copy on this phone

/// The last loaded lists, kept on this phone so Contacts and Activity show something offline (spec v2 §5). One folder
/// per desk, readable only while the phone is unlocked, never in a backup, and at most a week old (Safety). Everything
/// goes on any desk change, on sign-out and on sign-in: `DeskChoice.set` and the sign-in paths call `wipe`.
///
/// A load takes a `Ticket` before it asks the server and saves with it. Every wipe ends all tickets, so a load that
/// finishes after a switch, a sign-out or a new sign-in is never written back.
final class DeskCache: @unchecked Sendable {
    static let shared = DeskCache()
    static let maxAge: TimeInterval = 7 * 86_400

    struct Saved<Value> {
        let value: Value
        let at: Date
    }

    /// The desk and the wipe count when a load started.
    struct Ticket: Equatable, Sendable {
        let desk: Int?
        fileprivate let epoch: Int
    }

    private struct Box<Value: Codable>: Codable {
        let at: Date
        let value: Value
    }

    /// Guards `epoch` and the files. Nothing else is locked while it is held (no other lock is ever taken inside it).
    private let lock = NSLock()
    private var epoch = 0
    let root: URL

    init(root: URL? = nil) {
        self.root = root ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appending(path: "DeskCache", directoryHint: .isDirectory)
    }

    static func folder(_ desk: Int?) -> String { desk.map { "desk-\($0)" } ?? "own" }

    /// Taken when a load starts: the desk open now (read before this cache's lock) and the wipe count.
    func ticket(desk: Int? = DeskChoice.shared.current) -> Ticket {
        lock.lock(); defer { lock.unlock() }
        return Ticket(desk: desk, epoch: epoch)
    }

    /// Keeps `value` under `key` for the ticket's desk, unless anything was wiped since the ticket was taken. A
    /// failure to write is ignored: the copy is only a convenience.
    func save<Value: Codable>(_ value: Value, key: String, ticket: Ticket, now: Date = Date()) {
        guard let data = try? JSONEncoder().encode(Box(at: now, value: value)) else { return }
        lock.lock(); defer { lock.unlock() }
        guard ticket.epoch == epoch else { return }
        let dir = root.appending(path: Self.folder(ticket.desk), directoryHint: .isDirectory)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var rootDir = root
            try? rootDir.setResourceValues(values)
            var deskDir = dir
            try? deskDir.setResourceValues(values)
            #if os(iOS)
            try data.write(to: dir.appending(path: Self.file(key)), options: [.atomic, .completeFileProtection])
            #else
            try data.write(to: dir.appending(path: Self.file(key)), options: [.atomic])
            #endif
        } catch {
            return
        }
    }

    /// The copy for the ticket's desk, if there is one from this sign-in and it is under a week old.
    func load<Value: Codable>(_ type: Value.Type, key: String, ticket: Ticket, now: Date = Date()) -> Saved<Value>? {
        lock.lock(); defer { lock.unlock() }
        guard ticket.epoch == epoch else { return nil }
        let url = root.appending(path: Self.folder(ticket.desk), directoryHint: .isDirectory).appending(path: Self.file(key))
        guard let data = try? Data(contentsOf: url), let box = try? JSONDecoder().decode(Box<Value>.self, from: data) else { return nil }
        guard now.timeIntervalSince(box.at) < Self.maxAge else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return Saved(value: box.value, at: box.at)
    }

    /// Whether `load` would give a copy.
    func has<Value: Codable>(_ type: Value.Type, key: String, ticket: Ticket, now: Date = Date()) -> Bool {
        load(type, key: key, ticket: ticket, now: now) != nil
    }

    /// One copy goes (the server refused it: gone, or no longer this person's to see).
    func remove(key: String, desk: Int?) {
        lock.lock(); defer { lock.unlock() }
        try? FileManager.default.removeItem(at: root.appending(path: Self.folder(desk), directoryHint: .isDirectory).appending(path: Self.file(key)))
    }

    /// Every desk's copy goes, and every load in flight is refused when it saves.
    func wipe() {
        lock.lock(); defer { lock.unlock() }
        epoch += 1
        try? FileManager.default.removeItem(at: root)
    }

    func files() -> [URL] {
        lock.lock(); defer { lock.unlock() }
        guard let e = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        return e.compactMap { $0 as? URL }.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
    }

    private static func file(_ key: String) -> String {
        String(key.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" }) + ".json"
    }
}

/// What a failed load does (Safety): only a network failure shows the kept copy; a cancelled load does nothing; the
/// server refusing the page (gone, not this person's, another desk) drops the copy and the page.
enum LoadFailure: Equatable, Sendable {
    case offline, cancelled, refused, failed

    static func of(_ error: Error) -> LoadFailure {
        if error is CancellationError { return .cancelled }
        if let url = error as? URLError {
            switch url.code {
            case .cancelled: return .cancelled
            case .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost,
                 .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff, .callIsActive:
                return .offline
            default: return .failed
            }
        }
        if let f = error as? FloorTestError {
            switch f {
            case .message, .deskGone, .signedOut, .termsNeeded: return .refused
            default: return .failed
            }
        }
        return .failed
    }
}

/// The keys the lists are kept under: only first pages with no search.
/// Which of Contacts and Activity can be opened from a Floor that couldn't load: only without a connection, signed in,
/// and with a copy of what that screen opens on. The copy is the proof that the server let this person see it here.
struct SavedScreens: Equatable, Sendable {
    var contacts = false
    var activity = false

    static func available(offline: Bool, signedIn: Bool, ticket: DeskCache.Ticket, cache: DeskCache = .shared, now: Date = Date()) -> SavedScreens {
        guard offline, signedIn else { return SavedScreens() }
        return SavedScreens(contacts: cache.has(ContactsList.self, key: DeskCacheKey.people(.everyone), ticket: ticket, now: now),
                            activity: cache.has(ActivityLog.self, key: DeskCacheKey.activity(.mine), ticket: ticket, now: now))
    }
}

enum DeskCacheKey {
    static func people(_ filter: ContactsFilter) -> String { "people-\(filter.rawValue)" }
    static func messages(_ filter: MessagesFilter) -> String { "messages-\(filter.rawValue)" }
    static func contact(_ id: Int) -> String { "contact-\(id)" }
    static func activity(_ view: ActivityChoice) -> String { "activity-\(view.rawValue)" }
}

/// The body of a contacts search (POST /api/v1/contacts): the words searched never go in the address.
struct ContactsSearch: Encodable, Equatable, Sendable {
    let show: String
    let q: String
    let offset: Int
}
