import Foundation
import os

/// One send whose file is still going up, or is up but not confirmed, kept on this iPhone so it carries on while the app
/// is in the background or closed (board #493). It holds only what the last step needs: the link name, the upload id,
/// the sign-in and desk it started on, when it started and how far it got. Never a title, artist, email, sign-in or the
/// upload link (Safety, 17 Dec).
struct PendingSend: Codable, Equatable, Sendable {
    enum Phase: String, Codable, Sendable {
        /// The file is going up.
        case uploading
        /// The file is up; the last step hasn't answered yet.
        case uploaded
        /// The last step was asked and got no answer: the track may be on the desk (board #581).
        case open
        /// The upload isn't running and its end wasn't seen: only the server knows.
        case unseen
        /// The last step answered: on the desk.
        case sent
        /// The last step answered: arrived, being checked.
        case held
        /// The upload or the last step was refused: nothing was sent.
        case refused
    }

    let handle: String
    let uploadId: String
    /// The sign-in it started under (`SignInMark`): any other sign-in drops it.
    let signInMark: String
    /// The open team desk it started on, nil for the person's own desk.
    let desk: Int?
    /// The copy's random name in the folder: never the name the file had, which often carries the artist or title.
    let fileName: String
    let started: SendClock.Stamp
    var phase: Phase
    /// The Send screen has said it isn't confirmed, so it leaves no note when it goes. Nil counts as no.
    var shown: Bool?
}

/// What's left of a send that failed or was never confirmed, when its record goes before the Send screen could say so
/// (board #576). Nothing in it can finish or repeat a send, or says who it was for.
struct SendNote: Codable, Equatable, Sendable {
    enum Result: String, Codable, Sendable {
        case refused
        /// The file is up, but the last step wasn't confirmed.
        case uploaded
        /// The upload's end wasn't seen, or the upload was stopped.
        case unseen
    }

    let signInMark: String
    let desk: Int?
    let started: SendClock.Stamp
    let result: Result

    /// The note a record leaves: none once it was shown, or when the track arrived.
    init?(_ pending: PendingSend) {
        guard pending.shown != true else { return nil }
        switch pending.phase {
        case .refused: result = .refused
        case .open, .uploaded: result = .uploaded
        case .uploading, .unseen: result = .unseen
        case .sent, .held: return nil
        }
        signInMark = pending.signInMark
        desk = pending.desk
        started = pending.started
    }

    /// Kept only under its own sign-in, and while the clock can be trusted.
    func isCurrent(mark: String?, now: SendClock.Now) -> Bool {
        guard mark == signInMark, let age = SendClock.elapsed(since: started, now: now) else { return false }
        return age < PendingSendStore.noteMaxAge
    }
}

extension PendingSend {
    /// The phase after the one ask of the last step made when the upload ends (in the app, or on a background wake).
    /// Nothing was asked before it, so a 4xx with no words is a refusal too, not only the server's own words. Anything
    /// else leaves it `.open` for the Send screen to check again (Safety, 17 and 18 Dec).
    static func phase(after result: Result<SendOutcome, Error>) -> Phase {
        switch result {
        case .success(.sent): return .sent
        case .success(.held): return .held
        case .failure(let refusal as SendRefusal) where refusal.words == nil && refusal.status < 500: return .refused
        case .failure(let error):
            return SendEntry.afterUpload(error, sameScope: true, firstAsk: true) == .answer ? .refused : .open
        }
    }

    /// The server's own words in a real answer to that first ask, shown as they came; nil when it sent none.
    static func words(in result: Result<SendOutcome, Error>) -> String? {
        switch result {
        case .success(.held(let words)): return words
        case .failure(let refusal as SendRefusal) where !SendEntry.leavesItOpen(refusal, firstAsk: true): return refusal.words
        default: return nil
        }
    }

    /// Whether this send belongs to this sign-in and desk.
    func belongs(mark: String?, desk: Int?) -> Bool { mark == signInMark && desk == self.desk }

    /// Whether the last step may be asked now: only under the sign-in and on the desk it started on, and only while the
    /// server still knows the upload. Checked before every ask.
    func mayBeAsked(mark: String? = SignInMark.peek(), desk: Int? = DeskChoice.shared.current,
                    now: SendClock.Now = SendClock.now()) -> Bool {
        belongs(mark: mark, desk: desk) && canCheckAgain(now: now)
    }

