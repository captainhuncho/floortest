import SwiftUI
import UniformTypeIdentifiers

/// Send music from your account, as the website's Send page: whose link, then the track and the answers the receiver
/// needs (the website's questions in its words), then Send. The file goes straight to storage; the receipt shows in
/// Sent receipts. Folders, several tracks at once and artwork stay on the website for now.
struct SendView: View {
    @EnvironmentObject var session: SessionStore
    @State private var handle = ""
    @State private var receiver: Receiver?
    @State private var form = SendForm()
    @State private var file: URL?
    /// What the app last put in Title and Artist, and the read of the file's tags that may improve on it.
    @State private var suggested = TrackNames()
    @State private var reading: Task<Void, Never>?
    @State private var progress: Double?
    @State private var outcome: SendOutcome?
    /// What's shown after the upload: a problem, or that it isn't confirmed yet and the same upload is asked again
    /// (board #581).
    @State private var state = SendScreenState()
    /// The running send or ask again: it ends when the screen goes or a sign-in ends, so nothing asks with no one
    /// watching while a fresh Send screen could start the same track again (Safety, board #581).
    @StateObject private var work = SendWork()
    /// The pending send kept on this iPhone: its upload goes on in the background (board #493 step B).
    @ObservedObject private var uploads = SendUploads.shared
    @State private var messageOpen = false
    /// Your own sends for "Sent to before" and "Your latest sends" (nil while loading).
    @State private var sends: [SentTrack]?
    @State private var sendsFailed = false
    /// Whether a result here can be seen, and has been told.
    @State private var telling = SendTelling()
    /// The wait before a result on screen counts as told.
    @State private var dwelling: Task<Void, Never>?
    @State private var seeingSends = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.playerOpen) private var playerOpen
    @ObservedObject private var appLock = AppLockController.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    private var ready: Receiver? { receiver.flatMap { $0.found && $0.accepting ? $0 : nil } }
    private var canSend: Bool {
        guard let ready else { return false }
        return sending == nil && !state.notice && uploads.pending == nil
            && SendEntry.isComplete(form, asksPlay: ready.asksPlay)
    }

    /// The progress shown: the start of a send here, then the background upload's own.
    private var sending: Double? {
        if let progress { return progress }
        switch uploads.pending?.phase {
        case .uploading: return uploads.progress ?? 0
        case .uploaded: return 1
        default: return nil
        }
    }

    private var unconfirmed: SendScreenState.Unconfirmed? { state.unconfirmed }

    /// A send carried on from before the app was closed: there's no form to show it in.
    private var carriedOn: Bool { ready == nil && (sending != nil || state.notice) }

    /// Read live, never from the environment: a change handler still sees the scene phase from before the change.
    private var covered: Bool { appLock.lock.covering }

    var body: some View {
        ScrollViewReader { page($0) }
            .toolbar { AppLogoItem(); TopRightButtons(searchOpen: $telling.searchOpen) }
    }

    private func page(_ scroller: ScrollViewProxy) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let outcome {
                    finished(outcome)
                } else {
                    if !carriedOn { to }
                    if let ready {
                        details(ready)
                    } else {
                        if let sending { sendingLine(sending) }
                        if let problem = state.problem { problemLine(problem) }
                    }
                    if state.notice { confirmNotice.id(Self.noticeID) }
                    if sending == nil, !state.notice { history }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
        .navigationTitle("Send music")
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task(id: handle) { await lookUp() }
        .task { if sends == nil { await loadSends() } }
        .fileImporter(isPresented: $telling.picking, allowedContentTypes: [.wav, .mp3]) { pick($0) }
        .onChange(of: state.problem) { p in
            // A send's own result is spoken by `tell`, once it can be seen.
            if let p, state.result == nil, telling.canBeSeen(covered: covered) {
                UIAccessibility.post(notification: .announcement, argument: p)
            }
        }
        .onChange(of: state.result) { _ in tell(scroller) }
        .onChange(of: state.checking) { _ in
            // Until the notice itself has been spoken, `tell` says the words as they are by then.
            if unconfirmed != nil, telling.canBeSeen(covered: covered), telling.hasSpoken(state.result) { announceNotice() }
        }
        .onAppear {
            telling.onScreen = true
            telling.active = scenePhase == .active
            telling.playerOpen = playerOpen
            uploads.sweep()
            uploads.endOrphan()
            follow(state.dropIfStale())
            follow(state.adopt(uploads.pending, words: uploads.words), for: uploads.pending)
            tell(scroller)
        }
        .onChange(of: uploads.pending) {
            follow(state.adopt($0, words: uploads.words), for: $0)
            tell(scroller)
        }
        .onChange(of: scenePhase) {
            telling.active = $0 == .active
            tell(scroller)
        }
        .onChange(of: playerOpen) { telling.playerOpen = $0 }
        .onChange(of: telling.somethingOver) { _ in tell(scroller) }
        .onChange(of: appLock.lock.covering) { _ in tell(scroller) }
        .navigationDestination(isPresented: $seeingSends) { SentView() }
        .onDisappear {
            telling.onScreen = false
            tell(scroller)
            state.left(told: telling.hasTold(state.result))
            work.stop()
            forgetFile()
        }
    }

    // MARK: Whose link

    private var to: some View {
        VStack(alignment: .leading, spacing: 12) {
            FieldBox(label: "Their FloorTest link") {
                HStack(spacing: 0) {
                    Text("\(APIClient.shared.host ?? "floortest.app")/").foregroundStyle(Color.faint)
                        .lineLimit(1).truncationMode(.head)
                        .accessibilityHidden(true)
                    TextField("link-name", text: $handle)
                        .font(.system(.body, design: .monospaced))
                        .keyboardType(.asciiCapable).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.done)
                        .disabled(sending != nil || state.notice)
                        .accessibilityLabel("Their FloorTest link")
                }
            }
            if let receiver, receiver.found {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(receiver.name).font(.headline).foregroundStyle(Color.bone)
                        if receiver.verified {
                            CuePointMark(size: 20).accessibilityLabel("Verified by FloorTest")
                        }
                    }
                    if !receiver.roleLine.isEmpty { Text(receiver.roleLine).font(.subheadline).foregroundStyle(Color.mute) }
                    if let reason = receiver.reason, !receiver.accepting {
                        Text(reason).font(.footnote).foregroundStyle(Color.mute).padding(.top, 4)
                        if !receiver.note.isEmpty { Text(receiver.note).font(.footnote).foregroundStyle(Color.faint) }
                    }
                }
                .accessibilityElement(children: .combine)
            } else if let reason = receiver?.reason, !reason.isEmpty {
                Text(reason).font(.footnote).foregroundStyle(Color.mute)
            }
        }
    }

    private func lookUp() async {
        let clean = SendEntry.cleanHandle(handle)
        guard !clean.isEmpty else { receiver = nil; return }
        // A short pause while typing, so each key doesn't ask the server.
        try? await Task.sleep(nanoseconds: 400_000_000)
        guard !Task.isCancelled else { return }
        do {
            let found = try await session.access { try await APIClient.shared.receiver(clean, token: $0) }
            guard !Task.isCancelled else { return }
            receiver = found
            form.to = found.found ? found.handle : ""
            if found.found, !found.genres.contains(form.genre) { form.genre = "" }
        } catch {
            if !Task.isCancelled { receiver = Receiver(found: false, reason: "Couldn't check that link. Check your connection.") }
        }
    }

    // MARK: The track and its answers

    private func details(_ r: Receiver) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            trackBox
            FieldBox(label: "Title") {
                TextField("", text: $form.title).accessibilityLabel("Title")
            }
            FieldBox(label: "Artist") {
                TextField("", text: $form.artist).textContentType(.name).accessibilityLabel("Artist")
            }
            FieldBox(label: "Genre") {
                Menu {
                    Picker("Genre", selection: $form.genre) {
                        Text("Choose one").tag("")
                        ForEach(r.genres, id: \.self) { Text($0).tag($0) }
                    }
                } label: {
                    HStack(spacing: 8) {
                        Text(form.genre.isEmpty ? "Choose one" : form.genre)
                            .foregroundStyle(form.genre.isEmpty ? Color.faint : Color.bone)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Color.faint)
                    }
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("Genre")
                .accessibilityValue(form.genre.isEmpty ? "Choose one" : form.genre)
            }
            SendChoice(label: "Mix", options: SendEntry.mix, value: $form.mix_status)
            SendChoice(label: "Release", options: SendEntry.release, value: $form.release_status)
            SendChoice(label: "AI use", options: SendEntry.ai, value: $form.ai_use, help: SendEntry.aiHelp)
            if r.asksPlay {
                SendChoice(label: "Sending to a label", options: SendEntry.play,
                           value: Binding(get: { form.play ?? "evaluation" }, set: { form.play = $0 }),
                           help: SendEntry.playHelp(form.play ?? "evaluation", name: r.name))
                    .onAppear { if form.play == nil { form.play = "evaluation" } }
            }
            if messageOpen {
                FieldBox(label: "Message for \(r.name)") {
                    TextField("What it is, where it fits, anything they should know.", text: $form.message, axis: .vertical)
                        .lineLimit(3...8)
                        .padding(.vertical, 14)
                        .onChange(of: form.message) { m in if m.count > 2000 { form.message = String(m.prefix(2000)) } }
                        .accessibilityLabel("Message for \(r.name)")
                }
            } else {
                Button("Add a message") { messageOpen = true }
                    .font(.subheadline).foregroundStyle(Color.cueLimeText)
                    .frame(minHeight: 44)
            }
            if let problem = state.problem { problemLine(problem) }
            Button { begin(r) } label: {
                HStack(spacing: 8) {
                    if let sending {
                        ProgressView(value: sending).tint(Color.boothBlack).frame(width: 48)
                        Text("Sending… \(Int(sending * 100))%")
                    } else {
                        Text("Send to \(r.name)")
                    }
                }
            }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .disabled(!canSend)
            .accessibilityValue(sending.map { "\(Int($0 * 100)) percent" } ?? "")
        }
        .disabled(sending != nil || state.notice)
    }

    private func problemLine(_ words: String) -> some View {
        Label(words, systemImage: "exclamationmark.circle")
            .font(.footnote).foregroundStyle(Color.danger)
            .fixedSize(horizontal: false, vertical: true)
            .id(Self.problemID)
    }

    private func sendingLine(_ value: Double) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Sending… \(Int(value * 100))%").foregroundStyle(Color.bone)
            ProgressView(value: value).tint(Color.bone).accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }

    /// Uploaded, not confirmed yet: not an error, so not in red. Check again asks the same upload once more, until the
    /// window closes; then the person is pointed at their sends instead.
    private var confirmNotice: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let _ = context.date
            let open = unconfirmed?.canCheckAgain ?? false
            VStack(alignment: .leading, spacing: 12) {
                Label(noticeWords(canCheck: open), systemImage: "clock")
                    .font(.footnote).foregroundStyle(Color.bone)
                    .fixedSize(horizontal: false, vertical: true)
                if open {
                    Button { work.start(Task { await checkAgain() }) } label: {
                        HStack(spacing: 8) {
                            if state.checking { ProgressView().tint(Color.bone) }
                            Text(SendEntry.checkAgain)
                        }
                    }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    .disabled(state.checking)
                } else {
                    // Opened by the page, not a link in here: the notice can go while that page is open.
                    Button(SendEntry.seeSends) {
                        acted()
                        seeingSends = true
                    }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    Button(SendEntry.sendAnother) { sendAnother() }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
            }
        }
    }

    private func noticeWords(canCheck: Bool) -> String {
        SendEntry.notice(uploaded: unconfirmed?.uploaded ?? state.earlier?.uploaded ?? false, checking: state.checking, canCheck: canCheck)
    }

    /// VoiceOver hears the words that are on screen now, again each time checking starts or stops.
    private func announceNotice() {
        let open = unconfirmed?.canCheckAgain ?? false
        UIAccessibility.post(notification: .announcement, argument: noticeWords(canCheck: open))
    }

    /// At the accessibility sizes the file's name wraps in full and "Change" sits under it, so neither is cut.
    private var trackBox: some View {
        let stacked = typeSize.isAccessibilitySize
        return VStack(alignment: .leading, spacing: 8) {
            Eyebrow("Track")
            Button { telling.picking = true } label: {
                Group {
                    if stacked {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 12) { trackWords(lines: nil) }
                            trackChange
                        }
                        .multilineTextAlignment(.leading)
                    } else {
                        HStack(spacing: 12) {
                            trackWords(lines: 1)
                            Spacer(minLength: 0)
                            trackChange
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, stacked ? 12 : 0)
                .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                .background(Color.boothCard)
                .overlay(RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothField, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            }
            .accessibilityHint("Opens Files to choose a WAV or MP3")
        }
    }

    @ViewBuilder private func trackWords(lines: Int?) -> some View {
        Image(systemName: file == nil ? "waveform.badge.plus" : "waveform").foregroundStyle(Color.bone)
        VStack(alignment: .leading, spacing: 2) {
            Text(file == nil ? "Choose a track" : form.fileName).foregroundStyle(Color.bone).lineLimit(lines)
            Text(file == nil ? "WAV or MP3, up to 250 MB"
                 : ByteCountFormatter.string(fromByteCount: Int64(form.size), countStyle: .file))
                .font(.footnote).foregroundStyle(Color.mute)
        }
    }

    @ViewBuilder private var trackChange: some View {
        if file != nil { Text("Change").font(.subheadline).foregroundStyle(Color.cueLimeText) }
    }

    /// The chosen file is copied into the app's own temporary folder, so the upload can read it after Files lets go.
    private func pick(_ result: Result<URL, Error>) {
        telling.picking = false
        guard case .success(let picked) = result else { return }
        acted()
        let scoped = picked.startAccessingSecurityScopedResource()
        defer { if scoped { picked.stopAccessingSecurityScopedResource() } }
        let name = picked.lastPathComponent
        let size = (try? picked.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if let p = SendEntry.fileProblem(name: name, size: size) { state.problem = p; return }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            .appendingPathExtension((name as NSString).pathExtension.lowercased())
        do {
            try FileManager.default.copyItem(at: picked, to: copy)
        } catch {
            state.problem = "That file couldn't be opened. Try another."
            return
        }
        forgetFile()
        file = copy
        form.fileName = name
        form.size = size
        let fromName = TrackNames(fileName: name)
        form.fill(fromName, over: suggested, newFile: true)
        suggested = fromName
        // The tags come a moment later and never hold up Send.
        reading = Task {
            let read = await TrackNames.read(from: copy, fileName: name)
            guard !Task.isCancelled, file == copy else { return }
            form.fill(read, over: suggested, newFile: false)
            suggested = read
        }
        state.problem = nil
    }

    /// The copy and the choice go together, so Send never lights up for a file that's gone.
    private func forgetFile() {
        reading?.cancel()
        if let file { try? FileManager.default.removeItem(at: file) }
        file = nil
        form.fileName = ""
        form.size = 0
    }

    /// Send runs inside an ask for time, so it keeps going for a while if the app leaves the screen (board #493 step A).
    /// Progress is set here, before the work starts, so a second tap can't start a second send.
    private func begin(_ r: Receiver) {
        guard canSend, file != nil else { return }
        acted()
        reading?.cancel()
        state.problem = nil
        progress = 0
        guard let task = BackgroundWork.run("Send", { await sendIt(to: r) }) else {
            progress = nil
            state.problem = SendEntry.uploadFailed
            return
        }
        work.start(task)
    }

    /// The first step here, then the file goes on the background upload, which carries on if the app leaves the screen
    /// or closes. Its end, and the one ask of the last step, come back through `uploads.pending` (`adopt`).
    private func sendIt(to r: Receiver) async {
        defer { progress = nil }
        guard let file else { return }
        // The desk and sign-in this send started on (Safety, board #468).
        let scope = SendScope.current
        do {
            let start = try await session.access { try await APIClient.shared.startSend(form, desk: scope.desk, token: $0) }
            try Task.checkCancellation()
            guard SendScope.current == scope else { return }
            try uploads.start(file: file, handle: r.handle, uploadId: start.uploadId, target: start.target,
                              baseURL: APIClient.shared.uploadBase)
        } catch {
            failedBeforeUpload(error, scope: scope)
        }
    }

    /// Does what the state decided.
    private func follow(_ next: SendScreenState.Next, for record: PendingSend? = nil) {
        switch next {
        case .nothing: return
        case .clear: uploads.clear()
        case .refused: if let record { uploads.refused(record) }
        case .finished(let done): finish(done)
        case .ask(let pending): work.start(Task { await confirmOpen(pending) })
        }
    }

    /// Runs on every change that can matter: the screen, the app, the player, the lock, the pending send or the result.
    /// While it can be seen, it shows the note an earlier send left, brings a new result into view and speaks it, and
    /// after a moment on screen remembers that it has been told.
    private func tell(_ scroller: ScrollViewProxy) {
        dwelling?.cancel()
        dwelling = nil
        if telling.canBeSeen(covered: covered), state.result == nil, outcome == nil, uploads.pending == nil, let note = uploads.note() {
            state.show(note)
        }
        guard let result = telling.look(at: state.result, covered: covered) else { return }
        dwelling = Task {
            try? await Task.sleep(for: .seconds(SendTelling.settle))
            guard !Task.isCancelled, let step = telling.settled(on: result, result: state.result, covered: covered) else { return }
            if step.speaks { announceResult() }
            if step.scrolls { reveal(scroller) }
            try? await Task.sleep(for: .seconds(SendTelling.dwell - SendTelling.settle))
            guard !Task.isCancelled, telling.stayed(on: step, result: state.result, covered: covered) else { return }
            uploads.told()
        }
    }

    /// Moving on from a result counts as having read it, however soon: its note never comes back over the next step.
    private func acted() {
        guard let result = state.result else { return }
        telling.acted(on: result)
        uploads.told()
    }

    private func announceResult() {
        if state.notice { return announceNotice() }
        if let problem = state.problem { UIAccessibility.post(notification: .announcement, argument: problem) }
    }

    private static let noticeID = "notice"
    private static let problemID = "problem"

    /// The words go as high as they can, so the first ones show at any text size. Other problems don't move the page.
    private func reveal(_ scroller: ScrollViewProxy) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
            scroller.scrollTo(state.notice ? Self.noticeID : Self.problemID, anchor: .top)
        }
    }

    /// The last step: the server checks the file and puts the track on the desk. Asking it again for the same upload
    /// answers with the same track and receipt.
    private func askComplete(_ pending: SendScreenState.Unconfirmed) async throws -> SendOutcome {
        try await session.access {
            try await APIClient.shared.completeSend(to: pending.record.handle, uploadId: pending.record.uploadId,
                                                    desk: pending.record.desk, token: $0,
                                                    keepGoing: { pending.keepGoing })
        }
    }

    private func finish(_ done: SendOutcome) {
        forgetFile()
        uploads.clear()
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { outcome = done }
    }

    /// A clean form for the same person: the last track and its details are never sent again by a next tap.
    private func sendAnother() {
        acted()
        forgetFile()
        form.startOver(asksPlay: ready?.asksPlay == true)
        outcome = nil
        state.problem = nil
        follow(state.drop())
    }

    /// The file never reached storage, so no track was made.
    private func failedBeforeUpload(_ error: Error, scope: SendScope) {
        if case FloorTestError.message(let words) = error {
            state.problem = words
        } else if SendEntry.isCancel(error) {
            // Said only while still on the same desk and sign-in; otherwise this screen is gone.
            if SendScope.current == scope { state.problem = SendEntry.uploadFailed }
        } else {
            state.problem = "Nothing was sent. Check your connection and try again: your details are still here."
        }
    }

    /// The one ask when the upload ended got no answer: asked again here a few times, only while this screen is open and
    /// the server still knows the upload. Nothing says it's checking unless it is.
    private func confirmOpen(_ pending: SendScreenState.Unconfirmed) async {
        guard pending.keepGoing else { return follow(state.dropIfStale()) }
        await asking(pending) {
            try await SendEntry.confirm(keepGoing: { pending.keepGoing }) { try await askComplete(pending) }
        }
    }

    private func checkAgain() async {
        guard let pending = unconfirmed, !state.checking else { return }
        guard pending.keepGoing else { return follow(state.dropIfStale()) }
        await asking(pending) { try await askComplete(pending) }
    }

    private func asking(_ pending: SendScreenState.Unconfirmed, _ ask: () async throws -> SendOutcome) async {
        state.checking = true
        defer { state.checking = false }
        let result: Result<SendOutcome, Error>
        do { result = .success(try await ask()) } catch { result = .failure(error) }
        if case .success = result { uploads.arrived(pending.record) }
        follow(state.answered(result, for: pending), for: pending.record)
    }

    // MARK: Sent to before, Your latest sends

    /// The website's two lists under the form (option 58 A): up to three people you've sent to, then your three latest
    /// sends. A person only fills the link field; nothing sends until Send is tapped.
    @ViewBuilder private var history: some View {
        if let sends {
            let before = SendLists.before(sends)
            if !before.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Sent to before").font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                        .accessibilityAddTraits(.isHeader)
                    VStack(spacing: 0) {
                        ForEach(before) { s in
                            Button { handle = s.handle } label: { BeforeRow(send: s) }
                                .buttonStyle(.plain)
                                .accessibilityHint("Fills in their link")
                            if s.id != before.last?.id { Divider().overlay(Color.boothLine) }
                        }
                    }
                    .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Your latest sends").font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    if !sends.isEmpty {
                        NavigationLink { SentView() } label: {
                            Text("All \(sends.count)").font(.footnote.weight(.semibold)).foregroundStyle(Color.mute)
                                .frame(minHeight: 44)
                        }
                        .accessibilityLabel("All \(sends.count) sends")
                    }
                }
                let latest = SendLists.latest(sends)
                if latest.isEmpty {
                    Text("Nothing sent yet. Each track gets a private receipt.")
                        .font(.footnote).foregroundStyle(Color.mute)
                } else {
                    VStack(spacing: 0) {
                        ForEach(latest) { s in
                            NavigationLink { ReceiptView(send: s) } label: { LatestRow(send: s) }
                                .buttonStyle(.plain)
                                .accessibilityHint("Opens its receipt")
                            if s.id != latest.last?.id { Divider().overlay(Color.boothLine) }
                        }
                    }
                    .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                }
            }
        } else if sendsFailed {
            VStack(alignment: .leading, spacing: 8) {
                Text("Your sends couldn't load.").font(.footnote).foregroundStyle(Color.mute)
                Button("Try again") { Task { await loadSends() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        } else {
            VStack(spacing: 0) { ForEach(0..<3, id: \.self) { _ in HistorySkeleton() } }
                .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                .accessibilityLabel("Loading your sends")
        }
    }

    private func loadSends() async {
        do {
            sends = try await session.access { try await APIClient.shared.sends(token: $0) }
            sendsFailed = false
        } catch {
            if sends == nil { sendsFailed = true }
        }
    }

    // MARK: Done

    private func finished(_ outcome: SendOutcome) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: "checkmark.circle").font(.largeTitle).foregroundStyle(Color.bone)
                .accessibilityHidden(true)
            Text(isSent(outcome) ? "Sent" : "Arrived, being checked")
                .font(.headline28).foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
            Text(doneLine(outcome)).foregroundStyle(Color.mute).fixedSize(horizontal: false, vertical: true)
            NavigationLink { SentView() } label: { Text("See Sent receipts") }
                .buttonStyle(FloorButtonStyle(prominent: true))
            Button(SendEntry.sendAnother) { sendAnother() }
            .buttonStyle(FloorButtonStyle(prominent: false))
        }
    }

    private func isSent(_ o: SendOutcome) -> Bool { if case .sent = o { return true } else { return false } }

    private func doneLine(_ o: SendOutcome) -> String {
        switch o {
        case .sent: return SendEntry.sentLine(to: receiver?.name)
        case .held(let words): return words
        }
    }
}

