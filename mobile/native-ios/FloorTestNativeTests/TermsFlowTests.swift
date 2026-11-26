import Foundation
import XCTest
@testable import FloorTestNativeCore

final class TermsFlowTests: XCTestCase {
    private let tokens = AppTokens(accessToken: "a", refreshToken: "r", expiresIn: 900)
    private let status = #"{"needed":true,"changed":false,"version":"15 Nov 2026","hash":"h1","url":"https://example.test/terms"}"#
    private var api: APIClient!
    private var core: SessionCore!

    override func setUp() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        api = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        core = SessionCore(api: api, store: MemoryTokenStore())
        let json = String(data: try JSONEncoder().encode(tokens), encoding: .utf8)!
        MockURLProtocol.handler = { request in Self.reply(request, 200, json) }
        try await core.signIn(email: "a@b.com", password: "pw", code: nil)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        super.tearDown()
    }

    func testA403TermsNeededAnswerSendsThePersonToTheTermsScreen() async {
        MockURLProtocol.handler = { request in Self.reply(request, 403, #"{"error":"Accept the Terms.","termsNeeded":true}"#) }

        do {
            _ = try await core.access { [api] in try await api!.queue(token: $0) }
            XCTFail("Expected termsNeeded")
        } catch {
            XCTAssertEqual(error as? FloorTestError, .termsNeeded)
        }
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn, "needing the Terms doesn't sign anyone out")
    }

    func testTheScreenShowsTheServersPage() async throws {
        MockURLProtocol.handler = { [status] request in
            XCTAssertEqual(request.url?.path, "/api/v1/terms")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer a")
            return Self.reply(request, 200, status)
        }

        let screen = try await TermsFlow.load(core, api)

        XCTAssertEqual(screen, .show(hash: "h1", url: URL(string: "https://example.test/terms")!, changed: false))
    }

    func testTheTickSendsTheHashShown() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.httpMethod, "POST")
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Self.body(request)) as? [String: Any])
            XCTAssertEqual(json["tick"] as? Bool, true)
            XCTAssertEqual(json["hash"] as? String, "h1")
            return Self.reply(request, 200, #"{"ok":true,"version":"15 Nov 2026"}"#)
        }

        let screen = try await TermsFlow.accept(hash: "h1", core, api)

        XCTAssertEqual(screen, .done)
    }

    func testA409ReloadsTheNewTermsToReadAndTickAgain() async throws {
        let changed = #"{"needed":true,"changed":true,"version":"20 Nov 2026","hash":"h2","url":"https://example.test/terms"}"#
        MockURLProtocol.handler = { request in
            if request.httpMethod == "POST" {
                return Self.reply(request, 409, #"{"error":"The Terms changed while they were open. Read them again, then tick.","termsNeeded":true,"hash":"h2"}"#)
            }
            return Self.reply(request, 200, changed)
        }

        let screen = try await TermsFlow.accept(hash: "h1", core, api)

        XCTAssertEqual(screen, .show(hash: "h2", url: URL(string: "https://example.test/terms")!, changed: true))
    }

    func testA503KeepsThePersonOut() async throws {
        MockURLProtocol.handler = { request in
            Self.reply(request, 503, #"{"error":"The Terms can't be loaded right now. Try again in a minute."}"#)
        }

        let loaded = try await TermsFlow.load(core, api)
        let ticked = try await TermsFlow.accept(hash: "h1", core, api)

        XCTAssertEqual(loaded, .blocked("The Terms can't be loaded right now. Try again in a minute."))
        XCTAssertEqual(ticked, .blocked("The Terms can't be loaded right now. Try again in a minute."))
    }

    func testOfflineKeepsThePersonOut() async throws {
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }

        let screen = try await TermsFlow.load(core, api)

        XCTAssertEqual(screen, .blocked(TermsFlow.unreadable))
    }

    func testATermsPageThatIsntHttpsIsRefused() async throws {
        MockURLProtocol.handler = { request in
            Self.reply(request, 200, #"{"needed":true,"changed":false,"version":"v","hash":"h1","url":"http://example.test/terms"}"#)
        }

        let screen = try await TermsFlow.load(core, api)

        XCTAssertEqual(screen, .blocked(TermsFlow.unreadable))
    }

    func testATermsPageOnAnotherHostIsRefused() async throws {
        MockURLProtocol.handler = { request in
            Self.reply(request, 200, #"{"needed":true,"changed":false,"version":"v","hash":"h1","url":"https://elsewhere.test/terms"}"#)
        }

        let screen = try await TermsFlow.load(core, api)

        XCTAssertEqual(screen, .blocked(TermsFlow.unreadable))
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, Data(json.utf8))
    }

    private static func body(_ request: URLRequest) -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open(); defer { stream.close() }
        var data = Data(); var buffer = [UInt8](repeating: 0, count: 1_024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data
    }
}