    /// Whether Check again is still offered: under the window, by the uptime-safe clock.
    func canCheckAgain(now: SendClock.Now = SendClock.now()) -> Bool {
        guard let age = SendClock.elapsed(since: started, now: now) else { return false }
        return age < SendEntry.checkAgainWindow
    }
}

/// How long ago something started, without trusting the phone's clock alone (Safety, 17 Dec). On the same boot the time
/// comes from the monotonic clock, which counts sleep and can't be moved; the boot is told apart by its own id, which
/// changes at every restart. After a restart it comes from the wall clock, and a clock moved back counts as too old.
enum SendClock {
    struct Stamp: Codable, Equatable, Sendable {
        let wall: Date
        /// Seconds on the monotonic clock (counts sleep, starts again at every restart).
        let monotonic: TimeInterval
        /// This boot's id; empty when it couldn't be read.
        let boot: String
    }

    struct Now: Sendable {
        let wall: Date
        let monotonic: TimeInterval
        let boot: String
    }

    static func now() -> Now { Now(wall: Date(), monotonic: monotonicNow(), boot: bootID()) }

    static func stamp(_ n: Now = now()) -> Stamp { Stamp(wall: n.wall, monotonic: n.monotonic, boot: n.boot) }

    /// Seconds since `stamp`, or nil when it can't be trusted (a clock moved back after a restart).
    static func elapsed(since stamp: Stamp, now n: Now = now()) -> TimeInterval? {
        if !stamp.boot.isEmpty, n.boot == stamp.boot {
            return n.monotonic >= stamp.monotonic ? n.monotonic - stamp.monotonic : nil
        }
        let wall = n.wall.timeIntervalSince(stamp.wall)
        return wall >= 0 ? wall : nil
    }

    static func monotonicNow() -> TimeInterval { TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1_000_000_000 }

    /// The id of this boot (kern.bootsessionuuid), new at every restart; empty if it can't be read.
    static func bootID() -> String {
        var size = 0
        guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 0 else { return "" }
        var bytes = [CChar](repeating: 0, count: size)
        guard sysctlbyname("kern.bootsessionuuid", &bytes, &size, nil, 0) == 0 else { return "" }
        return String(decoding: bytes.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }
}

/// The decisions the background upload makes, kept apart from URLSession so they can be tested (Safety, 17 Dec).
enum SendUploadRules {
    /// The most time the upload gets. Its link only has to be valid when it starts (15 minutes); this leaves time to ask
    /// the last step inside the Check again window.
    static let uploadLimit: TimeInterval = 80 * 60

    /// How long after the background session reconnects before a missing upload counts as ended: iOS replays the
    /// uploads that finished while the app was closed only after the session is made again.
    static let replayWait: TimeInterval = 5

    /// Cancel an upload task unless it belongs to the send in progress (checked when the task list arrives, so a
    /// new send started meanwhile is never cancelled by an older cancel).
    static func cancels(task: String?, live: String?) -> Bool { live == nil || task != live }

    /// What a record becomes when its upload task is missing, or nil to leave it. Once iOS has had the chance to replay
    /// finished uploads, a record still "uploading" is "unseen": the Send screen asks the server, and only the server's
    /// answer says whether it was sent.
    static func phaseWhenMissing(_ phase: PendingSend.Phase, running: Bool, replayed: Bool) -> PendingSend.Phase? {
        phase == .uploading && !running && replayed ? .unseen : nil
    }

    /// What an upload's end does to the pending send.
    enum End: Equatable {
        /// Another send's, or one already settled.
        case ignore
        /// It ended after the Send screen started asking: the copy goes, and a file that did get there is "not confirmed".
        case late(uploaded: Bool)
        /// The upload itself failed, so the last step was never asked: nothing was sent.
        case refused
        /// The file is up: ask the last step.
        case ask
    }

    static func end(of pending: PendingSend?, task: String?, ok: Bool) -> End {
        guard let pending, pending.fileName == task else { return .ignore }
        switch pending.phase {
        case .uploading: return ok ? .ask : .refused
        case .unseen: return .late(uploaded: ok)
        case .open: return .late(uploaded: false)
        case .uploaded, .sent, .held, .refused: return .ignore
        }
    }

