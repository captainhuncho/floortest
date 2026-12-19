import Foundation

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

/// A random mark for the current sign-in, made the first time a send needs it and wiped when the sign-in ends. The app
/// keeps no account id, so a pending send is tied to this instead: after a sign-out, the next sign-in (the same person
/// or another) never matches it.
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

    static func clear(_ defaults: UserDefaults = .standard) { defaults.removeObject(forKey: key) }
}

/// The folder that holds the one pending send: its record and its file copy, protected until the first unlock (so the
/// upload can finish in the background) and kept out of backups. Everything in it is deleted on finish, failure,
/// sign-out, account deletion, a desk change, a new send, or once it is two hours old (the server's upload window).
final class PendingSendStore: @unchecked Sendable {
    static let maxAge: TimeInterval = 2 * 60 * 60
    static let recordName = "send.json"

    let folder: URL
    private let fm = FileManager.default
    private let lock = NSLock()

    init(folder: URL = PendingSendStore.defaultFolder) { self.folder = folder }

    static var defaultFolder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("PendingSend", isDirectory: true)
    }

    private var recordURL: URL { folder.appendingPathComponent(Self.recordName) }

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
        try? fm.removeItem(at: fileURL(pending))
    }

    /// Deletes everything in the folder.
    func wipe() {
        lock.lock(); defer { lock.unlock() }
        wipeLocked()
    }

    /// What the folder holds after a check.
    enum Check: Equatable {
        case none
        case kept(PendingSend)
        /// There's a record, but it can't be read right now: it's left alone.
        case unreadable
    }

    /// Keeps the pending send if it still belongs here: the same sign-in and desk, and under two hours old. Anything
    /// else, and any stray file with no record, is deleted. Runs at launch, on every background wake and when Send opens.
    func check(mark: String?, desk: Int?, now: SendClock.Now = SendClock.now()) -> Check {
        lock.lock(); defer { lock.unlock() }
        let found = readLocked()
        if found == .unreadable { return .unreadable }
        guard case .kept(let pending) = found, let age = SendClock.elapsed(since: pending.started, now: now),
              age < Self.maxAge, pending.belongs(mark: mark, desk: desk) else {
            wipeLocked()
            return .none
        }
        return found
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

    /// No record and a broken one are both `.none`; a record the phone won't open right now is `.unreadable`.
    private func readLocked() -> Check {
        let data: Data
        do {
            data = try Data(contentsOf: recordURL)
        } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
            return .none
        } catch {
            return .unreadable
        }
        return (try? JSONDecoder().decode(PendingSend.self, from: data)).map(Check.kept) ?? .none
    }

    private func writeLocked(_ pending: PendingSend) throws {
        try makeFolder()
        let data = try JSONEncoder().encode(pending)
        #if os(iOS)
        try data.write(to: recordURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: recordURL, options: .atomic)
        #endif
        try protect(recordURL)
    }

    private func wipeLocked() {
        guard let items = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else { return }
        for item in items { try? fm.removeItem(at: item) }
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
        case finished(SendOutcome)
        /// Ask the last step again a few times.
        case ask(Unconfirmed)
    }

    var problem: String?
    var checking = false
    private(set) var unconfirmed: Unconfirmed?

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
            unconfirmed = nil
            problem = words ?? SendEntry.refusedEarlier
            return .clear
        case .open, .unseen:
            let uploaded = record.phase == .open
            if unconfirmed?.record.uploadId == record.uploadId {
                unconfirmed?.uploaded = uploaded
                return .nothing
            }
            let pending = Unconfirmed(record: record, scope: scope, uploaded: uploaded)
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
                unconfirmed = nil
                problem = (error as? SendRefusal)?.words ?? FloorTestError.noWords
                return .clear
            }
        }
    }

    /// The notice belongs to the desk and sign-in the send started on; anywhere else it goes, with nothing claimed.
    mutating func dropIfStale(scope: SendScope = .current) -> Next {
        guard let unconfirmed, unconfirmed.scope != scope else { return .nothing }
        return drop()
    }

    /// The notice goes, with nothing claimed.
    mutating func drop() -> Next {
        unconfirmed = nil
        return .clear
    }
}