/// One required either/or answer as a row of tap choices, as the website's (a pill 44 pt tall; the picked one solid,
/// never lime).
private struct SendChoice: View {
    let label: String
    let options: [(value: String, label: String)]
    @Binding var value: String
    var help: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow(label)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { chips }
                VStack(alignment: .leading, spacing: 8) { chips }
            }
            if let help { Text(help).font(.footnote).foregroundStyle(Color.faint).fixedSize(horizontal: false, vertical: true) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    private var chips: some View {
        ForEach(options, id: \.value) { o in
            let on = value == o.value
            Button { value = o.value } label: {
                Text(o.label)
                    .font(.subheadline.weight(on ? .semibold : .regular))
                    .foregroundStyle(on ? Color.boothBlack : Color.bone)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .background(on ? Color.bone : Color.boothCard)
                    .overlay(Capsule().stroke(on ? Color.bone : Color.boothLine, lineWidth: 1))
                    .clipShape(Capsule())
            }
            .accessibilityAddTraits(on ? .isSelected : [])
        }
    }
}

/// A person in "Sent to before": initials, name, /handle and the latest step of your last send to them.
private struct BeforeRow: View {
    let send: SentTrack
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        let step = Receipt.latest(send)
        let lines = typeSize.isAccessibilitySize ? nil : 1
        StepRow(step: StepLabel(label: step.label, lit: step.lit, when: nil)) {
            Text(SendLists.initials(send.receiver))
                .font(.caption.weight(.bold)).foregroundStyle(Color.mute)
                // The circle keeps its size, so the initials stop growing where they still fit it.
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .frame(width: 36, height: 36)
                .background(Color.boothRaised, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(send.receiver).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text("/\(send.handle)").font(.system(.caption, design: .monospaced)).foregroundStyle(Color.mute).lineLimit(lines)
            }
        }
    }
}