    /// Whether iOS has replayed: its "all events delivered" call came, or the session has been up long enough.
    static func replayed(eventsDelivered: Bool, sessionAge: TimeInterval) -> Bool {
        eventsDelivered || sessionAge >= replayWait
    }

    /// A record left "uploaded" with no ask running (the ask got no time, or the app ended mid-ask) is "not
    /// confirmed", so the Send screen asks again instead of waiting forever.
    static func settled(_ phase: PendingSend.Phase, asking: Bool) -> PendingSend.Phase {
        phase == .uploaded && !asking ? .open : phase
    }
}

/// iOS's completion handlers from background wakes: each is called exactly once, when iOS has delivered everything and
/// the last step isn't being asked, or after `fallback` seconds at the latest. The handler may come before or after
/// "everything delivered"; each delivery is used up by the handlers it answers.
struct WakeHandlers {
    /// iOS gives a wake about 30 seconds.
    static let fallback: TimeInterval = 20

    private var waiting: [(id: Int, handler: () -> Void)] = []
    private var nextID = 0
    private var delivered = false

    /// Keeps a handler, and answers the id its fallback uses.
    mutating func add(_ handler: @escaping () -> Void) -> Int {
        nextID += 1
        waiting.append((nextID, handler))
        return nextID
    }

    /// The fallback ran out: the handler if it's still waiting.
    mutating func expire(_ id: Int) -> (() -> Void)? {
        guard let at = waiting.firstIndex(where: { $0.id == id }) else { return nil }
        return waiting.remove(at: at).handler
    }

    mutating func allDelivered() { delivered = true }

    /// A new upload starts: a delivery left over from an earlier one never answers its wake.
    mutating func uploadStarted() { if waiting.isEmpty { delivered = false } }

    /// The handlers to call now; empty while there's still something to wait for.
    mutating func take(asking: Bool) -> [() -> Void] {
        guard delivered, !asking, !waiting.isEmpty else { return [] }
        defer { waiting = []; delivered = false }
        return waiting.map(\.handler)
    }
}

/// A random mark for the current sign-in, made the first time a send needs it and replaced when the sign-in ends. The app
/// keeps no account id, so a pending send is tied to this instead: from a sign-out on, nothing left behind matches it.
/// No mark at all means it was never made, or can't be read yet: never that someone signed out.
enum SignInMark {
    static let key = "pendingSend.signInMark"

    /// The mark, made now if there is none.
    static func current(_ defaults: UserDefaults = .standard) -> String {
        if let mark = defaults.string(forKey: key) { return mark }
        let mark = UUID().uuidString
        defaults.set(mark, forKey: key)
        return mark
    }

    /// The mark if there is one; never makes one.
    static func peek(_ defaults: UserDefaults = .standard) -> String? { defaults.string(forKey: key) }

    /// The sign-in ended: a new mark, so anything its wipe couldn't delete is another sign-in's at the next check.
    static func clear(_ defaults: UserDefaults = .standard) { defaults.set(UUID().uuidString, forKey: key) }
}

/// The folder that holds the one pending send: its record and its file copy, protected until the first unlock (so the
/// upload can finish in the background) and kept out of backups. Both are deleted on finish, failure, sign-out, account
/// deletion, a desk change, a new send, or once they are two hours old (the server's upload window). A result the Send
/// screen hasn't shown by then leaves a `SendNote`, until it's shown, a sign-out, a new send, or seven days.
final class PendingSendStore: @unchecked Sendable {
    static let maxAge: TimeInterval = 2 * 60 * 60
    static let noteMaxAge: TimeInterval = 7 * 24 * 60 * 60
    static let recordName = "send.json"
    static let noteName = "note.json"

    let folder: URL
    private let fm = FileManager.default
    private let lock = NSLock()

    init(folder: URL = PendingSendStore.defaultFolder) { self.folder = folder }

    static var defaultFolder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("PendingSend", isDirectory: true)
    }

    private var recordURL: URL { folder.appendingPathComponent(Self.recordName) }
    private var noteURL: URL { folder.appendingPathComponent(Self.noteName) }

    func fileURL(_ pending: PendingSend) -> URL { folder.appendingPathComponent(pending.fileName) }

