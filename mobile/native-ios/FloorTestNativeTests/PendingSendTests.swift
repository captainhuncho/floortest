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
        SendClock.Now(wall: stamp.wall.addingTimeInterval(seconds), monotonic: stamp.monotonic + seconds, boot: stamp.boot)
    }

    private let stamp = SendClock.Stamp(wall: Date(timeIntervalSince1970: 1_000_000), monotonic: 5_000, boot: "boot-a")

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
        store.save(pending)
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
        XCTAssertEqual(files(), [PendingSendStore.noteName]) // the record and the copy are gone
    }

    func testSweepDeletesAtTwoHours() throws {
        _ = try begin()
        XCTAssertNotNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: PendingSendStore.maxAge - 1)))
        XCTAssertNil(store.sweep(mark: "m1", desk: nil, now: now(stamp, plus: PendingSendStore.maxAge)))
        XCTAssertEqual(files(), [PendingSendStore.noteName]) // the record and the copy are gone
    }

    func testAClockMovedBackDoesntKeepItLonger() throws {
        _ = try begin()
        // Same boot: three hours passed on the monotonic clock even though the wall clock was set back a day.
        let moved = SendClock.Now(wall: stamp.wall.addingTimeInterval(-86_400), monotonic: stamp.monotonic + 3 * 3_600, boot: stamp.boot)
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

    /// A record the phone won't open right now is left alone, whatever the mark; a broken one goes.
    func testAnUnreadableRecordIsKeptAndABrokenOneIsNot() throws {
        let pending = try begin()
        let path = folder.appendingPathComponent(PendingSendStore.recordName)
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path.path)
        XCTAssertEqual(store.check(mark: nil, desk: nil, now: now(stamp, plus: 1)), .unreadable)
        XCTAssertEqual(files().count, 2)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path.path)
        XCTAssertEqual(store.check(mark: "m1", desk: nil, now: now(stamp, plus: 1)), .kept(pending))
        try Data("not json".utf8).write(to: path)
        XCTAssertEqual(store.check(mark: "m1", desk: nil, now: now(stamp, plus: 1)), .none)
        XCTAssertEqual(files(), [])
    }

    /// A phase that can't be written is still the send's phase from now on; a cleared send stays cleared.
    func testAPhaseThatCannotBeSavedIsStillAnswered() throws {
        var pending = try begin()
        pending.phase = .refused
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        let answer = store.save(pending)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        XCTAssertEqual(answer, pending)
        store.wipe()
        XCTAssertNil(store.save(pending))
    }

    // MARK: The note an unshown result leaves (board #576)

    private let twoHours: TimeInterval = 2 * 60 * 60
    private let day: TimeInterval = 24 * 60 * 60

    /// A send in `phase`, gone at two hours on its own desk; answers the note left.
    @discardableResult
    private func expire(_ phase: PendingSend.Phase, shown: Bool? = nil, mark: String? = "m1", desk: Int? = nil) throws -> SendNote? {
        var pending = try begin(desk: desk)
        pending.phase = phase
        pending.shown = shown
        store.save(pending)
        XCTAssertEqual(store.check(mark: mark, desk: desk, now: now(stamp, plus: twoHours)), .none)
        return store.note(mark: "m1", desk: desk, now: now(stamp, plus: twoHours))
    }

    func testAnUnshownResultLeavesANoteAndNothingElse() throws {
        let results: [(PendingSend.Phase, SendNote.Result)] = [(.refused, .refused), (.open, .uploaded), (.uploaded, .uploaded),
                                                               (.unseen, .unseen), (.uploading, .unseen)]
        for (phase, result) in results {
            XCTAssertEqual(try expire(phase)?.result, result)
            XCTAssertEqual(files(), [PendingSendStore.noteName])
        }
    }

    func testAnArrivedOrShownSendLeavesNoNote() throws {
        XCTAssertNil(try expire(.sent))
        XCTAssertNil(try expire(.held))
        XCTAssertNil(try expire(.open, shown: true))
        XCTAssertEqual(files(), [])
    }

    func testAnotherSignInsRecordLeavesNoNote() throws {
        try expire(.refused, mark: "m2")
        XCTAssertEqual(files(), [])
        try expire(.refused, mark: nil)
        XCTAssertEqual(files(), [])
    }

    func testTheNoteHoldsOnlyFourThings() throws {
        try expire(.open, desk: 7)
        let url = folder.appendingPathComponent(PendingSendStore.noteName)
        let keys = Set((try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] ?? [:]).keys)
        XCTAssertEqual(keys, ["signInMark", "desk", "started", "result"])
        XCTAssertEqual(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func testTheNoteIsHiddenOnAnotherDeskAndShownOnReturn() throws {
        try expire(.refused, desk: 7)
        let later = now(stamp, plus: twoHours + 60)
        XCTAssertEqual(store.check(mark: "m1", desk: nil, now: later), .none)
        XCTAssertNil(store.note(mark: "m1", desk: nil, now: later))
        XCTAssertNotNil(store.note(mark: "m1", desk: 7, now: later))
        store.dropNote()
        XCTAssertNil(store.note(mark: "m1", desk: 7, now: later))
    }

    func testADeskChangeLeavesANoteBeforeTwoHours() throws {
        let pending = try begin(desk: 7)
        store.forget(mark: "m1", now: now(stamp, plus: 60))
        XCTAssertEqual(store.note(mark: "m1", desk: 7, now: now(stamp, plus: 60))?.result, .unseen)
        XCTAssertEqual(files(), [PendingSendStore.noteName])
        // The one in memory is newer than the saved one.
        _ = try begin(desk: 7)
        var refused = pending
        refused.phase = .refused
        store.forget(refused, mark: "m1", now: now(stamp, plus: 60))
        XCTAssertEqual(store.note(mark: "m1", desk: 7, now: now(stamp, plus: 60))?.result, .refused)
        // Setting a send aside keeps the note; a track that arrived and a sign-out take it.
        store.wipeSend()
        XCTAssertEqual(files(), [PendingSendStore.noteName])
        store.wipe()
        XCTAssertEqual(files(), [])
    }

    func testANewSendOnAnyDeskReplacesTheNote() throws {
        try expire(.refused, desk: 7)
        _ = try begin(desk: nil)
        XCTAssertFalse(files().contains(PendingSendStore.noteName))
    }

    func testTheNoteGoesAfterSevenDaysOrAnotherSignIn() throws {
        try expire(.refused)
        XCTAssertEqual(store.check(mark: "m1", desk: nil, now: now(stamp, plus: 7 * day - 1)), .none)
        XCTAssertEqual(files(), [PendingSendStore.noteName])
        XCTAssertNil(store.note(mark: "m1", desk: nil, now: now(stamp, plus: 7 * day)))
        _ = store.check(mark: "m1", desk: nil, now: now(stamp, plus: 7 * day))
        XCTAssertEqual(files(), [])
        try expire(.refused)
        _ = store.check(mark: "m2", desk: nil, now: now(stamp, plus: day))
        XCTAssertEqual(files(), [])
    }

    func testARestartKeepsTheNoteUnlessTheClockWentBack() throws {
        func restarted(_ seconds: TimeInterval) -> SendClock.Now {
            SendClock.Now(wall: stamp.wall.addingTimeInterval(seconds), monotonic: 10, boot: "boot-b")
        }
        try expire(.refused)
        _ = store.check(mark: "m1", desk: nil, now: restarted(day))
        XCTAssertNotNil(store.note(mark: "m1", desk: nil, now: restarted(day)))
        _ = store.check(mark: "m1", desk: nil, now: restarted(-60))
        XCTAssertEqual(files(), [])
        // The same for a record: an untrusted clock leaves no note.
        _ = try begin()
        _ = store.check(mark: "m1", desk: nil, now: restarted(-60))
        XCTAssertEqual(files(), [])
    }

    /// A folder where the note should go makes the write fail: the record and copy go all the same.
    func testANoteThatCannotBeWrittenStillLetsTheSendGo() throws {
        let pending = try begin()
        let blocked = folder.appendingPathComponent(PendingSendStore.noteName)
        try FileManager.default.createDirectory(at: blocked.appendingPathComponent("x"), withIntermediateDirectories: true)
        _ = store.check(mark: "m1", desk: nil, now: now(stamp, plus: twoHours))
        XCTAssertNil(store.load())
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.fileURL(pending).path))
        XCTAssertNil(store.note(mark: "m1", desk: nil, now: now(stamp, plus: twoHours)))
    }

    func testWipeDeletesEverything() throws {
        _ = try begin()
        store.wipe()
        XCTAssertEqual(files(), [])
        XCTAssertNil(store.load())
    }
}

