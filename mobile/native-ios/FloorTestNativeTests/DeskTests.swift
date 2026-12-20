import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Switch desk (board #472): the desk list, the desk header on desk requests only, and a lost desk.
final class DeskTests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        DeskChoice.shared.set(nil)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        DeskChoice.shared.set(nil)
        client = nil
        super.tearDown()
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
    }

    func testDeskListIsReadWithoutTheDeskHeader() async throws {
        DeskChoice.shared.set(7)
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/desks")
            XCTAssertNil(request.value(forHTTPHeaderField: DeskChoice.header))
            return Self.reply(request, 200, #"{"desks":[{"id":1,"name":"Max","role":"owner"},{"id":7,"name":"Rhythm Lab","role":"member"}]}"#)
        }
        let desks = try await client.desks(token: "access")
        XCTAssertEqual(desks.map(\.id), [1, 7])
        XCTAssertEqual(desks[1].roleLabel, "Member")
    }

    func testDeskRequestsCarryTheOpenTeamDesk() async throws {
        DeskChoice.shared.set(7)
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: DeskChoice.header), "7")
            return Self.reply(request, 200, #"{"done":true}"#)
        }
        try await client.noteLinkShared(token: "access")
    }

    func testOwnDeskSendsNoHeader() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertNil(request.value(forHTTPHeaderField: DeskChoice.header))
            return Self.reply(request, 200, #"{"done":true}"#)
        }
        try await client.noteLinkShared(token: "access")
    }

    func testLostDeskIsItsOwnError() async {
        DeskChoice.shared.set(7)
        MockURLProtocol.handler = { request in Self.reply(request, 409, #"{"error":"Gone","deskGone":true}"#) }
        do {
            try await client.noteLinkShared(token: "access")
            XCTFail("expected deskGone")
        } catch FloorTestError.deskGone {
        } catch { XCTFail("unexpected \(error)") }
    }

    func testShareCardCarriesTheOpenTeamDeskAndReportsALostDesk() async {
        DeskChoice.shared.set(7)
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/share-card")
            XCTAssertEqual(request.value(forHTTPHeaderField: DeskChoice.header), "7")
            return Self.reply(request, 409, #"{"error":"Gone","deskGone":true}"#)
        }
        do {
            _ = try await client.shareCard(.link, format: .story, theme: .night, token: "access")
            XCTFail("expected deskGone")
        } catch FloorTestError.deskGone {
        } catch { XCTFail("unexpected \(error)") }
    }

    func testPersonRoutesNeverCarryTheDesk() {
        DeskChoice.shared.set(7)
        XCTAssertNil(DeskChoice.shared.header(for: "/api/v1/auth/refresh"))
        XCTAssertNil(DeskChoice.shared.header(for: "/api/v1/desks"))
        XCTAssertNil(DeskChoice.shared.header(for: "/api/v1/terms"))
        XCTAssertEqual(DeskChoice.shared.header(for: "/api/v1/floor"), "7")
    }

    /// Never the folder the app itself uses.
    private func temporaryCache() -> DeskCache {
        let root = FileManager.default.temporaryDirectory.appending(path: "DeskTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        return DeskCache(root: root)
    }

    func testChoiceIsRememberedAndCleared() {
        let defaults = UserDefaults(suiteName: "DeskTests")!
        let cache = temporaryCache()
        defaults.removePersistentDomain(forName: "DeskTests")
        DeskChoice(defaults: defaults, cache: cache).set(9)
        XCTAssertEqual(DeskChoice(defaults: defaults, cache: cache).current, 9)
        DeskChoice(defaults: defaults, cache: cache).set(nil)
        XCTAssertNil(DeskChoice(defaults: defaults, cache: cache).current)
    }

    /// The app can start before the saved desk can be read: it's looked up again, and a cleared one stays cleared.
    func testADeskReadableOnlyLaterIsPickedUp() {
        let defaults = UserDefaults(suiteName: "DeskLaterTests")!
        let cache = temporaryCache()
        defaults.removePersistentDomain(forName: "DeskLaterTests")
        let choice = DeskChoice(defaults: defaults, cache: cache)
        XCTAssertNil(choice.current)
        defaults.set(9, forKey: DeskChoice.key)
        XCTAssertEqual(choice.current, 9)
        choice.set(nil)
        XCTAssertNil(choice.current)
    }

    func testWords() {
        let member = Desk(id: 7, name: "Rhythm Lab", role: "member")
        let admin = Desk(id: 8, name: "Kora", role: "admin")
        XCTAssertEqual(DeskWords.line(member), "On Rhythm Lab's desk as a member")
        XCTAssertEqual(DeskWords.line(admin), "On Kora's desk as an A&R / Admin")
        XCTAssertEqual(admin.roleLabel, "A&R / Admin")
        XCTAssertEqual(Desk(id: 1, name: "Max", role: "owner").roleLabel, "Owner")
        XCTAssertEqual(DeskWords.yours("Max"), "Max (yours)")
        XCTAssertEqual(DeskWords.nowOn("Kora"), "Now on Kora's desk.")
        XCTAssertEqual(DeskWords.lost("Kora"), "You're no longer on Kora's desk. You're back on your own desk.")
        XCTAssertEqual(DeskWords.cantOpen(current: "your own desk"), "Can't open that desk right now. You're still on your own desk.")
    }
}