    /// Starts a new pending send: anything older goes first, then the file is copied in under a random name.
    func begin(copying file: URL, handle: String, uploadId: String, signInMark: String, desk: Int?,
               started: SendClock.Stamp = SendClock.stamp()) throws -> PendingSend {
        lock.lock(); defer { lock.unlock() }
        wipeLocked()
        try makeFolder()
        let ext = file.pathExtension.lowercased()
        let name = UUID().uuidString + (ext.isEmpty ? "" : ".\(ext)")
        let copy = folder.appendingPathComponent(name)
        try fm.copyItem(at: file, to: copy)
        try protect(copy)
        let pending = PendingSend(handle: handle, uploadId: uploadId, signInMark: signInMark, desk: desk,
                                  fileName: name, started: started, phase: .uploading)
        try writeLocked(pending)
        return pending
    }

    func load() -> PendingSend? {
        lock.lock(); defer { lock.unlock() }
        return loadLocked()
    }

    /// Keeps the send's new phase, unless it has been cleared or replaced. Answers the pending send from now on: the one
    /// given even when it couldn't be written, so what's shown never falls back.
    @discardableResult
    func save(_ pending: PendingSend) -> PendingSend? {
        lock.lock(); defer { lock.unlock() }
        switch readLocked() {
        case .none: return nil
        case .unreadable: return pending
        case .kept(let saved):
            guard saved.uploadId == pending.uploadId else { return saved }
            try? writeLocked(pending)
            return pending
        }
    }

    /// The file is up (or refused): the copy isn't needed any more.
    func dropFile(_ pending: PendingSend) {
        lock.lock(); defer { lock.unlock() }
        remove(fileURL(pending))
    }

    /// Deletes everything in the folder.
    func wipe() {
        lock.lock(); defer { lock.unlock() }
        wipeLocked()
    }

    /// The pending send is finished with: its record and copy go. A note of an earlier one stays.
    func wipeSend() {
        lock.lock(); defer { lock.unlock() }
        wipeLocked(keepingNote: true)
    }

    /// The pending send goes before its result was shown: it leaves a note, if it's this sign-in's. `latest` is the one
    /// in memory, which can be newer than the saved one.
    func forget(_ latest: PendingSend? = nil, mark: String?, now: SendClock.Now = SendClock.now()) {
        lock.lock(); defer { lock.unlock() }
        guard case .kept(let saved) = readLocked() else { return wipeLocked(keepingNote: true) }
        forgetLocked(newer(latest, saved), mark: mark, now: now)
    }

    /// The track arrived, or is being checked: a note this same send left would say it wasn't confirmed, so it goes.
    /// Another send's note stays.
    func arrived(_ send: PendingSend) {
        lock.lock(); defer { lock.unlock() }
        guard case .kept(let note) = read(SendNote.self, at: noteURL), note.started == send.started else { return }
        remove(noteURL)
    }

    /// Nothing was sent: the record and copy go, and a note stays until the Send screen has told it (`told`), whoever is
    /// looking now. "Not confirmed" may have been told before, but not this. Another send's record is left alone, and so
    /// is the note of one that started since. A record that can't be read may be another send's, so nothing changes.
    func refused(_ send: PendingSend, mark: String?, now: SendClock.Now = SendClock.now()) {
        lock.lock(); defer { lock.unlock() }
        switch readLocked() {
        case .unreadable: return
        case .kept(let saved):
            if saved.uploadId != send.uploadId { return }
        case .none:
            // A new send deletes any older note, so one from another start is a newer send's.
            if case .kept(let note) = read(SendNote.self, at: noteURL), note.started != send.started,
               note.isCurrent(mark: mark, now: now) { return }
        }
        var refused = send
        refused.phase = .refused
        refused.shown = nil
        forgetLocked(refused, mark: mark, now: now)
    }

    /// The Send screen has told how the send stands: no note says it again, and an unconfirmed one leaves none when it
    /// goes. Answers the pending send from now on.
    func told(_ latest: PendingSend?) -> PendingSend? {
        lock.lock()
        remove(noteURL)
        lock.unlock()
        guard var current = latest, current.phase == .open || current.phase == .unseen, current.shown != true else { return latest }
        current.shown = true
        return save(current)
    }