final class SendClockTests: XCTestCase {
    private let stamp = SendClock.Stamp(wall: Date(timeIntervalSince1970: 1_000_000), monotonic: 5_000, boot: "boot-a")

    func testSameBootUsesTheMonotonicClock() {
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(-500), monotonic: stamp.monotonic + 120, boot: "boot-a")
        XCTAssertEqual(SendClock.elapsed(since: stamp, now: n), 120)
    }

    func testAfterARestartUsesTheWallClock() {
        // The new boot's monotonic clock may already be past the old value: the boot id still tells them apart.
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(600), monotonic: stamp.monotonic + 10, boot: "boot-b")
        XCTAssertEqual(SendClock.elapsed(since: stamp, now: n), 600)
    }

    func testAfterARestartAClockMovedBackIsNotTrusted() {
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(-60), monotonic: 30, boot: "boot-b")
        XCTAssertNil(SendClock.elapsed(since: stamp, now: n))
    }

    func testAnUnreadBootIdFallsBackToTheWallClock() {
        let unread = SendClock.Stamp(wall: stamp.wall, monotonic: 5_000, boot: "")
        let n = SendClock.Now(wall: stamp.wall.addingTimeInterval(90), monotonic: 1, boot: "")
        XCTAssertEqual(SendClock.elapsed(since: unread, now: n), 90)
    }

    func testTheRealClockReadsABootId() {
        XCTAssertFalse(SendClock.bootID().isEmpty)
        XCTAssertEqual(SendClock.bootID(), SendClock.bootID())
        XCTAssertEqual(SendClock.elapsed(since: SendClock.stamp()) ?? -1, 0, accuracy: 1)
    }

    func testCheckAgainUsesTheSameClock() {
        let record = PendingSend(handle: "dj", uploadId: "u", signInMark: "m", desk: nil, fileName: "f", started: stamp, phase: .open)
        let soon = SendClock.Now(wall: stamp.wall, monotonic: stamp.monotonic + 99 * 60, boot: stamp.boot)
        let late = SendClock.Now(wall: stamp.wall, monotonic: stamp.monotonic + 100 * 60, boot: stamp.boot)
        XCTAssertTrue(record.canCheckAgain(now: soon))
        XCTAssertFalse(record.canCheckAgain(now: late))
    }
}