/// One of your latest sends: title, to whom, and the latest step with how long ago.
private struct LatestRow: View {
    let send: SentTrack
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        let step = Receipt.latest(send)
        let lines = typeSize.isAccessibilitySize ? nil : 1
        StepRow(step: StepLabel(label: step.label, lit: step.lit, when: step.lit ? SendLists.ago(step.at) : nil)) {
            VStack(alignment: .leading, spacing: 2) {
                Text(send.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text("to \(send.receiver)").font(.caption).foregroundStyle(Color.mute).lineLimit(lines)
            }
        }
    }
}

/// A row that ends on a step: the step on the right, or under the words at the accessibility text sizes, where the two
/// side by side are wider than the phone.
private struct StepRow<Words: View>: View {
    let step: StepLabel
    @ViewBuilder let words: Words
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 12) { words }
                    step
                }
                .multilineTextAlignment(.leading)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: 12) {
                    words
                    Spacer(minLength: 8)
                    step
                }
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// The step a row ends on, as the website's Step: a lit dot from Delivered on, dim for a track unheard all window.
private struct StepLabel: View {
    let label: String
    let lit: Bool
    let when: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        // foregroundColor, not foregroundStyle: on iOS 16 only that keeps a Text a Text, which the joined line needs.
        let name = Text(label).font(.caption.weight(lit ? .semibold : .regular)).foregroundColor(lit ? .bone : .faint)
        if typeSize.isAccessibilitySize {
            // One text, so the time wraps under the step instead of widening the page.
            HStack(spacing: 6) {
                StepDot(lit: lit)
                if let when {
                    Text("\(name) \(Text("· \(when)").font(.caption).foregroundColor(.mute))")
                } else {
                    name
                }
            }
        } else {
            HStack(spacing: 6) {
                StepDot(lit: lit)
                name
                if let when { Text("· \(when)").font(.caption).foregroundStyle(Color.mute) }
            }
            .lineLimit(1)
            .fixedSize()
        }
    }
}

/// A loading row shaped like the lists' rows.
private struct HistorySkeleton: View {
    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Color.boothRaised).frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 6) {
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 140, height: 12)
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 90, height: 10)
            }
            Spacer()
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 60)
        .accessibilityHidden(true)
    }
}

/// Holds the Send screen's running work, so leaving the screen or a sign-in ending cancels it (Safety, board #581).
@MainActor
final class SendWork: ObservableObject {
    private var task: Task<Void, Never>?

    init() {
        SignInEnded.register(self) { [weak self] in self?.stop() }
    }

    func start(_ next: Task<Void, Never>) {
        task?.cancel()
        task = next
    }

    func stop() {
        task?.cancel()
        task = nil
    }
}