    /// The note to show now: this sign-in's, on the desk it belongs to.
    func note(mark: String?, desk: Int?, now: SendClock.Now = SendClock.now()) -> SendNote? {
        lock.lock(); defer { lock.unlock() }
        guard case .kept(let note) = read(SendNote.self, at: noteURL), note.isCurrent(mark: mark, now: now),
              note.desk == desk else { return nil }
        return note
    }

    /// What one of the folder's files holds.
    enum Saved<Value: Equatable>: Equatable {
        case none
        case kept(Value)
        /// It's there, but it can't be read or checked right now: it's left alone.
        case unreadable
    }

    typealias Check = Saved<PendingSend>

    /// Keeps the pending send if it still belongs here: the same sign-in and desk, and under two hours old. Anything
    /// else, and any stray file with no record, is deleted; a result not shown yet leaves a note. `latest` is the one in
    /// memory. With no sign-in mark to compare (it can't be read yet), a send is left alone for its two hours; then it
    /// goes too, and its note waits under its own mark. Runs at launch, on every background wake and when Send opens.
    func check(mark: String?, desk: Int?, latest: PendingSend? = nil, now: SendClock.Now = SendClock.now()) -> Check {
        lock.lock(); defer { lock.unlock() }
        let found = readLocked()
        switch found {
        case .unreadable:
            return .unreadable
        case .none:
            dropOldNoteLocked(mark: mark, now: now)
            wipeLocked(keepingNote: true)
            return .none
        case .kept(let pending):
            if let age = SendClock.elapsed(since: pending.started, now: now), age < Self.maxAge {
                if mark == nil { return .unreadable }
                if pending.belongs(mark: mark, desk: desk) { return found }
            }
            forgetLocked(newer(latest, pending), mark: mark ?? pending.signInMark, now: now)
            return .none
        }
    }

    /// `check`, for callers that only need the pending send.
    func sweep(mark: String?, desk: Int?, now: SendClock.Now = SendClock.now()) -> PendingSend? {
        guard case .kept(let pending) = check(mark: mark, desk: desk, now: now) else { return nil }
        return pending
    }

    // MARK: Inside the lock

    private func loadLocked() -> PendingSend? {
        guard case .kept(let pending) = readLocked() else { return nil }
        return pending
    }

    private func readLocked() -> Check { read(PendingSend.self, at: recordURL) }

    /// No file and a broken one are both `.none`; a file the phone won't open right now is `.unreadable`.
    private func read<Value: Decodable>(_ type: Value.Type, at url: URL) -> Saved<Value> {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
            return .none
        } catch {
            return .unreadable
        }
        return (try? JSONDecoder().decode(type, from: data)).map(Saved.kept) ?? .none
    }

    private func writeLocked(_ pending: PendingSend) throws { try write(pending, to: recordURL) }

    private func write<Value: Encodable>(_ value: Value, to url: URL) throws {
        try makeFolder()
        let data = try JSONEncoder().encode(value)
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: .atomic)
        #endif
        try protect(url)
    }

    private func wipeLocked(keepingNote: Bool = false) {
        let items: [URL]
        do {
            items = try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        } catch CocoaError.fileReadNoSuchFile {
            return
        } catch {
            return Self.logFailure()
        }
        for item in items where !(keepingNote && item.lastPathComponent == Self.noteName) { remove(item) }
    }

    /// The one in memory when it's the same send, else the saved one.
    private func newer(_ latest: PendingSend?, _ saved: PendingSend) -> PendingSend {
        latest.flatMap { $0.uploadId == saved.uploadId ? $0 : nil } ?? saved
    }

    /// The note is written first, then the record and copy go, even if it couldn't be written.
    private func forgetLocked(_ pending: PendingSend, mark: String?, now: SendClock.Now) {
        dropOldNoteLocked(mark: mark, now: now)
        if let note = SendNote(pending), note.isCurrent(mark: mark, now: now) {
            do { try write(note, to: noteURL) } catch { Self.logFailure() }
        }
        wipeLocked(keepingNote: true)
    }

    private func remove(_ url: URL) {
        do {
            try fm.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            return
        } catch {
            Self.logFailure()
        }
    }

    /// Never says which send, who, or the error's own words (they carry a path).
    private static func logFailure() {
        os_log("A send's files couldn't be saved or deleted", log: OSLog(subsystem: "floortest", category: "send"), type: .error)
    }

    private func dropOldNoteLocked(mark: String?, now: SendClock.Now) {
        guard mark != nil else { return }
        switch read(SendNote.self, at: noteURL) {
        case .unreadable: return
        case .kept(let note) where note.isCurrent(mark: mark, now: now): return
        case .none, .kept: remove(noteURL)
        }
    }

    private func makeFolder() throws {
        if !fm.fileExists(atPath: folder.path) {
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        try protect(folder)
    }

    /// The same protection class and backup exclusion on the folder, the file and the record.
    private func protect(_ url: URL) throws {
        #if os(iOS)
        try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var target = url
        try target.setResourceValues(values)
    }
}

