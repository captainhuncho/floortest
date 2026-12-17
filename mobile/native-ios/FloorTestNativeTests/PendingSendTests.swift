import XCTest
@testable import FloorTestNativeCore

/// Board #493 step B: the one pending send on this iPhone, and the rules Safety set for it (17 Dec).
final class PendingSendStoreTests: XCTestCase {
    private var folder: URL!
    private var store: PendingSendStore!
    private var source: URL!

    override func setUpWithError() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("pending-\(UUID().uuidString)")
        folder = root.appendingPathComponent("PendingSend")
        store = PendingSendStore(folder: folder)
        source = root.appendingPathComponent("DJ Name - Secret Title (Extended Mix).WAV")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try Data("audio".utf8).write(to: source)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: folder.deletingLastPathComponent())
    }

    private func now(_ stamp: SendClock.Stamp, plus seconds: TimeInterval) -> SendClock.Now {
        SendClock.Now(wall: stamp.wall.addingTimeInterval(seconds), uptime: stamp.uptime + seconds, boot: stamp.boot)
    }

    private let stamp = SendClock.Stamp(wall: Date(timeIntervalSince1970: 1_000_000), uptime: 5_000, boot: 900_000)

    private func begin(mark: String = "m1", desk: Int? = nil) throws -> PendingSend {
        try store.begin(copying: source, handle: "dj", uploadId: "u-1", signInMark: mark, desk: desk, started: stamp)
    }

    private func files() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).sorted()
    }

    func testTheCopyHasARandomNameNeverTheOriginal() throws {
        let pending = try begin()
        XCTAssertFalse(pending.fileName.contains("Secret"))
        XCTAssertFalse(pending.fileName.contains("DJ Name"))
        XCTAssertTrue(pending.fileName.hasSuffix(".wav"))
        XCTAssertNotNil(UUID(uuidString: String(pending.fileName.dropLast(4))))
        XCTAssertEqual(try Data(contentsOf: store.fileURL(pending)), Data("audio".utf8))
        XCTAssertEqual(pending.phase, .uploading)
    }

    func testTheRecordHoldsOnlyWhatTheLastStepNeeds() throws {
        _ = try begin()
        let data = try Data(contentsOf: folder.appendingPathComponent(PendingSendStore.recordName))
        let keys = Set((try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]).keys)
        // A nil desk (the person's own) is left out.
        XCTAssertEqual(keys, ["handle", "uploadId", "signInMark", "fileName", "started", "phase"])
        let text = String(decoding: data, as: UTF8.self)
        XCTAssertFalse(text.contains("Secret"))
        XCTAssertFalse(text.contains("http"))
        XCTAssertFalse(text.contains("@"))
    }

    func testTheFolderFileAndRecordAreKeptOutOfBackups() throws {
        let pending = try begin()
        for url in [folder!, store.fileURL(pending), folder.appendingPathComponent(PendingSendStore.recordName)] {
            XCTAssertEqual(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true, url.lastPathComponent)
        }
    }

    func testANewSendDeletesTheOlderOne() throws {
        let first = try begin()
        let second = try store.begin(copying: source, handle: "dj2", uploadId: "u-2", signInMark: "m1", desk: nil, started: stamp)
        XCTAssertNotEqual(first.fileName, second.fileName)
        XCTAssertEqual(files(), [PendingSendStore.recordName, second.fileName].sorted())
        XCTAssertEqual(store.load()?.uploadId, "u-2")
    }

    func testSaveNeverOverwritesAnotherSend() throws {
        var pending = try begin()
        pending = PendingSend(handle: "x", uploadId: "other", signInMark: "m1", desk: nil, fileName: "f", started: stamp, phase: .sent)
        try store.save(pending)
        XCTAssertEqual(store.load()?.uploadId, "u-1")
        XCTAssertEqual(store.load()?.phase, .uploading)
    }

    func testSweepKeepsTheSameSignInAndDeskUnderTwoHours() throws {
        let pending = try begin(desk: 7)
        XCTAssertEqual(store.sweep(mark: "m1", desk: 7, now: now(stamp, plus: 60)), pending)
        XCTAssertEqual(files().count, 2)
    }

    func testSweepDeletesAnotherSignIn() throws {
        _ = try begin()
        XCTAssertNil(store.sweep(mark: "m2", desk: nil, now: now(stamp, plus: 60)))
        XCTAssertEqual(files(), [])
    }

    func testSweepDeletesWhenSignedOut() throws {
        _ = try begin()
        XCTAssertNil(store.sweep(mark: nil, desk: nil, now: now(stamp, plus: 60)))
        XCTAssertEqual(files(), [])
    }

    func testSweepDeletesAnotherDesk() throws {
        _ = try begin(desk: 7)
        XCTAssertNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: 60)))
        XCTAssertEqual(files(), [])
    }

    func testSweepDeletesAtTwoHours() throws {
        _ = try begin()
        XCTAssertNotNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: PendingSendStore.maxAge - 1)))
        XCTAssertNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: PendingSendStore.maxAge)))
        XCTAssertEqual(files(), [])
    }

    func testAClockMovedBackDoesntKeepItLonger() throws {
        _ = try begin()
        // Same boot: three hours of uptime passed even though the wall clock was set back a day.
        let moved = SendClock.Now(wall: stamp.wall.addingTimeInterval(-86_400), uptime: stamp.uptime + 3 * 3_600, boot: stamp.boot)
        XCTAssertNil(store.sweep(mark: "m1", desk: nil, now: moved))
    }

    func testAStrayFileWithNoRecordIsDeleted() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appendingPathComponent("stray.wav"))
        XCTAssertNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: 1)))
        XCTAssertEqual(files(), [])
    }

    func testDropFileKeepsTheRecord() throws {
        let pending = try begin()
        store.dropFile(pending)
        XCTAssertEqual(files(), [PendingSendStore.recordName])
        XCTAssertNotNil(store.load())
    }

    func testWipeDeletesEverything() throws {
        _ = try begin()
        store.wipe()
        XCTAssertEqual(files(), [])
        XCTAssertNil(store.load())
    }
}