/// Safety's must-fixes (17 Dec): the cancel race, the cold-launch orphan, and a send left at "uploaded".
final class SendUploadRulesTests: XCTestCase {
    func testCancelKeepsTheSendInProgress() {
        // A cancel asked before a new send started is decided when the task list arrives: the new task is kept.
        XCTAssertFalse(SendUploadRules.cancels(task: "new.wav", live: "new.wav"))
        XCTAssertTrue(SendUploadRules.cancels(task: "old.wav", live: "new.wav"))
        XCTAssertTrue(SendUploadRules.cancels(task: nil, live: "new.wav"))
    }

    func testWithNoSendInProgressEveryTaskIsCancelled() {
        XCTAssertTrue(SendUploadRules.cancels(task: "any.wav", live: nil))
        XCTAssertTrue(SendUploadRules.cancels(task: nil, live: nil))
    }

    func testAColdLaunchWaitsForTheReplayBeforeCallingItOrphaned() {
        // Just reconnected, nothing replayed yet: an empty task list proves nothing.
        let early = SendUploadRules.replayed(eventsDelivered: false, sessionAge: 1)
        XCTAssertFalse(early)
        XCTAssertNil(SendUploadRules.phaseWhenMissing(.uploading, running: false, replayed: early))
        // Once iOS said it delivered everything, or the wait passed, a missing upload ended.
        XCTAssertTrue(SendUploadRules.replayed(eventsDelivered: true, sessionAge: 0))
        XCTAssertTrue(SendUploadRules.replayed(eventsDelivered: false, sessionAge: SendUploadRules.replayWait))
        XCTAssertEqual(SendUploadRules.phaseWhenMissing(.uploading, running: false, replayed: true), .unseen)
    }