/// What the Send screen shows about a send after its upload, kept apart from the view so it can be tested.
struct SendScreenState: Equatable {
    /// The file may have arrived, but the last step wasn't confirmed (board #581).
    struct Unconfirmed: Equatable {
        let record: PendingSend
        let scope: SendScope
        /// Whether the file is known to be in storage, for the words.
        var uploaded: Bool

        /// By the clock that can't be moved back: Check again stops after the window.
        var canCheckAgain: Bool { record.canCheckAgain() }
        /// Checked before every ask: still this sign-in and desk, and the server still knows the upload.
        var keepGoing: Bool { SendScope.current == scope && record.mayBeAsked() }
    }

    /// What the view does next.
    enum Next: Equatable {
        case nothing
        /// The pending send is finished with.
        case clear
        /// Nothing was sent, and `problem` says so: the pending send is finished with, and leaves a note until it's told.
        case refused
        case finished(SendOutcome)
        /// Ask the last step again a few times.
        case ask(Unconfirmed)
    }

    /// A note shown from a send whose record has gone.
    struct Earlier: Equatable {
        let uploaded: Bool
        let scope: SendScope
    }

    var problem: String? { didSet { if problem != refusal { refusal = nil } } }
    var checking = false
    private(set) var unconfirmed: Unconfirmed?
    private(set) var earlier: Earlier?
    /// The problem a refused send set, to tell it from any other.
    private var refusal: String?
    /// Counts the results, so each is told once (`SendTelling`).
    private var count = 0

    /// The "not confirmed" notice is up: nothing can be sent until it's answered.
    var notice: Bool { unconfirmed != nil || earlier != nil }
    /// The number of the result on screen: how a send ended, or that it isn't confirmed. Nil when there's none.
    var result: Int? { notice || refusal != nil ? count : nil }

    /// A note from an earlier send. A refusal already on screen keeps its own words.
    mutating func show(_ note: SendNote, scope: SendScope = .current) {
        guard result == nil else { return }
        switch note.result {
        case .refused: refuse(SendEntry.refusedEarlier)
        case .uploaded, .unseen:
            count += 1
            earlier = Earlier(uploaded: note.result == .uploaded, scope: scope)
        }
    }

    /// The person left Send: a note or a refusal that has been told isn't there when they come back.
    mutating func left(told: Bool) {
        guard told else { return }
        earlier = nil
        if refusal != nil { problem = nil }
    }

    private mutating func refuse(_ words: String) {
        count += 1
        unconfirmed = nil
        refusal = words
        problem = words
    }

    /// The pending send moved on, or went. `words`: the server's own, if they're still in memory. A notice outlives its
    /// record (two hours) on the same desk and sign-in, so the same file isn't offered for sending again.
    mutating func adopt(_ record: PendingSend?, words: String?, scope: SendScope = .current) -> Next {
        guard let record else {
            if unconfirmed?.scope != scope { unconfirmed = nil }
            return .nothing
        }
        switch record.phase {
        case .uploading, .uploaded:
            return .nothing
        case .sent:
            unconfirmed = nil
            return .finished(.sent(receipt: nil))
        case .held:
            unconfirmed = nil
            return .finished(.held(words ?? SendEntry.heldEarlier))
        case .refused:
            refuse(words ?? SendEntry.refusedEarlier)
            return .refused
        case .open, .unseen:
            let uploaded = record.phase == .open
            if unconfirmed?.record.uploadId == record.uploadId {
                unconfirmed?.uploaded = uploaded
                return .nothing
            }
            let pending = Unconfirmed(record: record, scope: scope, uploaded: uploaded)
            count += 1
            unconfirmed = pending
            return .ask(pending)
        }
    }

