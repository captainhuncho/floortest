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
    @State private var messageOpen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var ready: Receiver? { receiver.flatMap { $0.found && $0.accepting ? $0 : nil } }
    private var canSend: Bool {
        guard let ready else { return false }
        return progress == nil && SendEntry.isComplete(form, asksPlay: ready.asksPlay)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let outcome {
                    finished(outcome)
                } else {
                    to
                    if let ready { details(ready) }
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
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task(id: handle) { await lookUp() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.wav, .mp3]) { pick($0) }
        .onChange(of: problem) { p in if let p { UIAccessibility.post(notification: .announcement, argument: p) } }
        .onDisappear { forgetFile() }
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
                        .disabled(progress != nil)
                        .accessibilityLabel("Their FloorTest link")
                }
            }
            if let receiver, receiver.found {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(receiver.name).font(.headline).foregroundStyle(Color.bone)
                        if receiver.verified {
                            Image(systemName: "checkmark.seal.fill").foregroundStyle(Color.bone)
                                .accessibilityLabel("Verified by FloorTest")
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
            Button { Task { await sendIt(to: r) } } label: {
                HStack(spacing: 8) {
                    if let progress {
                        ProgressView(value: progress).tint(Color.boothBlack).frame(width: 48)
                        Text("Sending… \(Int(progress * 100))%")
                    } else {
                        Text("Send to \(r.name)")
                    }
                }
            }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .disabled(!canSend)
            .accessibilityValue(progress.map { "\(Int($0 * 100)) percent" } ?? "")
        }
        .disabled(progress != nil)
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

    private func sendIt(to r: Receiver) async {
        guard canSend, let file else { return }
        problem = nil
        progress = 0
        defer { progress = nil }
        do {
            let start = try await session.access { try await APIClient.shared.startSend(form, token: $0) }
            try await APIClient.shared.upload(file, to: start.target) { p in
                Task { @MainActor in if progress != nil { progress = p } }
            }
            let done = try await session.access {
                try await APIClient.shared.completeSend(to: r.handle, uploadId: start.uploadId, token: $0)
            }
            forgetFile()
            self.file = nil
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { outcome = done }
        } catch let FloorTestError.message(words) {
            problem = words
        } catch {
            problem = "Nothing was sent. Check your connection and try again: your details are still here."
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
