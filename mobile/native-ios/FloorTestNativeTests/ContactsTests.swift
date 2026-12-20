import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Contacts and Activity (board #506 / #560): the routes' shapes, the website's words, and the per-desk copy on the phone.
final class ContactsTests: XCTestCase {
    private var client: APIClient!
    private var root: URL!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        root = FileManager.default.temporaryDirectory.appending(path: "DeskCacheTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        DeskChoice.shared.set(nil)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        DeskChoice.shared.set(nil)
        try? FileManager.default.removeItem(at: root)
        client = nil
        super.tearDown()
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
    }

    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func ms(_ iso: String) -> Double { ISO8601DateFormatter().date(from: iso)!.timeIntervalSince1970 * 1000 }

    // MARK: Routes

    private static func json(_ request: URLRequest) -> [String: Any] {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
        }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// A search goes in a POST body, never in the address (Backend: a GET with q is refused).
    func testContactsSearchPostsTheWordsInTheBodyWithTheDeskHeader() async throws {
        DeskChoice.shared.set(7)
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.url?.path, "/api/v1/contacts")
            XCTAssertNil(request.url?.query, "nothing searched is in the address")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            let body = Self.json(request)
            XCTAssertEqual(body["show"] as? String, "verified")
            XCTAssertEqual(body["q"] as? String, "a+b c")
            XCTAssertEqual(body["offset"] as? Int, 100)
            XCTAssertEqual(request.value(forHTTPHeaderField: DeskChoice.header), "7")
            return Self.reply(request, 200, #"{"readout":{"tracks":6,"people":4,"keptOrReplied":1},"people":[{"id":3,"name":"Ama","email":"ama@example.test","verified":true,"blocked":false,"tracks":4,"lastSentAt":1759449600000}],"more":false}"#)
        }
        let list = try await client.contacts(filter: .verified, search: "  a+b c ", offset: 100, token: "access")
        XCTAssertEqual(list.people.first?.name, "Ama")
        XCTAssertEqual(ContactsWords.readout(list.readout), "6 tracks from 4 people · 1 kept or replied")
    }

    func testFirstPageWithNoSearchSendsOnlyTheFilter() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.url?.query, "show=everyone")
            XCTAssertNil(request.value(forHTTPHeaderField: DeskChoice.header))
            return Self.reply(request, 200, #"{"readout":{"tracks":0,"people":0,"keptOrReplied":0},"people":[],"more":false}"#)
        }
        let list = try await client.contacts(filter: .everyone, search: "", offset: 0, token: "access")
        XCTAssertTrue(list.people.isEmpty)
    }

    func testAContactPageDecodes() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/contacts/3")
            XCTAssertNil(request.url?.query)
            return Self.reply(request, 200, #"{"contact":{"id":3,"name":"Ama","email":"ama@example.test","verified":false,"blocked":true,"blockedAt":1,"since":1759449600000,"firstSent":null,"lastSent":1759449600000},"readout":{"sent":6,"kept":2,"downloaded":1},"conversation":[{"id":"m1","kind":"them","text":"Hi","at":1}],"tracks":[{"id":9,"title":"Glass Hour","callout":"Late set","sentAt":1,"listened":true,"decision":"passed","deleted":false}],"moreTracks":true,"canBlock":false}"#)
        }
        let page = try await client.contact(3, token: "access")
        XCTAssertTrue(page.contact.blocked)
        XCTAssertFalse(page.canBlock)
        XCTAssertEqual(ContactsWords.decision(page.tracks[0].decision), "Not for me")
        XCTAssertEqual(ContactsWords.contactReadout(page, now: Date(timeIntervalSince1970: 1_760_000_000), calendar: utc),
                       "6 sent · 2 kept · 1 downloaded · since 3 Oct")
    }

    func testBlockAndUnblockUseTheirMethods() async throws {
        var methods: [String] = []
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/contacts/3/block")
            methods.append(request.httpMethod ?? "")
            return Self.reply(request, 200, request.httpMethod == "POST" ? #"{"blocked":true}"# : #"{"blocked":false}"#)
        }
        let blocked = try await client.setBlocked(3, true, token: "access")
        let unblocked = try await client.setBlocked(3, false, token: "access")
        XCTAssertEqual(methods, ["POST", "DELETE"])
        XCTAssertTrue(blocked)
        XCTAssertFalse(unblocked)
    }

    func testActivitySendsTheViewAndOffset() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/activity")
            XCTAssertEqual(request.url?.query, "view=decisions&offset=50")
            return Self.reply(request, 200, #"{"entries":[{"what":"Kept","title":"Glass Hour","trackId":9,"contactId":null,"who":{"kind":"you","name":"You"},"at":1,"deleted":false}],"more":true,"teammate":true}"#)
        }
        let log = try await client.activity(.decisions, offset: 50, token: "access")
        XCTAssertTrue(log.teammate)
        XCTAssertEqual(ActivityWords.firstLine(log.entries[0]), "Kept · Glass Hour")
    }

    // MARK: Words

    func testWordsMatchTheWebsite() {
        XCTAssertEqual(ContactsWords.readout(.init(tracks: 1, people: 1, keptOrReplied: 0)), "1 track from 1 person · 0 kept or replied")
        let p = ContactsList.Person(id: 1, name: "Ama", email: "a@example.test", verified: true, blocked: false, tracks: 4, lastSentAt: ms("2026-10-03T12:00:00Z"))
        let now = ISO8601DateFormatter().date(from: "2026-12-16T12:00:00Z")!
        XCTAssertEqual(ContactsWords.personLine(p, now: now, calendar: utc), "4 tracks · last sent 3 Oct")
        XCTAssertEqual(ContactsWords.personSpoken(p, now: now, calendar: utc), "Ama, verified, 4 tracks, last sent 3 October")
        XCTAssertEqual(ContactsWords.noMatch("zed"), "No contacts match \u{201C}zed\u{201D}. Try part of a name or an email address.")
        XCTAssertEqual(ContactsFilter.blocked.emptyLine, "You haven't blocked anyone.")
        XCTAssertNil(ContactsFilter.everyone.emptyLine)
        XCTAssertEqual(ActivityChoice.allCases.first, .mine)
        XCTAssertEqual(ActivityChoice.arrivals.emptyAction.title, "Share your link")
        XCTAssertEqual(ActivityChoice.decisions.emptyAction.title, "Start reviewing")
    }

    func testOnlyHttpsAndMailtoLinksCanBeTapped() {
        XCTAssertTrue(ContactsWords.tappable(URL(string: "https://example.test/a")!))
        XCTAssertTrue(ContactsWords.tappable(URL(string: "mailto:a@example.test")!))
        XCTAssertFalse(ContactsWords.tappable(URL(string: "http://example.test")!))
        XCTAssertFalse(ContactsWords.tappable(URL(string: "javascript:alert(1)")!))
        XCTAssertFalse(ContactsWords.tappable(URL(string: "tel:123")!))
    }

    func testActivityDayHeadings() {
        let now = ISO8601DateFormatter().date(from: "2026-10-14T12:00:00Z")!
        func entry(_ iso: String) -> ActivityLog.Entry {
            .init(what: "Kept", title: nil, trackId: nil, contactId: nil, who: .init(kind: "auto", name: "Automatic"), at: ms(iso), deleted: false)
        }
        let days = ActivityWords.days([entry("2026-10-14T09:00:00Z"), entry("2026-10-14T08:00:00Z"), entry("2026-10-13T08:00:00Z"),
                                       entry("2026-10-12T08:00:00Z"), entry("2025-10-12T08:00:00Z")], now: now, calendar: utc)
        XCTAssertEqual(days.map(\.day), ["Today", "Yesterday", "Mon 12 Oct", "Sun 12 Oct 2025"])
        XCTAssertEqual(days[0].entries.count, 2)
        XCTAssertEqual(ActivityWords.secondLine(days[0].entries[0], calendar: utc), "Automatic · 09:00")
    }

    // MARK: Safety's rules

    func testMailtoTakesOnePlainAddressOnly() {
        XCTAssertEqual(ContactsWords.mailto("ama@example.test")?.absoluteString, "mailto:ama@example.test")
        XCTAssertNil(ContactsWords.mailto("ama@example.test?cc=x@evil.test"))
        XCTAssertNil(ContactsWords.mailto("ama@example.test&body=hi"))
        XCTAssertNil(ContactsWords.mailto("a@b.test,c@d.test"))
        XCTAssertNil(ContactsWords.mailto("ama @example.test"))
        XCTAssertNil(ContactsWords.mailto("ama@example.test\nbcc:x"))
        XCTAssertNil(ContactsWords.mailto("no-at-sign"))
    }

    func testDirectionAndZeroWidthMarksAreRemoved() {
        XCTAssertEqual(ContactsWords.display("Ama\u{202E}txt.exe"), "Amatxt.exe")
        XCTAssertEqual(ContactsWords.display("a\u{2066}b\u{2069}c\u{200B}d\u{FEFF}"), "abcd")
        XCTAssertEqual(ContactsWords.display("Kofi Mensah"), "Kofi Mensah")
        XCTAssertEqual(ContactsWords.display("a\u{061C}b\u{2060}c\u{2064}d\u{2028}e\u{2029}f"), "abcdef")
        let name = "Ama\u{202E}"
        XCTAssertEqual(ContactsWords.emailName(name), "Email Ama")
        XCTAssertTrue(ContactsWords.blockAsk(name).hasPrefix("Block Ama? "))
        XCTAssertTrue(ContactsWords.unblockAsk(name).hasPrefix("Unblock Ama? "))
        XCTAssertTrue(ContactsWords.noConversation(name).contains("Email Ama below"))
    }

    func testMessagesStayPlainAndOnlySafeLinksTap() {
        func links(_ text: String) -> [URL] { ContactsWords.linked(text).runs.compactMap(\.link) }
        XCTAssertEqual(links("see https://example.test/ext").map(\.absoluteString), ["https://example.test/ext"])
        XCTAssertTrue(links("javascript:alert(1)").isEmpty)
        XCTAssertTrue(links("http://example.test/plain").isEmpty)
        let md = ContactsWords.linked("[tap](javascript:alert(1)) **bold**")
        XCTAssertEqual(String(md.characters), "[tap](javascript:alert(1)) **bold**", "Markdown shows as typed")
        XCTAssertTrue(md.runs.allSatisfy { $0.link == nil })
    }

    func testOnlyANetworkFailureShowsTheKeptCopy() {
        XCTAssertEqual(LoadFailure.of(URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(LoadFailure.of(URLError(.timedOut)), .offline)
        XCTAssertEqual(LoadFailure.of(URLError(.cancelled)), .cancelled)
        XCTAssertEqual(LoadFailure.of(CancellationError()), .cancelled)
        XCTAssertEqual(LoadFailure.of(FloorTestError.message("Not found")), .refused)
        XCTAssertEqual(LoadFailure.of(FloorTestError.deskGone), .refused)
        XCTAssertEqual(LoadFailure.of(FloorTestError.termsNeeded), .refused)
        XCTAssertEqual(LoadFailure.of(FloorTestError.unsupportedResponse), .failed)
        XCTAssertEqual(LoadFailure.of(URLError(.badServerResponse)), .failed)
    }

    // MARK: The copy on this phone

    func testTheCopyIsKeptPerDeskAndReadBack() {
        let cache = DeskCache(root: root)
        cache.save(["a"], key: "people-everyone", ticket: cache.ticket(desk: 7))
        XCTAssertEqual(cache.load([String].self, key: "people-everyone", ticket: cache.ticket(desk: 7))?.value, ["a"])
        XCTAssertNil(cache.load([String].self, key: "people-everyone", ticket: cache.ticket(desk: nil)))
    }

    func testALoadThatFinishesAfterAWipeIsNotKept() {
        let cache = DeskCache(root: root)
        let ticket = cache.ticket(desk: nil)
        cache.wipe() // sign out, sign in or a switch while the load was out
        cache.save(["old"], key: "people-everyone", ticket: ticket)
        XCTAssertTrue(cache.files().isEmpty)
    }

    /// Blocking someone, then switching desk or signing out before the answer comes.
    func testAnAnswerAfterADeskChangeOrSignOutIsNotKept() {
        let defaults = UserDefaults(suiteName: "ContactsTests-\(UUID().uuidString)")!
        let cache = DeskCache(root: root)
        let choice = DeskChoice(defaults: defaults, cache: cache)
        for (from, to) in [(nil, 7), (7, 8), (7, nil), (nil, nil)] as [(Int?, Int?)] {
            choice.set(from)
            let ticket = cache.ticket(desk: choice.current)
            choice.set(to) // a switch, or a sign-out
            cache.save(["late"], key: DeskCacheKey.contact(3), ticket: ticket)
            XCTAssertTrue(cache.files().isEmpty, "\(String(describing: from)) to \(String(describing: to))")
        }
    }

    /// The app started before the open desk could be read, so a load began as if on the person's own desk.
    func testALoadStartedBeforeTheOpenDeskWasReadIsNotKept() {
        let defaults = UserDefaults(suiteName: "ContactsTests-\(UUID().uuidString)")!
        let cache = DeskCache(root: root)
        let choice = DeskChoice(defaults: defaults, cache: cache)
        let early = cache.ticket(desk: choice.current)
        XCTAssertNil(early.desk)
        defaults.set(7, forKey: DeskChoice.key)
        XCTAssertEqual(choice.current, 7)
        cache.save(["early"], key: "people-everyone", ticket: early)
        XCTAssertTrue(cache.files().isEmpty)
        // Found once, it isn't wiped again at every look.
        cache.save(["kept"], key: "people-everyone", ticket: cache.ticket(desk: choice.current))
        XCTAssertEqual(choice.current, 7)
        XCTAssertEqual(cache.files().count, 1)
    }

    // MARK: What a Floor without a connection can open

    private let list = ContactsList(readout: .init(tracks: 1, people: 1, keptOrReplied: 0), people: [], more: false)
    private let log = ActivityLog(entries: [], more: false, teammate: false)

    func testWithoutAConnectionOnlyScreensWithACopyCanBeOpened() {
        let cache = DeskCache(root: root)
        let ticket = cache.ticket(desk: 7)
        func open() -> SavedScreens { .available(offline: true, signedIn: true, ticket: ticket, cache: cache) }
        XCTAssertEqual(open(), SavedScreens(), "no copy")
        cache.save(list, key: DeskCacheKey.people(.verified), ticket: ticket)
        XCTAssertEqual(open(), SavedScreens(), "a copy of another list")
        cache.save(list, key: DeskCacheKey.people(.everyone), ticket: ticket)
        XCTAssertEqual(open(), SavedScreens(contacts: true, activity: false))
        cache.save(log, key: DeskCacheKey.activity(.mine), ticket: ticket)
        XCTAssertEqual(open(), SavedScreens(contacts: true, activity: true))
    }

    func testAnotherDesksCopyOrAnOldOneOpensNothing() {
        let cache = DeskCache(root: root)
        let saved = Date(timeIntervalSince1970: 1_000_000)
        cache.save(list, key: DeskCacheKey.people(.everyone), ticket: cache.ticket(desk: 7), now: saved)
        cache.save(log, key: DeskCacheKey.activity(.mine), ticket: cache.ticket(desk: 7), now: saved)
        func open(_ desk: Int?, _ days: Double) -> SavedScreens {
            .available(offline: true, signedIn: true, ticket: cache.ticket(desk: desk), cache: cache, now: saved.addingTimeInterval(days * 86_400))
        }
        XCTAssertEqual(open(7, 6), SavedScreens(contacts: true, activity: true))
        XCTAssertEqual(open(8, 6), SavedScreens(), "another team desk")
        XCTAssertEqual(open(nil, 6), SavedScreens(), "the own desk")
        XCTAssertEqual(open(7, 8), SavedScreens(), "over a week old")
    }

    func testARefusalOrNoSignInOpensNothing() {
        let cache = DeskCache(root: root)
        let ticket = cache.ticket(desk: nil)
        cache.save(list, key: DeskCacheKey.people(.everyone), ticket: ticket)
        cache.save(log, key: DeskCacheKey.activity(.mine), ticket: ticket)
        XCTAssertEqual(SavedScreens.available(offline: false, signedIn: true, ticket: ticket, cache: cache), SavedScreens())
        XCTAssertEqual(SavedScreens.available(offline: true, signedIn: false, ticket: ticket, cache: cache), SavedScreens())
    }

    func testAfterADeskChangeOrSignOutNothingOpens() {
        let defaults = UserDefaults(suiteName: "ContactsTests-\(UUID().uuidString)")!
        let cache = DeskCache(root: root)
        let choice = DeskChoice(defaults: defaults, cache: cache)
        for next in [7, nil] as [Int?] {
            let before = cache.ticket(desk: choice.current)
            cache.save(list, key: DeskCacheKey.people(.everyone), ticket: before)
            cache.save(log, key: DeskCacheKey.activity(.mine), ticket: before)
            choice.set(next) // a switch, then a sign-out
            for ticket in [before, cache.ticket(desk: choice.current)] {
                XCTAssertEqual(SavedScreens.available(offline: true, signedIn: true, ticket: ticket, cache: cache), SavedScreens())
            }
        }
    }

    func testAnOldTicketCannotReadANewSignInsCopy() {
        let cache = DeskCache(root: root)
        let old = cache.ticket(desk: nil)
        cache.wipe()
        cache.save(["b"], key: "people-everyone", ticket: cache.ticket(desk: nil))
        XCTAssertNil(cache.load([String].self, key: "people-everyone", ticket: old))
    }

    func testACopyOlderThanAWeekIsDropped() {
        let cache = DeskCache(root: root)
        let t = cache.ticket(desk: nil)
        let then = Date(timeIntervalSince1970: 1_000_000)
        cache.save(["a"], key: "k", ticket: t, now: then)
        XCTAssertNotNil(cache.load([String].self, key: "k", ticket: t, now: then.addingTimeInterval(6 * 86_400)))
        XCTAssertNil(cache.load([String].self, key: "k", ticket: t, now: then.addingTimeInterval(8 * 86_400)))
        XCTAssertTrue(cache.files().isEmpty)
    }

    func testARefusedPageIsRemoved() {
        let cache = DeskCache(root: root)
        let t = cache.ticket(desk: 7)
        cache.save(["a"], key: "contact-3", ticket: t)
        cache.save(["b"], key: "contact-4", ticket: t)
        cache.remove(key: "contact-3", desk: 7)
        XCTAssertEqual(cache.files().map(\.lastPathComponent), ["contact-4.json"])
    }

    func testAKeyCannotLeaveItsFolder() {
        let cache = DeskCache(root: root)
        cache.save(1, key: "../../escape", ticket: cache.ticket(desk: nil))
        XCTAssertEqual(cache.files().map(\.lastPathComponent), ["______escape.json"])
        let inside = root.resolvingSymlinksInPath().path
        XCTAssertTrue(cache.files().allSatisfy { $0.resolvingSymlinksInPath().path.hasPrefix(inside) })
    }

    func testTheFolderIsKeptOutOfBackups() throws {
        let cache = DeskCache(root: root)
        cache.save(1, key: "k", ticket: cache.ticket(desk: 7))
        let values = try root.resourceValues(forKeys: [.isExcludedFromBackupKey])
        XCTAssertEqual(values.isExcludedFromBackup, true)
    }

    /// Saving and switching desks at the same time never lock each other out.
    func testSavingWhileSwitchingDesksNeverDeadlocks() {
        let defaults = UserDefaults(suiteName: "ContactsTests-\(UUID().uuidString)")!
        let cache = DeskCache(root: root)
        let choice = DeskChoice(defaults: defaults, cache: cache)
        let done = expectation(description: "both loops finish")
        done.expectedFulfillmentCount = 2
        DispatchQueue.global().async {
            for i in 0..<400 { choice.set(i % 2 == 0 ? 7 : nil) }
            done.fulfill()
        }
        DispatchQueue.global().async {
            for _ in 0..<400 { cache.save(["x"], key: "people-everyone", ticket: cache.ticket(desk: choice.current)) }
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
    }

    /// The Hub's check (board #560): each way a desk ends here (switch desk, a lost desk, sign out, a sign-in that
    /// ended) runs through DeskChoice.set, and each leaves no file of the old desk behind.
    func testEveryDeskChangeAndSignOutLeavesNoCopyBehind() {
        let defaults = UserDefaults(suiteName: "ContactsTests-\(UUID().uuidString)")!
        let cache = DeskCache(root: root)
        let choice = DeskChoice(defaults: defaults, cache: cache)
        func fill(_ desk: Int?) {
            cache.save(["x"], key: "people-everyone", ticket: cache.ticket(desk: desk))
            cache.save(["y"], key: "activity-mine", ticket: cache.ticket(desk: desk))
            XCTAssertFalse(cache.files().isEmpty)
        }
        fill(nil); choice.set(7)
        XCTAssertTrue(cache.files().isEmpty, "switch to a team desk")
        fill(7); choice.set(nil)
        XCTAssertTrue(cache.files().isEmpty, "switch back to the own desk")
        choice.set(7); fill(7); choice.set(nil)
        XCTAssertTrue(cache.files().isEmpty, "lost desk")
        fill(nil); choice.set(nil)
        XCTAssertTrue(cache.files().isEmpty, "sign out")
        choice.set(7); fill(7); choice.set(nil)
        XCTAssertTrue(cache.files().isEmpty, "sign-in ended")
    }
}