    /// An ask again came back. A cancel or an open answer stays "not confirmed"; another desk or sign-in drops the
    /// notice; only the server's own words say nothing was sent. An answer for a send no longer shown changes nothing.
    mutating func answered(_ result: Result<SendOutcome, Error>, for asked: Unconfirmed, scope: SendScope = .current) -> Next {
        guard unconfirmed?.record.uploadId == asked.record.uploadId else { return .nothing }
        switch result {
        case .success(let outcome):
            unconfirmed = nil
            return .finished(outcome)
        case .failure(let error):
            switch SendEntry.afterUpload(error, sameScope: scope == asked.scope) {
            case .cancelled, .open:
                return .nothing
            case .stale:
                return drop()
            case .answer:
                refuse((error as? SendRefusal)?.words ?? FloorTestError.noWords)
                return .refused
            }
        }
    }

    /// The notice belongs to the desk and sign-in the send started on; anywhere else it goes, with nothing claimed.
    mutating func dropIfStale(scope: SendScope = .current) -> Next {
        if earlier?.scope != scope { earlier = nil }
        guard let unconfirmed, unconfirmed.scope != scope else { return .nothing }
        return drop()
    }

    /// The notice goes, with nothing claimed.
    mutating func drop() -> Next {
        unconfirmed = nil
        earlier = nil
        return .clear
    }
}

/// When the Send screen's words about a send count as told (board #576): only while the screen can really be seen, and
/// only once it has been for a moment. `look`, then `settled` after `settle`, then `stayed` after the rest of `dwell`.
/// Kept apart from the view so it can be tested.
struct SendTelling: Equatable {
    /// How long a result has to be on screen: sliding past the tab doesn't use up its one telling.
    static let dwell: TimeInterval = 1
    /// How long before it scrolls and speaks: the new lines are on the page by then, and the words are the ones that stay
    /// (an automatic ask again starts at once, and changes them).
    static let settle: TimeInterval = 0.3

    /// What to do for a result that can be seen and hasn't been told.
    struct Step: Equatable {
        let result: Int
        /// The first time it's seen: its words come into view.
        let scrolls: Bool
        /// VoiceOver hears it, again after a break if it left the screen too soon to count.
        let speaks: Bool
    }

    /// The Send screen is the one showing.
    var onScreen = false
    /// The app is in front. Kept here from the change itself: a view still reads the old scene phase while it handles one.
    var active = false
    /// The full-screen player is open over it: an overlay, so the screen underneath never hears that it's covered.
    var playerOpen = false
    /// Search is open over it, full screen: the screen underneath never hears of that either.
    var searchOpen = false
    /// The file picker is open over it, the same way.
    var picking = false
    private var scrolled: Int?
    private var spoken: Int?
    private var told: Int?

    /// Something full screen is over Send that it doesn't hear of by itself. A new one belongs here.
    var somethingOver: Bool { playerOpen || searchOpen || picking }

    func canBeSeen(covered: Bool) -> Bool { onScreen && active && !somethingOver && !covered }

    /// Something changed: the screen, the app, the player, the lock or the result. The result to tell now, if any.
    mutating func look(at result: Int?, covered: Bool) -> Int? {
        guard canBeSeen(covered: covered) else {
            spoken = nil
            return nil
        }
        return result == told ? nil : result
    }

    /// After `settle`: what to do for it, or nil when it has gone or can't be seen any more.
    mutating func settled(on looked: Int, result: Int?, covered: Bool) -> Step? {
        guard canBeSeen(covered: covered), let result, result == looked, result != told else { return nil }
        defer { scrolled = result; spoken = result }
        return Step(result: result, scrolls: scrolled != result, speaks: spoken != result)
    }

    /// After `dwell`: whether `step` has been told now, which needs it to be there still, and seen.
    mutating func stayed(on step: Step, result: Int?, covered: Bool) -> Bool {
        guard canBeSeen(covered: covered), result == step.result else { return false }
        told = step.result
        return true
    }

    /// The person moved on from it (Send again, Send another, See your sends, another file).
    mutating func acted(on result: Int) { told = result }

    /// VoiceOver has heard it, now or on an earlier look, so a change to its words is worth saying.
    func hasSpoken(_ result: Int?) -> Bool { result != nil && (result == spoken || result == told) }

    func hasTold(_ result: Int?) -> Bool { result != nil && result == told }
}
