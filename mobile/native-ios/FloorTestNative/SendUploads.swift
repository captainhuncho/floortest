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
    var ask: ((_ handle: String, _ uploadId: String) async throws -> SendOutcome)?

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
        // The upload link lasts 15 minutes; past that the upload can't succeed.
        configuration.timeoutIntervalForResource = 15 * 60
        return URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    }()

    /// iOS's completion handler from a background wake, called once the work of that wake is done.
    private var wakeDone: (() -> Void)?
    private var eventsFinished = false
    private var completing = false

    init(store: PendingSendStore = PendingSendStore()) {
        self.store = store
        SignInEnded.register(self) { [weak self] in self?.signInEnded() }
    }

    /// At launch and on every wake: anything that isn't this sign-in's and desk's, or is two hours old, goes.
    /// Touching the session here reconnects it, so iOS can deliver what happened while the app was closed.
    func sweep() {
        _ = session
        pending = store.sweep(mark: SignInMark.peek(), desk: DeskChoice.shared.current)
        if pending == nil { cancelUploads() }
    }

    /// Starts the upload of a copy of `file` to the storage link. The link stays only in the upload request.
    func start(file: URL, handle: String, uploadId: String, target: UploadStart.Target, baseURL: URL?) throws {
        guard let url = URL(string: target.url, relativeTo: baseURL)?.absoluteURL, url.scheme == "https" else {
            throw FloorTestError.unsupportedResponse
        }
        cancelUploads()
        let record = try store.begin(copying: file, handle: handle, uploadId: uploadId,
                                     signInMark: SignInMark.current(), desk: DeskChoice.shared.current)
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        for (name, value) in target.headers where name.lowercased() != "authorization" {
            request.setValue(value, forHTTPHeaderField: name)
        }
        progress = 0
        pending = record
        let task = session.uploadTask(with: request, fromFile: store.fileURL(record))
        // The copy's random name ties the task to its record, so a cancelled older task can't end this one.
        task.taskDescription = record.fileName
        task.resume()
    }

    /// When Send opens (never during a wake): a record still "uploading" with no upload running (the app was closed from
    /// the app switcher, which ends background uploads) ended without the last step, so nothing was sent.
    func endOrphan() {
        guard let current = pending, current.phase == .uploading else { return }
        session.getAllTasks { tasks in
            let running = tasks.contains {
                $0.taskDescription == current.fileName && ($0.state == .running || $0.state == .suspended)
            }
            guard !running else { return }
            Task { @MainActor in SendUploads.shared.orphaned(current) }
        }
    }

    private func orphaned(_ current: PendingSend) {
        guard pending?.fileName == current.fileName, pending?.phase == .uploading else { return }
        store.dropFile(current)
        progress = nil
        set(current, .refused)
    }

    /// The Send screen has shown the result: the pending send is finished with.
    func clear() {
        cancelUploads()
        store.wipe()
        pending = nil
        progress = nil
    }

    /// The Send screen asked again and got an answer: kept so a closed and reopened app shows it.
    func record(_ phase: PendingSend.Phase) {
        guard var current = pending else { return }
        current.phase = phase
        try? store.save(current)
        pending = current
    }

    /// Another desk opened: nothing started on the old one goes anywhere.
    func deskChanged() { clear() }

    func setWakeDone(_ handler: @escaping () -> Void) {
        wakeDone = handler
        eventsFinished = false
    }

    // MARK: From the session's delegate

    fileprivate func progressed(_ value: Double) {
        guard pending?.phase == .uploading else { return }
        progress = value
    }

    fileprivate func uploadEnded(ok: Bool, task name: String?) async {
        guard let current = store.sweep(mark: SignInMark.peek(), desk: DeskChoice.shared.current),
              current.phase == .uploading, current.fileName == name else {
            pending = store.load()
            return finishWake()
        }
        store.dropFile(current)
        progress = nil
        guard ok else {
            set(current, .refused)
            return finishWake()
        }
        set(current, .uploaded)
        completing = true
        // One ask, inside an ask for time; a cancel (the time ran out) leaves it "not confirmed".
        let work = BackgroundWork.run("Send last step") { [weak self] in
            guard let self else { return }
            await self.askOnce(current)
        }
        await work?.value
        completing = false
        finishWake()
    }

    fileprivate func eventsDone() {
        eventsFinished = true
        finishWake()
    }

    // MARK: Inside

    private func askOnce(_ current: PendingSend) async {
        guard let ask else { return set(current, .open) }
        let result: Result<SendOutcome, Error>
        do { result = .success(try await ask(current.handle, current.uploadId)) } catch { result = .failure(error) }
        // The sign-in or desk may have changed while it was asked: then it's dropped, whatever came back.
        guard store.sweep(mark: SignInMark.peek(), desk: DeskChoice.shared.current)?.uploadId == current.uploadId else {
            pending = nil
            return
        }
        set(current, PendingSend.phase(after: result))
    }

    private func set(_ current: PendingSend, _ phase: PendingSend.Phase) {
        var next = current
        next.phase = phase
        try? store.save(next)
        pending = store.load()
    }

    private func finishWake() {
        guard eventsFinished, !completing, let done = wakeDone else { return }
        wakeDone = nil
        eventsFinished = false
        done()
    }

    private func cancelUploads() {
        session.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
    }

    private func signInEnded() {
        clear()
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

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in SendUploads.shared.eventsDone() }
    }
}