final class SendClockTests: XCTestCase {
    private let stamp = SendClock.Stamp(wall: Date(timeIntervalSince1970: 1_000_000), uptime: 5_000, boot: 900_000)

    func testSameBootUsesTheUptime() {
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(-500), uptime: stamp.uptime + 120, boot: stamp.boot)
        XCTAssertEqual(SendClock.elapsed(since: stamp, now: n), 120)
    }

    func testAfterARestartUsesTheWallClock() {
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(600), uptime: 30, boot: stamp.boot + 10_000)
        XCTAssertEqual(SendClock.elapsed(since: stamp, now: n), 600)
    }

    func testAfterARestartAClockMovedBackIsNotTrusted() {
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(-60), uptime: 30, boot: stamp.boot + 10_000)
        XCTAssertNil(SendClock.elapsed(since: stamp, now: n))
    }

    func testTheRealClockReadsABootTime() {
        XCTAssertGreaterThan(SendClock.bootTime(), 0)
        XCTAssertEqual(SendClock.elapsed(since: SendClock.stamp()) ?? -1, 0, accuracy: 1)
    }

    func testCheckAgainUsesTheSameClock() {
        let record = PendingSend(handle: "dj", uploadId: "u", signInMark: "m", desk: nil, fileName: "f", started: stamp, phase: .open)
        let soon = SendClock.Now(wall: stamp.wall, uptime: stamp.uptime + 99 * 60, boot: stamp.boot)
        let late = SendClock.Now(wall: stamp.wall, uptime: stamp.uptime + 100 * 60, boot: stamp.boot)
        XCTAssertTrue(record.canCheckAgain(now: soon))
        XCTAssertFalse(record.canCheckAgain(now: late))
    }
}

/// The one ask when the upload ends: only the server's own words make it "refused".
final class PendingSendPhaseTests: XCTestCase {
    func testAnswers() {
        XCTAssertEqual(PendingSend.phase(after: .success(.sent(receipt: "r"))), .sent)
        XCTAssertEqual(PendingSend.phase(after: .success(.held("w"))), .held)
        XCTAssertEqual(PendingSend.phase(after: .failure(FloorTestError.message("This upload took too long and expired, so nothing was sent. Send the track again."))), .refused)
        XCTAssertEqual(PendingSend.phase(after: .failure(WordlessAnswer(status: 403))), .refused)
    }

    func testNoAnswerStaysOpen() {
        for error: Error in [URLError(.timedOut), URLError(.cancelled), CancellationError(), WordlessAnswer(status: 502),
                             FloorTestError.message(SendEntry.beingSaved), FloorTestError.unsupportedResponse] {
            XCTAssertEqual(PendingSend.phase(after: .failure(error)), .open, "\(error)")
        }
    }

    /// A wake that couldn't read the sign-in yet never says nothing was sent.
    func testASignInNotReadYetStaysOpen() {
        XCTAssertEqual(PendingSend.phase(after: .failure(FloorTestError.signedOut)), .open)
        XCTAssertEqual(PendingSend.phase(after: .failure(FloorTestError.termsNeeded)), .open)
    }
}

final class SignInMarkTests: XCTestCase {
    func testMadeOnceAndClearedOnSignOut() {
        let defaults = UserDefaults(suiteName: "mark-\(UUID().uuidString)")!
        XCTAssertNil(SignInMark.peek(defaults))
        let mark = SignInMark.current(defaults)
        XCTAssertEqual(SignInMark.current(defaults), mark)
        XCTAssertEqual(SignInMark.peek(defaults), mark)
        SignInMark.clear(defaults)
        XCTAssertNil(SignInMark.peek(defaults))
        XCTAssertNotEqual(SignInMark.current(defaults), mark)
    }
}