    func testARunningUploadOrALaterPhaseIsNeverOrphaned() {
        XCTAssertNil(SendUploadRules.phaseWhenMissing(.uploading, running: true, replayed: true))
        for phase: PendingSend.Phase in [.uploaded, .open, .sent, .held, .refused] {
            XCTAssertNil(SendUploadRules.phaseWhenMissing(phase, running: false, replayed: true), "\(phase)")
        }
    }

    func testUploadedWithNoAskRunningBecomesNotConfirmed() {
        XCTAssertEqual(SendUploadRules.settled(.uploaded, asking: false), .open)
        XCTAssertEqual(SendUploadRules.settled(.uploaded, asking: true), .uploaded)
        for phase: PendingSend.Phase in [.uploading, .open, .sent, .held, .refused] {
            XCTAssertEqual(SendUploadRules.settled(phase, asking: false), phase)
        }
    }
}

/// The one ask when the upload ends: only the server's own words make it "refused".
final class PendingSendPhaseTests: XCTestCase {
    func testAnswers() {
        XCTAssertEqual(PendingSend.phase(after: .success(.sent(receipt: "r"))), .sent)
        XCTAssertEqual(PendingSend.phase(after: .success(.held("w"))), .held)
        XCTAssertEqual(PendingSend.phase(after: .failure(SendRefusal(status: 410, words: "This upload took too long and expired, so nothing was sent. Send the track again."))), .refused)
    }

    func testNoAnswerStaysOpen() {
        for error: Error in [URLError(.timedOut), URLError(.cancelled), CancellationError(), SendRefusal(status: 502, words: nil),
                             SendRefusal(status: 409, words: SendEntry.beingSaved), FloorTestError.unsupportedResponse] {
            XCTAssertEqual(PendingSend.phase(after: .failure(error)), .open, "\(error)")
        }
    }

