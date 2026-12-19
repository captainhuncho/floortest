import Foundation

/// Sends the file on a background upload session, so it keeps going when the app leaves the screen or is closed
/// (board #493 step B). When the upload ends, in the app or on a background wake, the last step is asked once; any ask
/// again happens only on the Send screen. Holds the one pending send (`PendingSendStore`).
@MainActor
final class SendUploads: ObservableObject {
    static let shared = SendUploads()
    static let identifier = "app.floortest.native.send"

    @Published private(set) var pending: PendingSend?
    @Published private(set) var progress: Double?

    /// The last step, asked through the session's sign-in (set by SessionStore). Nil before it exists: the send then
    /// stays "not confirmed" for the Send screen.
    var ask: ((PendingSend) async throws -> SendOutcome)?

    /// What to say about the pending send's answer: the server's own words, or that the upload failed. In memory only,
    /// so it's gone after a relaunch. Always set before `pending` moves on.
    private(set) var words: String?

    let store: PendingSendStore
    private let delegate = SendUploadDelegate()
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        configuration.isDiscretionary = false
        configuration.sessionSendsLaunchEvents = true
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForResource = SendUploadRules.uploadLimit
        return URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }()

    /// iOS's completion handlers from background wakes, called once the work of that wake is done.
    private var wakes = WakeHandlers()
    /// The uploads whose last step is being asked now.
    private var asking: Set<String> = []
    /// When the background session was made this launch, and whether iOS has said it delivered everything since.
    private var sessionMade: TimeInterval?
    private var eventsDelivered = false

    init(store: PendingSendStore = PendingSendStore()) {
        self.store = store
        SignInEnded.register(self) { [weak self] in self?.signInEnded() }
    }

    /// At launch and on every wake: anything that isn't this sign-in's and desk's, or is two hours old, goes.
    /// Touching the session here reconnects it, so iOS can deliver what happened while the app was closed.
    func sweep() {
        connect()
        switch store.check(mark: SignInMark.peek(), desk: DeskChoice.shared.current, latest: pending) {
        case .unreadable:
            return
        case .none:
            words = nil
            pending = nil
            cancelUploads()
        case .kept(let saved):
            // The phase in memory is never older than the saved one (a save can fail).
            let current = pending.flatMap { $0.uploadId == saved.uploadId ? $0 : nil } ?? saved
            let phase = SendUploadRules.settled(current.phase, asking: asking.contains(current.uploadId))
            if phase != current.phase { set(current, phase) } else if pending != current { pending = current }
        }
    }

    /// Starts the upload of a copy of `file` to the storage link. The link stays only in the upload request.
    func start(file: URL, handle: String, uploadId: String, target: UploadStart.Target, baseURL: URL?) throws {
        guard let url = URL(string: target.url, relativeTo: baseURL)?.absoluteURL, url.scheme == "https" else {
            throw FloorTestError.unsupportedResponse
        }
        let record = try store.begin(copying: file, handle: handle, uploadId: uploadId,
                                     signInMark: SignInMark.current(), desk: DeskChoice.shared.current)
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        for (name, value) in target.headers where name.lowercased() != "authorization" {
            request.setValue(value, forHTTPHeaderField: name)
        }
        progress = 0
        words = nil
        wakes.uploadStarted()
        pending = record
        connect()
        let task = session.uploadTask(with: request, fromFile: store.fileURL(record))
        // The copy's random name ties the task to its record, so an older task can't end this one, and the cancel
        // of older tasks (decided once the list arrives, against the send in progress) never reaches it.
        task.taskDescription = record.fileName
        task.resume()
        cancelUploads()
    }

    /// When Send opens (never during a wake): a record still "uploading" with no upload running (the app was closed from
    /// the app switcher, which ends background uploads) is "unseen", and the Send screen asks the server.
    /// Checked only after iOS has had the chance to replay uploads that finished while the app was closed.
    func endOrphan() {
        guard let current = pending, current.phase == .uploading else { return }
        connect()
        let age = SendClock.monotonicNow() - (sessionMade ?? SendClock.monotonicNow())
        let wait = eventsDelivered ? 0 : max(0, SendUploadRules.replayWait - age)
        Task { @MainActor [weak self] in
            if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
            self?.checkOrphan(current)
        }
    }

    private func checkOrphan(_ current: PendingSend) {
        guard pending?.fileName == current.fileName else { return }
        session.getAllTasks { tasks in
            let running = tasks.contains {
                $0.taskDescription == current.fileName && ($0.state == .running || $0.state == .suspended)
            }
            Task { @MainActor in SendUploads.shared.orphaned(current, running: running) }
        }
    }

    private func orphaned(_ current: PendingSend, running: Bool) {
        let age = SendClock.monotonicNow() - (sessionMade ?? SendClock.monotonicNow())
        let replayed = SendUploadRules.replayed(eventsDelivered: eventsDelivered, sessionAge: age)
        guard pending?.fileName == current.fileName, let phase = pending?.phase,
              let next = SendUploadRules.phaseWhenMissing(phase, running: running, replayed: replayed) else { return }
        // The copy stays until the server answers or the upload's end arrives late.
        progress = nil
        set(current, next)
    }

    /// The Send screen has shown the result: the pending send is finished with.
    func clear() {
        store.wipeSend()
        gone()
    }

    /// The track arrived, or is being checked. Any note left by now is this same send's (starting one wipes the rest), and
    /// it would say the track wasn't confirmed, so it goes too.
    func finished() {
        store.wipe()
        gone()
    }

    /// Nothing was sent, but the Send screen couldn't show it yet (the app is in the background, say): a note stays.
    func clearUnseenRefusal() {
        var refused = pending
        refused?.phase = .refused
        refused?.shown = nil // "not confirmed" may have been shown, but not this
        store.forget(refused, mark: SignInMark.peek())
        gone()
    }

    /// Another desk opened: nothing started on the old one goes anywhere. A result not shown yet leaves a note there.
    func deskChanged() {
        store.forget(pending, mark: SignInMark.peek())
        gone()
    }

    private func gone() {
        words = nil
        pending = nil
        progress = nil
        cancelUploads()
    }

    /// A note for the Send screen on this desk, if an earlier send left one.
    func note() -> SendNote? { store.note(mark: SignInMark.peek(), desk: DeskChoice.shared.current) }

    /// The Send screen has said how the send stands: it isn't said again from a note.
    func markShown() {
        store.dropNote()
        guard var current = pending, current.phase == .open || current.phase == .unseen, current.shown != true else { return }
        current.shown = true
        pending = store.save(current)
    }

    /// iOS's handler for a wake: called once, when the work is done or after the fallback, whatever order things come in.
    func setWakeDone(_ handler: @escaping () -> Void) {
        let id = wakes.add(handler)
        finishWake()
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(WakeHandlers.fallback * 1_000_000_000))
            self?.wakes.expire(id)?()
        }
    }

    // MARK: From the session's delegate

    fileprivate func progressed(_ value: Double) {
        guard pending?.phase == .uploading else { return }
        progress = value
    }

    fileprivate func uploadEnded(ok: Bool, task name: String?) async {
        defer { finishWake() }
        sweep()
        guard let current = pending else { return }
        switch SendUploadRules.end(of: current, task: name, ok: ok) {
        case .ignore:
            return
        case .late(let uploaded):
            store.dropFile(current)
            if uploaded { set(current, .open) }
        case .refused:
            store.dropFile(current)
            progress = nil
            set(current, .refused, words: SendEntry.uploadFailed)
        case .ask:
            store.dropFile(current)
            progress = nil
            asking.insert(current.uploadId)
            set(current, .uploaded)
            // One ask, inside an ask for time; a cancel (the time ran out) leaves it "not confirmed".
            await BackgroundWork.run("Send last step") { [weak self] in await self?.askOnce(current) }?.value
            asking.remove(current.uploadId)
            // No time was given, or it ran out before an answer: "not confirmed", for the Send screen to ask again.
            if let now = pending, now.uploadId == current.uploadId, now.phase == .uploaded { set(now, .open) }
        }
    }

    fileprivate func eventsDone() {
        wakes.allDelivered()
        eventsDelivered = true
        finishWake()
    }

    // MARK: Inside

    private func askOnce(_ current: PendingSend) async {
        guard let ask else { return set(current, .open) }
        let result: Result<SendOutcome, Error>
        do { result = .success(try await ask(current)) } catch { result = .failure(error) }
        // The sign-in or desk may have changed while it was asked: then it's dropped, whatever came back.
        sweep()
        guard pending?.uploadId == current.uploadId else { return }
        set(current, PendingSend.phase(after: result), words: PendingSend.words(in: result))
    }

    private func set(_ current: PendingSend, _ phase: PendingSend.Phase, words said: String? = nil) {
        var next = current
        next.phase = phase
        words = said
        pending = store.save(next)
    }

    private func finishWake() {
        wakes.take(asking: !asking.isEmpty).forEach { $0() }
    }

    /// Makes the background session if this launch hasn't yet, which reconnects it to uploads iOS kept going.
    private func connect() {
        _ = session
        if sessionMade == nil { sessionMade = SendClock.monotonicNow() }
    }

    /// Cancels every upload task that isn't the send in progress, decided when the list arrives.
    private func cancelUploads() {
        connect()
        session.getAllTasks { tasks in
            Task { @MainActor in
                let live = SendUploads.shared.pending?.fileName
                tasks.filter { SendUploadRules.cancels(task: $0.taskDescription, live: live) }.forEach { $0.cancel() }
            }
        }
    }

    private func signInEnded() {
        store.wipe()
        gone()
        SignInMark.clear()
    }
}

/// The background session's delegate: it runs off the main thread and hands each event to `SendUploads`.
private final class SendUploadDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let value = totalBytesExpectedToSend > 0 ? Double(totalBytesSent) / Double(totalBytesExpectedToSend) : 0
        Task { @MainActor in SendUploads.shared.progressed(value) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        let ok = error == nil && (200..<300).contains(status)
        let name = task.taskDescription
        Task { @MainActor in await SendUploads.shared.uploadEnded(ok: ok, task: name) }
    }

    /// The storage link never redirects; a redirect is refused rather than followed.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in SendUploads.shared.eventsDone() }
    }
}
