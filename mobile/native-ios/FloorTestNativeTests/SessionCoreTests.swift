import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The Keychain stand-in: tokens in memory.
final class MemoryTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var saved: AppTokens?
    init(_ tokens: AppTokens? = nil) { saved = tokens }
    func save(_ tokens: AppTokens) throws { lock.withLock { saved = tokens } }
    func load() throws -> AppTokens? { lock.withLock { saved } }
    func clear() { lock.withLock { saved = nil } }
    var current: AppTokens? { lock.withLock { saved } }
}

/// Counts requests per path; the mock server runs on URL loading threads.
final class RequestLog: @unchecked Sendable {
    private let lock = NSLock()
    private var paths: [String] = []
    func add(_ path: String) { lock.withLock { paths.append(path) } }
    func count(_ path: String) -> Int { lock.withLock { paths.filter { $0 == path }.count } }
}

final class SessionCoreTests: XCTestCase {
    private let old = AppTokens(accessToken: "old", refreshToken: "r-old", expiresIn: 900)
    private let fresh = #"{"accessToken":"new","refreshToken":"r-new","expiresIn":900}"#
    private var api: APIClient!
    private var log: RequestLog!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        api = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        log = RequestLog()
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        super.tearDown()
    }

    private func signedIn(_ store: MemoryTokenStore) async -> SessionCore {
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { [log, fresh] request in
            log!.add(request.url!.path)
            return Self.reply(request, 200, fresh)
        }
        await core.restore() // picks up the saved sign-in and refreshes it once
        return core
    }

    func testTwoCallsHitting401TogetherShareOneRefresh() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { [log, fresh] request in
            log!.add(request.url!.path)
            switch request.url!.path {
            case "/api/v1/auth/refresh": return Self.reply(request, 200, fresh)
            default:
                let bearer = request.value(forHTTPHeaderField: "Authorization")
                return bearer == "Bearer new" ? Self.reply(request, 200, #"{"tracks":[]}"#) : Self.reply(request, 401, #"{"error":"expired"}"#)
            }
        }
        // Signed in with an expired access token, without the restore refresh.
        try await setTokens(core, old)

        async let first = core.access { [api] in try await api!.queue(token: $0) }
        async let second = core.access { [api] in try await api!.queue(token: $0) }
        let results = try await [first, second]

        XCTAssertEqual(results.map(\.count), [0, 0])
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 1, "the refresh token is sent once")
        XCTAssertEqual(store.current?.refreshToken, "r-new")
    }

    func testSignOutEndsTheServerSessionAndClearsThePhone() async throws {
        let store = MemoryTokenStore(old)
        let core = await signedIn(store)
        MockURLProtocol.handler = { [log] request in
            log!.add(request.url!.path)
            XCTAssertEqual(request.url!.path, "/api/v1/auth/logout")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer new")
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Self.body(request)) as? [String: String])
            XCTAssertEqual(json, ["refreshToken": "r-new"])
            return Self.reply(request, 200, #"{"ok":true}"#)
        }

        let ended = await core.signOut()

        XCTAssertTrue(ended)
        XCTAssertEqual(log.count("/api/v1/auth/logout"), 1)
        XCTAssertNil(store.current)
        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
    }

    func testSignOutOfflineStillClearsThePhoneAndSaysSo() async throws {
        let store = MemoryTokenStore(old)
        let core = await signedIn(store)
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }

        let ended = await core.signOut()

        XCTAssertFalse(ended)
        XCTAssertNil(store.current)
        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
    }

    func testOpeningTheAppOfflineKeepsTheSignIn() async {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { _ in throw URLError(.notConnectedToInternet) }

        await core.restore()

        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
        XCTAssertEqual(store.current, old)
    }

    func testARefusedRefreshSignsOutAndClearsThePhone() async {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        MockURLProtocol.handler = { request in Self.reply(request, 401, #"{"error":"Sign in again."}"#) }

        await core.restore()

        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
        XCTAssertNil(store.current)
    }

    func testRefreshRefusedDuringACallSignsOut() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        try await setTokens(core, old)
        MockURLProtocol.handler = { request in Self.reply(request, 401, #"{"error":"expired"}"#) }

        do {
            _ = try await core.access { [api] in try await api!.queue(token: $0) }
            XCTFail("Expected signedOut")
        } catch FloorTestError.signedOut {}

        let signedIn = await core.isSignedIn
        XCTAssertFalse(signedIn)
        XCTAssertNil(store.current)
    }

    /// Signs in through the real login call, so the core holds `tokens` without a refresh.
    private func setTokens(_ core: SessionCore, _ tokens: AppTokens) async throws {
        let handler = MockURLProtocol.handler
        let json = String(data: try JSONEncoder().encode(tokens), encoding: .utf8)!
        MockURLProtocol.handler = { request in Self.reply(request, 200, json) }
        try await core.signIn(email: "a@b.com", password: "pw", code: nil)
        MockURLProtocol.handler = handler
    }

    /// Sign out other devices keeps the new tokens the server sends back, in memory and in the Keychain, at once.
    func testSignOutOthersKeepsTheNewTokens() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url!.path, "/api/v1/settings/security/sign-out-others")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer old")
            return Self.reply(request, 200, #"{"ended":2,"accessToken":"after","refreshToken":"r-after","expiresIn":900}"#)
        }
        let ended = try await core.signOutOtherDevices(password: "pw", code: nil)
        XCTAssertEqual(ended, 2)
        XCTAssertEqual(store.current?.accessToken, "after")
        XCTAssertEqual(store.current?.refreshToken, "r-after")
        let tokens = await core.tokens
        XCTAssertEqual(tokens?.accessToken, "after")
    }

    /// Signed out, and in as someone else, while Sign out other devices waits: the new sign-in stays.
    func testANewSignInStaysWhenSignOutOthersAnswersLate() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        let asked = DispatchSemaphore(value: 0), answer = DispatchSemaphore(value: 0)
        let ended = RequestLog()
        MockURLProtocol.handler = { request in
            guard request.url!.path == "/api/v1/settings/security/sign-out-others" else {
                ended.add("\(request.url!.path) \(request.value(forHTTPHeaderField: "Authorization") ?? "")")
                return Self.reply(request, 503, "{}") // the server can't be told: nothing here changes
            }
            asked.signal()
            _ = answer.wait(timeout: .now() + 5)
            return Self.reply(request, 200, #"{"ended":2,"accessToken":"after","refreshToken":"r-after","expiresIn":900}"#)
        }
        let rotation = Task { try await core.signOutOtherDevices(password: "pw", code: nil) }
        let reached = await Task.detached { asked.wait(timeout: .now() + 5) == .success }.value
        XCTAssertTrue(reached)
        await core.endLocally()
        let next = AppTokens(accessToken: "next", refreshToken: "r-next", expiresIn: 900)
        try await core.adopt(next)
        answer.signal()
        let count = try await rotation.value
        XCTAssertEqual(count, 2)
        // The left sign-in's new tokens are ended, with their own sign-in only.
        for _ in 0..<100 where ended.count("/api/v1/auth/logout Bearer after") == 0 { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertEqual(ended.count("/api/v1/auth/logout Bearer after"), 1)
        XCTAssertEqual(ended.count("/api/v1/auth/logout Bearer next"), 0)
        let tokens = await core.tokens
        XCTAssertEqual(tokens, next)
        XCTAssertEqual(store.current, next)
    }

    /// Another call that needs a refresh while Sign out other devices runs waits for it and uses the new tokens: it
    /// never sends the old refresh token, and the phone stays signed in.
    func testCallsDuringSignOutOthersWaitForTheNewTokens() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        let log = RequestLog()
        MockURLProtocol.handler = { [log] request in
            log.add(request.url!.path)
            if request.url!.path == "/api/v1/settings/security/sign-out-others" {
                Thread.sleep(forTimeInterval: 0.3)
                return Self.reply(request, 200, #"{"ended":1,"accessToken":"after","refreshToken":"r-after","expiresIn":900}"#)
            }
            return Self.reply(request, 401, #"{"error":"Sign in again."}"#)
        }
        let rotation = Task { try await core.signOutOtherDevices(password: "pw", code: nil) }
        try await Task.sleep(nanoseconds: 50_000_000)
        let other = try await core.access { token -> String in
            if token == "old" { throw FloorTestError.signedOut }
            return token
        }
        _ = try await rotation.value
        XCTAssertEqual(other, "after")
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 0, "the old refresh token is never sent")
        XCTAssertEqual(store.current?.accessToken, "after")
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
    }

    /// Sign out other devices refused (wrong password): a call that waited goes on with the unchanged sign-in (one
    /// normal refresh after the refusal), and nothing is signed out.
    func testCallsDuringRefusedSignOutOthersGoOnWithTheOldSignIn() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        let log = RequestLog()
        let refusedAt = RequestLog()
        MockURLProtocol.handler = { [log, refusedAt] request in
            let path = request.url!.path
            log.add(path)
            if path == "/api/v1/settings/security/sign-out-others" {
                Thread.sleep(forTimeInterval: 0.3)
                refusedAt.add("done")
                return Self.reply(request, 403, #"{"error":"That password or code isn't right."}"#)
            }
            XCTAssertEqual(refusedAt.count("done"), 1, "the refresh waits until the refusal is in")
            return Self.reply(request, 200, #"{"accessToken":"re","refreshToken":"r-re","expiresIn":900}"#)
        }
        let rotation = Task { try await core.signOutOtherDevices(password: "nope", code: nil) }
        try await Task.sleep(nanoseconds: 50_000_000)
        let other = try await core.access { token -> String in
            if token == "old" { throw FloorTestError.signedOut }
            return token
        }
        do { _ = try await rotation.value; XCTFail("expected a refusal") } catch FloorTestError.message {}
        XCTAssertEqual(other, "re")
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 1)
        XCTAssertEqual(store.current?.accessToken, "re")
        let signedIn = await core.isSignedIn
        XCTAssertTrue(signedIn)
    }

    /// An expired access token: one refresh, then Sign out other devices is sent again with the fresh token.
    func testSignOutOthersRefreshesOnceThenSends() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        let log = RequestLog()
        MockURLProtocol.handler = { [log] request in
            let path = request.url!.path
            log.add(path)
            if path == "/api/v1/auth/refresh" {
                return Self.reply(request, 200, #"{"accessToken":"mid","refreshToken":"r-mid","expiresIn":900}"#)
            }
            if request.value(forHTTPHeaderField: "Authorization") == "Bearer old" {
                return Self.reply(request, 401, #"{"error":"expired"}"#)
            }
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer mid")
            return Self.reply(request, 200, #"{"ended":3,"accessToken":"after","refreshToken":"r-after","expiresIn":900}"#)
        }
        let ended = try await core.signOutOtherDevices(password: "pw", code: nil)
        XCTAssertEqual(ended, 3)
        XCTAssertEqual(log.count("/api/v1/auth/refresh"), 1)
        XCTAssertEqual(store.current?.accessToken, "after")
    }

    /// The Keychain can't keep the new tokens: the server already ended the old ones, so the new ones are used at once
    /// (this launch stays signed in) and nothing throws.
    func testSignOutOthersUsesTheNewTokensEvenIfTheKeychainFails() async throws {
        final class FailingSaveStore: TokenStore, @unchecked Sendable {
            let saved: AppTokens
            init(_ t: AppTokens) { saved = t }
            func save(_ tokens: AppTokens) throws { throw URLError(.cannotWriteToFile) }
            func load() throws -> AppTokens? { saved }
            func clear() {}
        }
        let core = SessionCore(api: api, store: FailingSaveStore(old))
        _ = await core.loadSaved()
        MockURLProtocol.handler = { request in
            Self.reply(request, 200, #"{"ended":1,"accessToken":"after","refreshToken":"r-after","expiresIn":900}"#)
        }
        let ended = try await core.signOutOtherDevices(password: "pw", code: nil)
        XCTAssertEqual(ended, 1)
        let tokens = await core.tokens
        XCTAssertEqual(tokens?.accessToken, "after")
    }

    /// A wrong password changes nothing: the old sign-in stays.
    func testSignOutOthersRefusedKeepsTheSignIn() async throws {
        let store = MemoryTokenStore(old)
        let core = SessionCore(api: api, store: store)
        _ = await core.loadSaved()
        MockURLProtocol.handler = { request in Self.reply(request, 403, #"{"error":"That password or code isn't right."}"#) }
        do {
            _ = try await core.signOutOtherDevices(password: "nope", code: nil)
            XCTFail("expected a refusal")
        } catch FloorTestError.message {}
        XCTAssertEqual(store.current, old)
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

/// A Keychain stand-in that fails to read, and counts clears.
final class FailingTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private let failure: Error
    private var clears = 0
    init(_ failure: Error) { self.failure = failure }
    func save(_ tokens: AppTokens) throws {}
    func load() throws -> AppTokens? { throw failure }
    func clear() { lock.withLock { clears += 1 } }
    var cleared: Int { lock.withLock { clears } }
}

/// Safety (17 Dec): a background wake before the first unlock must never sign the person out.
final class LoadSavedTests: XCTestCase {
    func testALockedKeychainKeepsTheSignIn() async {
        let store = FailingTokenStore(TokenStoreUnavailable(status: -25308))
        let core = SessionCore(api: .shared, store: store)
        let found = await core.loadSaved()
        XCTAssertFalse(found)
        XCTAssertEqual(store.cleared, 0)
    }

    func testABrokenSignInIsClearedAtLaunch() async {
        let store = FailingTokenStore(DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "bad")))
        let core = SessionCore(api: .shared, store: store)
        _ = await core.loadSaved()
        XCTAssertEqual(store.cleared, 1)
    }

    func testAWakeNeverClearsEvenABrokenSignIn() async {
        let store = FailingTokenStore(DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "bad")))
        let core = SessionCore(api: .shared, store: store)
        let found = await core.loadSaved(clearBroken: false)
        XCTAssertFalse(found)
        XCTAssertEqual(store.cleared, 0)
    }
}

/// A Keychain stand-in that can't be read until `unlock`, and notes what else was kept when a sign-in is saved.
final class LockedTokenStore: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var locked = true
    private var saved: AppTokens?
    private var onSave: (() -> Void)?
    init(_ tokens: AppTokens?, onSave: (() -> Void)? = nil) { saved = tokens; self.onSave = onSave }
    func unlock() { lock.withLock { locked = false } }
    func save(_ tokens: AppTokens) throws { onSave?(); lock.withLock { saved = tokens; locked = false } }
    func load() throws -> AppTokens? {
        try lock.withLock {
            if locked { throw TokenStoreUnavailable(status: -25308) }
            return saved
        }
    }
    func clear() { lock.withLock { saved = nil } }
}

final class SignInStateTests: XCTestCase {
    private let one = AppTokens(accessToken: "a1", refreshToken: "r1", expiresIn: 900)
    private let two = AppTokens(accessToken: "a2", refreshToken: "r2", expiresIn: 900)

    override func tearDown() {
        SignInMark.clear()
        DeskChoice.shared.set(nil)
        super.tearDown()
    }

    func testAnUnreadableSignInIsNotASignOutAndCanBeReadLater() async {
        let store = LockedTokenStore(one)
        let core = SessionCore(api: .shared, store: store)
        _ = await core.loadSaved()
        let before = await core.state
        XCTAssertEqual(before, .unreadable)
        store.unlock()
        let found = await core.loadSaved()
        XCTAssertTrue(found)
        let after = await core.state
        XCTAssertEqual(after, .signedIn)
    }

    func testNoSavedSignInAndABrokenOneAreSignedOut() async {
        for store: TokenStore in [MemoryTokenStore(), FailingTokenStore(FloorTestError.unsupportedResponse)] {
            let core = SessionCore(api: .shared, store: store)
            _ = await core.loadSaved()
            let state = await core.state
            XCTAssertEqual(state, .signedOut)
        }
    }

    /// Every new sign-in starts clean, before it's kept: the mark, the desk, and everything that ends with a sign-in.
    func testANewSignInStartsClean() async throws {
        let mark = SignInMark.current()
        DeskChoice.shared.set(7)
        let count = SignInCount.shared.value
        var markAtSave: String? = "unset"; var deskAtSave: Int? = -1; var countAtSave = -1
        let store = LockedTokenStore(one) {
            markAtSave = SignInMark.peek(); deskAtSave = DeskChoice.shared.current; countAtSave = SignInCount.shared.value
        }
        let core = SessionCore(api: .shared, store: store)
        _ = await core.loadSaved()
        try await core.adopt(two)
        XCTAssertNotNil(markAtSave)
        XCTAssertNotEqual(markAtSave, mark)
        XCTAssertNil(deskAtSave)
        XCTAssertEqual(countAtSave, count + 1)
        XCTAssertNotEqual(SignInMark.current(), mark)
        let state = await core.state
        XCTAssertEqual(state, .signedIn)
    }

    /// A pending send from before a new sign-in goes at the next check.
    func testAPendingSendDoesNotOutliveANewSignIn() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("signin-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let file = root.appendingPathComponent("a.wav")
        try Data("x".utf8).write(to: file)
        let sends = PendingSendStore(folder: root.appendingPathComponent("PendingSend"))
        _ = try sends.begin(copying: file, handle: "dj", uploadId: "u", signInMark: SignInMark.current(), desk: nil)
        XCTAssertNotNil(sends.sweep(mark: SignInMark.peek(), desk: nil, now: SendClock.now()))
        try await SessionCore(api: .shared, store: MemoryTokenStore()).adopt(two)
        XCTAssertNil(sends.sweep(mark: SignInMark.current(), desk: nil, now: SendClock.now()))
        XCTAssertNil(sends.load())
    }

    func testWhatEachStateDoes() {
        XCTAssertTrue(SignInState.signedOut.forgets)
        XCTAssertFalse(SignInState.unreadable.forgets)
        XCTAssertFalse(SignInState.signedIn.forgets)
        XCTAssertTrue(SignInState.signedOut.ended(wasSignedIn: true))
        XCTAssertFalse(SignInState.signedOut.ended(wasSignedIn: false))
        XCTAssertFalse(SignInState.unreadable.ended(wasSignedIn: true))
        XCTAssertTrue(SignInState.unreadable.retries(launched: true, signingIn: false))
        XCTAssertFalse(SignInState.unreadable.retries(launched: false, signingIn: false))
        XCTAssertFalse(SignInState.unreadable.retries(launched: true, signingIn: true))
        XCTAssertFalse(SignInState.signedOut.retries(launched: true, signingIn: false))
    }

    /// A sign-in that can't be kept signs out, rather than leaving half of one.
    func testASignInThatCannotBeKeptSignsOut() async {
        let core = SessionCore(api: .shared, store: UnsavableTokenStore(one))
        _ = await core.loadSaved()
        do {
            try await core.adopt(two)
            XCTFail("expected the save to fail")
        } catch {}
        let tokens = await core.tokens
        XCTAssertNil(tokens)
        let state = await core.state
        XCTAssertEqual(state, .signedOut)
    }

    /// The saved sign-in is read and refreshed while a new one is starting: the new one is what stays.
    @MainActor
    func testANewSignInStaysWhenTheSavedOneIsRefreshedMeanwhile() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        let api = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
        let asked = DispatchSemaphore(value: 0), answer = DispatchSemaphore(value: 0)
        MockURLProtocol.handler = { request in
            asked.signal()
            _ = answer.wait(timeout: .now() + 5)
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
                    Data(#"{"accessToken":"a1-new","refreshToken":"r1-new","expiresIn":900}"#.utf8))
        }
        defer { MockURLProtocol.handler = nil }
        let store = MemoryTokenStore(one)
        let core = SessionCore(api: api, store: store)
        let owner = NSObject()
        var refresh: Task<Void, Never>?
        var reached = false
        SignInEnded.register(owner) {
            guard refresh == nil else { return }
            refresh = Task.detached { _ = await core.loadSaved(); await core.refreshSaved() }
            reached = asked.wait(timeout: .now() + 5) == .success
        }
        try await core.adopt(two)
        answer.signal()
        await refresh?.value
        XCTAssertTrue(reached, "the old refresh must be under way during the clean-up")
        let tokens = await core.tokens
        XCTAssertEqual(tokens, two)
        XCTAssertEqual(store.current, two)
        withExtendedLifetime(owner) {}
    }
}

/// Reads a sign-in but can't keep a new one.
final class UnsavableTokenStore: TokenStore, @unchecked Sendable {
    private let saved: AppTokens
    init(_ tokens: AppTokens) { saved = tokens }
    func save(_ tokens: AppTokens) throws { throw FloorTestError.unsupportedResponse }
    func load() throws -> AppTokens? { saved }
    func clear() {}
}