    /// The first ask: a 4xx with no words refused it. Once any ask ended open, the same answer leaves it open.
    func testAWordlessRefusalCountsOnlyOnTheFirstAsk() {
        for status in [400, 403, 429] {
            XCTAssertEqual(PendingSend.phase(after: .failure(SendRefusal(status: status, words: nil))), .refused)
            XCTAssertEqual(SendEntry.afterUpload(SendRefusal(status: status, words: nil), sameScope: true), .open)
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

/// iOS's handlers from background wakes: each called exactly once, whatever the order.
final class WakeHandlersTests: XCTestCase {
    private var calls: [String] = []
    private func run(_ handlers: [() -> Void]) { handlers.forEach { $0() } }

    func testOneWakeIsAnsweredOnceWhenDeliveredAndNotAsking() {
        var wakes = WakeHandlers()
        _ = wakes.add { self.calls.append("a") }
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, [])
        wakes.allDelivered()
        run(wakes.take(asking: true))
        XCTAssertEqual(calls, [])
        run(wakes.take(asking: false))
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
    }

    func testADeliveryThatComesBeforeTheHandlerStillAnswersIt() {
        var wakes = WakeHandlers()
        wakes.allDelivered()
        run(wakes.take(asking: false))
        _ = wakes.add { self.calls.append("a") }
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
    }

    func testASecondWakeWhileOneWaitsKeepsTheDelivery() {
        var wakes = WakeHandlers()
        _ = wakes.add { self.calls.append("a") }
        wakes.allDelivered()
        _ = wakes.add { self.calls.append("b") }
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a", "b"])
    }

    func testTheNextWakeWaitsForItsOwnDelivery() {
        var wakes = WakeHandlers()
        _ = wakes.add { self.calls.append("a") }
        wakes.allDelivered()
        run(wakes.take(asking: false))
        _ = wakes.add { self.calls.append("b") }
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
    }

    func testALeftoverDeliveryNeverAnswersALaterUploadsWake() {
        var wakes = WakeHandlers()
        let first = wakes.add { self.calls.append("a") }
        wakes.expire(first)?()
        wakes.allDelivered()
        wakes.uploadStarted()
        _ = wakes.add { self.calls.append("b") }
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
    }

    func testAnUploadStartingKeepsADeliveryAHandlerWaitsOn() {
        var wakes = WakeHandlers()
        _ = wakes.add { self.calls.append("a") }
        wakes.allDelivered()
        wakes.uploadStarted()
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
    }

    func testTheFallbackAnswersAHandlerOnceOnlyIfItStillWaits() {
        var wakes = WakeHandlers()
        let first = wakes.add { self.calls.append("a") }
        wakes.expire(first)?()
        wakes.expire(first)?()
        wakes.allDelivered()
        run(wakes.take(asking: false))
        XCTAssertEqual(calls, ["a"])
        let second = wakes.add { self.calls.append("b") }
        wakes.allDelivered()
        run(wakes.take(asking: false))
        wakes.expire(second)?()
        XCTAssertEqual(calls, ["a", "b"])
    }
}

/// What an upload's end does, who may ask the last step, and what's shown.
final class PendingSendRulesTests: XCTestCase {
    private let started = SendClock.Stamp(wall: Date(timeIntervalSince1970: 1_000_000), monotonic: 5_000, boot: "b")
    private func record(_ phase: PendingSend.Phase = .uploading, desk: Int? = 7) -> PendingSend {
        PendingSend(handle: "dj", uploadId: "u", signInMark: "m", desk: desk, fileName: "f.wav", started: started, phase: phase)
    }
    private func at(_ seconds: TimeInterval) -> SendClock.Now {
        SendClock.Now(wall: started.wall, monotonic: started.monotonic + seconds, boot: "b")
    }

    func testAskedOnlyUnderItsOwnSignInAndDeskAndInTime() {
        XCTAssertTrue(record().mayBeAsked(mark: "m", desk: 7, now: at(60)))
        XCTAssertFalse(record().mayBeAsked(mark: "other", desk: 7, now: at(60)))
        XCTAssertFalse(record().mayBeAsked(mark: nil, desk: 7, now: at(60)))
        XCTAssertFalse(record().mayBeAsked(mark: "m", desk: nil, now: at(60)))
        XCTAssertFalse(record(desk: nil).mayBeAsked(mark: "m", desk: 7, now: at(60)))
        XCTAssertFalse(record().mayBeAsked(mark: "m", desk: 7, now: at(SendEntry.checkAgainWindow)))
    }

    func testTheUploadLimitLeavesTimeToAsk() {
        XCTAssertGreaterThan(SendUploadRules.uploadLimit, 60 * 60)
        XCTAssertLessThanOrEqual(SendUploadRules.uploadLimit + 15 * 60, SendEntry.checkAgainWindow)
    }

    func testAnUploadsEnd() {
        XCTAssertEqual(SendUploadRules.end(of: record(), task: "f.wav", ok: true), .ask)
        XCTAssertEqual(SendUploadRules.end(of: record(), task: "f.wav", ok: false), .refused)
        XCTAssertEqual(SendUploadRules.end(of: record(), task: "other.wav", ok: true), .ignore)
        XCTAssertEqual(SendUploadRules.end(of: nil, task: "f.wav", ok: true), .ignore)
    }

    func testALateEndOnlyDropsTheCopyAndSaysWhetherTheFileIsUp() {
        XCTAssertEqual(SendUploadRules.end(of: record(.unseen), task: "f.wav", ok: true), .late(uploaded: true))
        XCTAssertEqual(SendUploadRules.end(of: record(.unseen), task: "f.wav", ok: false), .late(uploaded: false))
        XCTAssertEqual(SendUploadRules.end(of: record(.open), task: "f.wav", ok: true), .late(uploaded: false))
        for phase: PendingSend.Phase in [.uploaded, .sent, .held, .refused] {
            XCTAssertEqual(SendUploadRules.end(of: record(phase), task: "f.wav", ok: true), .ignore)
        }
    }

    func testTheServersWordsAreKeptAsTheyCame() {
        XCTAssertEqual(PendingSend.words(in: .success(.held("checking"))), "checking")
        XCTAssertEqual(PendingSend.words(in: .failure(SendRefusal(status: 410, words: "too long"))), "too long")
        XCTAssertNil(PendingSend.words(in: .success(.sent(receipt: "r"))))
        XCTAssertNil(PendingSend.words(in: .failure(URLError(.timedOut))))
    }
}

/// What the Send screen shows after the upload.
final class SendScreenStateTests: XCTestCase {
    private let scope = SendScope(desk: 7, signIn: 1)
    private let expired = SendRefusal(status: 410, words: "This upload expired, so nothing was sent.")

    private func record(_ phase: PendingSend.Phase, id: String = "u") -> PendingSend {
        PendingSend(handle: "dj", uploadId: id, signInMark: "m", desk: 7, fileName: "f.wav", started: SendClock.stamp(), phase: phase)
    }

    /// A screen showing "not confirmed", and the ask it made.
    private func open(_ phase: PendingSend.Phase = .open) throws -> (SendScreenState, SendScreenState.Unconfirmed) {
        var state = SendScreenState()
        guard case .ask(let asked) = state.adopt(record(phase), words: nil, scope: scope) else {
            XCTFail("expected an ask"); throw CancellationError()
        }
        XCTAssertEqual(state.unconfirmed, asked)
        return (state, asked)
    }

    func testAnOpenSendIsAskedOnce() throws {
        var (state, asked) = try open(.unseen)
        XCTAssertFalse(asked.uploaded)
        XCTAssertEqual(state.adopt(record(.open), words: nil, scope: scope), .nothing)
        XCTAssertEqual(state.unconfirmed?.uploaded, true)
    }

    /// The record went (two hours): the notice stays until the person clears it, so the same file isn't offered again.
    func testTheNoticeOutlivesItsRecordOnTheSameDeskAndSignIn() throws {
        var (state, _) = try open()
        XCTAssertEqual(state.adopt(nil, words: nil, scope: scope), .nothing)
        XCTAssertNotNil(state.unconfirmed)
        XCTAssertEqual(state.adopt(nil, words: nil, scope: SendScope(desk: 7, signIn: 2)), .nothing)
        XCTAssertNil(state.unconfirmed)
    }

    func testTheNoticeCanBeCleared() throws {
        var (state, _) = try open()
        XCTAssertEqual(state.drop(), .clear)
        XCTAssertNil(state.unconfirmed)
        XCTAssertNil(state.problem)
    }

    func testARefusalShowsItsWordsAndOutlivesThePendingSend() {
        var state = SendScreenState()
        XCTAssertEqual(state.adopt(record(.refused), words: "Too long.", scope: scope), .refused)
        XCTAssertEqual(state.adopt(nil, words: nil, scope: scope), .nothing)
        XCTAssertEqual(state.problem, "Too long.")
        XCTAssertEqual(state.adopt(record(.refused), words: nil, scope: scope), .refused)
        XCTAssertEqual(state.problem, SendEntry.refusedEarlier)
    }

    func testAnArrivedTrackIsFinished() {
        var state = SendScreenState()
        XCTAssertEqual(state.adopt(record(.sent), words: nil, scope: scope), .finished(.sent(receipt: nil)))
        XCTAssertEqual(state.adopt(record(.held), words: "Checking.", scope: scope), .finished(.held("Checking.")))
        XCTAssertEqual(state.adopt(record(.held), words: nil, scope: scope), .finished(.held(SendEntry.heldEarlier)))
    }

    func testAnUploadUnderWayChangesNothing() {
        var state = SendScreenState()
        XCTAssertEqual(state.adopt(record(.uploading), words: nil, scope: scope), .nothing)
        XCTAssertEqual(state, SendScreenState())
    }

    func testOnlyARealAnswerEndsTheNotice() throws {
        var (state, asked) = try open()
        for error: Error in [URLError(.timedOut), CancellationError(), FloorTestError.signedOut, SendRefusal(status: 500, words: "x")] {
            XCTAssertEqual(state.answered(.failure(error), for: asked, scope: scope), .nothing, "\(error)")
            XCTAssertNotNil(state.unconfirmed)
            XCTAssertNil(state.problem)
        }
        XCTAssertEqual(state.answered(.failure(expired), for: asked, scope: scope), .refused)
        XCTAssertNil(state.unconfirmed)
        XCTAssertEqual(state.problem, expired.words)
    }

    /// The server refuses these before it looks for the track: they end it only on the first ask.
    func testARefusalBeforeTheLookUpEndsItOnlyOnTheFirstAsk() throws {
        for status in [403, 404] {
            let refusal = SendRefusal(status: status, words: "Not now.")
            XCTAssertEqual(PendingSend.phase(after: .failure(refusal)), .refused)
            XCTAssertEqual(PendingSend.words(in: .failure(refusal)), "Not now.")
            var (state, asked) = try open()
            XCTAssertEqual(state.answered(.failure(refusal), for: asked, scope: scope), .nothing)
            XCTAssertNotNil(state.unconfirmed)
            XCTAssertNil(state.problem)
        }
    }

    func testANewSendKeepsOnlyWhoItsFor() {
        var form = SendForm(to: "dj", fileName: "a.wav", size: 9, title: "A", artist: "B", genre: "House", mix_status: "raw",
                            release_status: "signed", ai_use: "none", play: "ok_to_play", message: "Hi")
        form.startOver(asksPlay: false)
        XCTAssertEqual(form, SendForm(to: "dj"))
        form.startOver(asksPlay: true)
        XCTAssertEqual(form, SendForm(to: "dj", play: "evaluation"))
    }

    private func note(_ phase: PendingSend.Phase) -> SendNote {
        SendNote(PendingSend(handle: "dj", uploadId: "u", signInMark: "m1", desk: nil, fileName: "a.wav",
                             started: SendClock.stamp(), phase: phase))!
    }

    func testANoteShowsItsResultOnce() {
        var state = SendScreenState()
        XCTAssertFalse(state.tellsResult)
        state.show(note(.open), scope: scope)
        XCTAssertEqual(state.earlier?.uploaded, true)
        XCTAssertTrue(state.notice && state.tellsResult)
        state.left()
        XCTAssertFalse(state.notice)
        state.show(note(.unseen), scope: scope)
        XCTAssertEqual(state.earlier?.uploaded, false)
        XCTAssertEqual(state.dropIfStale(scope: SendScope(desk: 9, signIn: 1)), .nothing)
        XCTAssertFalse(state.notice)
        state.show(note(.refused), scope: scope)
        XCTAssertEqual(state.problem, SendEntry.refusedEarlier)
        XCTAssertTrue(state.tellsResult)
        XCTAssertFalse(state.notice)
    }

    /// Another problem (a wrong file, say) isn't a send's result, and a refusal on screen keeps the server's words.
    func testANoteNeverHidesBehindAnotherProblemOrReplacesTheServersWords() {
        var state = SendScreenState()
        state.problem = SendEntry.wrongType
        XCTAssertFalse(state.tellsResult)
        state.show(note(.refused), scope: scope)
        XCTAssertEqual(state.problem, SendEntry.refusedEarlier)
        var refused = SendScreenState()
        XCTAssertEqual(refused.adopt(record(.refused), words: "Too long.", scope: scope), .refused)
        refused.show(note(.refused), scope: scope)
        XCTAssertEqual(refused.problem, "Too long.")
    }

    func testAReceiptFinishesIt() throws {
        var (state, asked) = try open()
        XCTAssertEqual(state.answered(.success(.sent(receipt: "r")), for: asked, scope: scope), .finished(.sent(receipt: "r")))
        XCTAssertNil(state.unconfirmed)
    }

    /// An answer for a send that's no longer shown never touches the one that is.
    func testALateAnswerForAnotherSendChangesNothing() throws {
        var (state, asked) = try open()
        _ = state.drop()
        _ = state.adopt(record(.open, id: "other"), words: nil, scope: scope)
        let before = state
        XCTAssertEqual(state.answered(.failure(expired), for: asked, scope: scope), .nothing)
        XCTAssertEqual(state.answered(.success(.sent(receipt: "r")), for: asked, scope: scope), .nothing)
        XCTAssertEqual(state, before)
    }

    func testAnotherDeskOrSignInDropsIt() throws {
        let elsewhere = SendScope(desk: nil, signIn: 1)
        var (state, asked) = try open()
        XCTAssertEqual(state.dropIfStale(scope: scope), .nothing)
        XCTAssertEqual(state.answered(.failure(expired), for: asked, scope: elsewhere), .clear)
        XCTAssertNil(state.problem)
        (state, _) = try open()
        XCTAssertEqual(state.dropIfStale(scope: elsewhere), .clear)
        XCTAssertNil(state.unconfirmed)
    }

    func testWhoHasIt() {
        XCTAssertEqual(SendEntry.whoHasIt("Kora"), "Kora")
        XCTAssertEqual(SendEntry.whoHasIt(" "), "They")
        XCTAssertEqual(SendEntry.whoHasIt(nil), "They")
    }
}
