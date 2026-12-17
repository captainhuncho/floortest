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
    /// Only the server's own words make it `.refused`; no answer, a cancel, or a sign-in that couldn't be read yet in the
    /// background leaves it `.open` for the Send screen to check again (Safety, 17 Dec).
    static func phase(after result: Result<SendOutcome, Error>) -> Phase {
        switch result {
        case .success(.sent): return .sent
        case .success(.held): return .held
        case .failure(FloorTestError.signedOut), .failure(FloorTestError.termsNeeded): return .open
        case .failure(let error):
            return SendEntry.afterUpload(error, sameScope: true) == .answer ? .refused : .open
        }
    }

    /// Whether Check again is still offered: under the window, by the uptime-safe clock.
    func canCheckAgain(now: SendClock.Now = SendClock.now()) -> Bool {
        guard let age = SendClock.elapsed(since: started, now: now) else { return false }
        return age < SendEntry.checkAgainWindow
    }
}

/// How long ago something started, without trusting the phone's clock alone (Safety, 17 Dec): on the same boot the time
/// since start comes from the uptime, which can't be moved; after a restart from the wall clock, and a clock moved
/// back counts as too old.
enum SendClock {
    struct Stamp: Codable, Equatable, Sendable {
        let wall: Date
        let uptime: TimeInterval
        let boot: TimeInterval
    }

    struct Now: Sendable {
        let wall: Date
        let uptime: TimeInterval
        let boot: TimeInterval
    }

    static func now() -> Now { Now(wall: Date(), uptime: ProcessInfo.processInfo.systemUptime, boot: bootTime()) }

    static func stamp(_ n: Now = now()) -> Stamp { Stamp(wall: n.wall, uptime: n.uptime, boot: n.boot) }

    /// Seconds since `stamp`, or nil when it can't be trusted (a clock moved back after a restart).
    static func elapsed(since stamp: Stamp, now n: Now = now()) -> TimeInterval? {
        if abs(n.boot - stamp.boot) < 2, n.uptime >= stamp.uptime { return n.uptime - stamp.uptime }
        let wall = n.wall.timeIntervalSince(stamp.wall)
        return wall >= 0 ? wall : nil
    }

    /// When this iPhone last started, in seconds since 1970 (kern.boottime).
    static func bootTime() -> TimeInterval {
        var boot = timeval()
        var size = MemoryLayout<timeval>.stride
        var name: [Int32] = [CTL_KERN, KERN_BOOTTIME]
        guard sysctl(&name, 2, &boot, &size, nil, 0) == 0 else { return 0 }
        return TimeInterval(boot.tv_sec) + TimeInterval(boot.tv_usec) / 1_000_000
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

    func save(_ pending: PendingSend) throws {
        lock.lock(); defer { lock.unlock() }
        guard loadLocked()?.uploadId == pending.uploadId else { return }
        try writeLocked(pending)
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

    /// The pending send if it still belongs here: the same sign-in and desk, and under two hours old. Anything else,
    /// and any stray file with no record, is deleted. Runs at launch, on every background wake and when Send opens.
    func sweep(mark: String?, desk: Int?, now: SendClock.Now = SendClock.now()) -> PendingSend? {
        lock.lock(); defer { lock.unlock() }
        guard let pending = loadLocked() else { wipeLocked(); return nil }
        let age = SendClock.elapsed(since: pending.started, now: now)
        guard let age, age < Self.maxAge, let mark, pending.signInMark == mark, pending.desk == desk else {
            wipeLocked()
            return nil
        }
        return pending
    }

    // MARK: Inside the lock

    private func loadLocked() -> PendingSend? {
        guard let data = try? Data(contentsOf: recordURL) else { return nil }
        return try? JSONDecoder().decode(PendingSend.self, from: data)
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
