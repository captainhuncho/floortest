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
    @State private var problem: String?
    @State private var picking = false
    @State private var progress: Double?
    @State private var outcome: SendOutcome?
    /// The file reached storage but the last step wasn't confirmed (board #581): the same upload is asked again.
    @State private var unconfirmed: Unconfirmed?
    @State private var checking = false
    /// The running send or ask again: it ends when the screen goes or a sign-in ends, so nothing asks with no one
    /// watching while a fresh Send screen could start the same track again (Safety, board #581).
    @StateObject private var work = SendWork()
    /// The pending send kept on this iPhone: its upload goes on in the background (board #493 step B).
    @ObservedObject private var uploads = SendUploads.shared
    @State private var messageOpen = false
    /// Your own sends for "Sent to before" and "Your latest sends" (nil while loading).
    @State private var sends: [SentTrack]?
    @State private var sendsFailed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var ready: Receiver? { receiver.flatMap { $0.found && $0.accepting ? $0 : nil } }
    private var canSend: Bool {
        guard let ready else { return false }
        return sending == nil && unconfirmed == nil && uploads.pending == nil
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

    private struct Unconfirmed {
        let record: PendingSend
        let scope: SendScope
        /// Whether the file is known to be in storage, for the words.
        var uploaded: Bool

        /// By the clock that can't be moved back: Check again stops after the window.
        var canCheckAgain: Bool { record.canCheckAgain() }
        /// Checked before every ask: still this sign-in and desk, and the server still knows the upload.
        var keepGoing: Bool { SendScope.current == scope && record.mayBeAsked() }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let outcome {
                    finished(outcome)
                } else {
                    to
                    if let ready { details(ready) }
                    if unconfirmed != nil { confirmNotice }
                    if sending == nil, unconfirmed == nil { history }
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
        .fileImporter(isPresented: $picking, allowedContentTypes: [.wav, .mp3]) { pick($0) }
        .onChange(of: problem) { p in if let p { UIAccessibility.post(notification: .announcement, argument: p) } }
        .onChange(of: unconfirmed != nil) { open in if open { announceNotice() } }
        .onChange(of: checking) { _ in if unconfirmed != nil { announceNotice() } }
        .onAppear {
            uploads.sweep()
            uploads.endOrphan()
            dropIfStale()
            adopt(uploads.pending)
        }
        .onChange(of: uploads.pending) { adopt($0) }
        .onDisappear {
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
                        .disabled(sending != nil || unconfirmed != nil)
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
            if let problem {
                Label(problem, systemImage: "exclamationmark.circle")
                    .font(.footnote).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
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
        .disabled(sending != nil || unconfirmed != nil)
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
                            if checking { ProgressView().tint(Color.bone) }
                            Text(SendEntry.checkAgain)
                        }
                    }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                    .disabled(checking)
                } else {
                    NavigationLink { SentView() } label: { Text(SendEntry.seeSends) }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
            }
        }
    }

    private func noticeWords(canCheck: Bool) -> String {
        SendEntry.notice(uploaded: unconfirmed?.uploaded ?? false, checking: checking, canCheck: canCheck)
    }

    /// VoiceOver hears the words that are on screen now, again each time checking starts or stops.
    private func announceNotice() {
        let open = unconfirmed?.canCheckAgain ?? false
        UIAccessibility.post(notification: .announcement, argument: noticeWords(canCheck: open))
    }

    private var trackBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow("Track")
            Button { picking = true } label: {
                HStack(spacing: 12) {
                    Image(systemName: file == nil ? "waveform.badge.plus" : "waveform").foregroundStyle(Color.bone)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(file == nil ? "Choose a track" : form.fileName).foregroundStyle(Color.bone).lineLimit(1)
                        Text(file == nil ? "WAV or MP3, up to 250 MB"
                             : ByteCountFormatter.string(fromByteCount: Int64(form.size), countStyle: .file))
                            .font(.footnote).foregroundStyle(Color.mute)
                    }
                    Spacer(minLength: 0)
                    if file != nil { Text("Change").font(.subheadline).foregroundStyle(Color.cueLimeText) }
                }
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                .background(Color.boothCard)
                .overlay(RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothField, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            }
            .accessibilityHint("Opens Files to choose a WAV or MP3")
        }
    }

    /// The chosen file is copied into the app's own temporary folder, so the upload can read it after Files lets go.
    private func pick(_ result: Result<URL, Error>) {
        guard case .success(let picked) = result else { return }
        let scoped = picked.startAccessingSecurityScopedResource()
        defer { if scoped { picked.stopAccessingSecurityScopedResource() } }
        let name = picked.lastPathComponent
        let size = (try? picked.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if let p = SendEntry.fileProblem(name: name, size: size) { problem = p; return }
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            .appendingPathExtension((name as NSString).pathExtension.lowercased())
        do {
            try FileManager.default.copyItem(at: picked, to: copy)
        } catch {
            problem = "That file couldn't be opened. Try another."
            return
        }
        forgetFile()
        file = copy
        form.fileName = name
        form.size = size
        if form.title.isEmpty { form.title = SendEntry.title(fromFileName: name) }
        problem = nil
    }

    private func forgetFile() {
        if let file { try? FileManager.default.removeItem(at: file) }
    }

    /// Send runs inside an ask for time, so it keeps going for a while if the app leaves the screen (board #493 step A).
    /// Progress is set here, before the work starts, so a second tap can't start a second send.
    private func begin(_ r: Receiver) {
        guard canSend, file != nil else { return }
        problem = nil
        progress = 0
        guard let task = BackgroundWork.run("Send", { await sendIt(to: r) }) else {
            progress = nil
            problem = SendEntry.uploadFailed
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
            let start = try await session.access { try await APIClient.shared.startSend(form, token: $0) }
            try Task.checkCancellation()
            guard SendScope.current == scope else { return }
            try uploads.start(file: file, handle: r.handle, uploadId: start.uploadId, target: start.target,
                              baseURL: APIClient.shared.uploadBase)
        } catch {
            failedBeforeUpload(error, scope: scope)
        }
    }

    /// The pending send moved on: show where it stands. Only the server's own words say nothing was sent.
    private func adopt(_ record: PendingSend?) {
        guard let record else { return }
        switch record.phase {
        case .uploading, .uploaded:
            return
        case .sent:
            finish(.sent(receipt: nil))
        case .held:
            finish(.held(uploads.words ?? SendEntry.heldEarlier))
        case .refused:
            let words = uploads.words ?? SendEntry.refusedEarlier
            uploads.clear()
            unconfirmed = nil
            problem = words
        case .open, .unseen:
            let uploaded = record.phase == .open
            if unconfirmed?.record.uploadId == record.uploadId {
                unconfirmed?.uploaded = uploaded
                return
            }
            let pending = Unconfirmed(record: record, scope: SendScope.current, uploaded: uploaded)
            unconfirmed = pending
            work.start(Task { await confirmOpen(pending) })
        }
    }

    /// The last step: the server checks the file and puts the track on the desk. Asking it again for the same upload
    /// answers with the same track and receipt.
    private func askComplete(_ pending: Unconfirmed) async throws -> SendOutcome {
        try await session.access {
            try await APIClient.shared.completeSend(to: pending.record.handle, uploadId: pending.record.uploadId, token: $0,
                                                    keepGoing: { pending.keepGoing })
        }
    }

    private func finish(_ done: SendOutcome) {
        forgetFile()
        file = nil
        unconfirmed = nil
        uploads.clear()
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { outcome = done }
    }

    /// The file never reached storage, so no track was made.
    private func failedBeforeUpload(_ error: Error, scope: SendScope) {
        if case FloorTestError.message(let words) = error {
            problem = words
        } else if SendEntry.isCancel(error) {
            // Said only while still on the same desk and sign-in; otherwise this screen is gone.
            if SendScope.current == scope { problem = SendEntry.uploadFailed }
        } else {
            problem = "Nothing was sent. Check your connection and try again: your details are still here."
        }
    }

    /// The file is in storage, so the track may already be on the desk: never "Nothing was sent" unless the server
    /// says so (board #581). An open answer is asked again a few times; a cancel waits for Check again.
    /// The one ask when the upload ended got no answer: asked again here a few times, only while this screen is open.
    private func confirmOpen(_ pending: Unconfirmed) async {
        guard SendScope.current == pending.scope else { return clearNotice() }
        checking = true
        defer { checking = false }
        do {
            let done = try await SendEntry.confirm(keepGoing: { pending.keepGoing }) {
                try await askComplete(pending)
            }
            finish(done)
        } catch {
            settle(error, pending)
        }
    }

    private func checkAgain() async {
        guard let pending = unconfirmed, !checking else { return }
        guard SendScope.current == pending.scope else { return clearNotice() }
        guard pending.canCheckAgain else { return }
        checking = true
        defer { checking = false }
        do {
            finish(try await askComplete(pending))
        } catch {
            settle(error, pending)
        }
    }

    /// After an ask again: a cancel or an open answer stays "not confirmed"; another desk or sign-in drops the notice;
    /// only the server's own words are a real answer (nothing was sent), shown with the form and file kept for Send.
    private func settle(_ error: Error, _ pending: Unconfirmed) {
        switch SendEntry.afterUpload(error, sameScope: SendScope.current == pending.scope) {
        case .stale:
            clearNotice()
        case .cancelled, .open:
            return
        case .answer:
            unconfirmed = nil
            uploads.clear()
            if case FloorTestError.message(let words) = error {
                problem = words
            } else {
                problem = (error as? LocalizedError)?.errorDescription ?? FloorTestError.noWords
            }
        }
    }

    /// The notice belongs to the desk and sign-in the send started on; anywhere else it goes, with nothing claimed.
    private func dropIfStale() {
        if let pending = unconfirmed, SendScope.current != pending.scope { clearNotice() }
    }

    private func clearNotice() {
        unconfirmed = nil
        checking = false
        uploads.clear()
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
            Button("Send another") {
                let keep = form.to
                form = SendForm()
                form.to = keep
                self.outcome = nil
            }
            .buttonStyle(FloorButtonStyle(prominent: false))
        }
    }

    private func isSent(_ o: SendOutcome) -> Bool { if case .sent = o { return true } else { return false } }

    private func doneLine(_ o: SendOutcome) -> String {
        switch o {
        case .sent: return "\(receiver?.name ?? "They") have it. Your receipt shows when it's played, downloaded or replied to."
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
    var body: some View {
        let step = Receipt.latest(send)
        HStack(spacing: 12) {
            Text(SendLists.initials(send.receiver))
                .font(.caption.weight(.bold)).foregroundStyle(Color.mute)
                .frame(width: 36, height: 36)
                .background(Color.boothRaised, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(send.receiver).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(1)
                Text("/\(send.handle)").font(.system(.caption, design: .monospaced)).foregroundStyle(Color.mute).lineLimit(1)
            }
            Spacer(minLength: 8)
            StepLabel(label: step.label, lit: step.lit, when: nil)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// One of your latest sends: title, to whom, and the latest step with how long ago.
private struct LatestRow: View {
    let send: SentTrack
    var body: some View {
        let step = Receipt.latest(send)
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(send.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(1)
                Text("to \(send.receiver)").font(.caption).foregroundStyle(Color.mute).lineLimit(1)
            }
            Spacer(minLength: 8)
            StepLabel(label: step.label, lit: step.lit, when: step.lit ? SendLists.ago(step.at) : nil)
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
    var body: some View {
        HStack(spacing: 6) {
            StepDot(lit: lit)
            Text(label).font(.caption.weight(lit ? .semibold : .regular)).foregroundStyle(lit ? Color.bone : Color.faint)
            if let when { Text("· \(when)").font(.caption).foregroundStyle(Color.mute) }
        }
        .lineLimit(1)
        .fixedSize()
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
