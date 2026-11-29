import SwiftUI
import UIKit

/// Prepare, its own tab (owner, 29 Nov), as the website's phone page "Your crate": the cover, the counts, Play all and
/// shuffle, Download crate (the originals saved to Files), the numbered tracks with their status and a ••• menu
/// (Played it out, Download this track, Reply, Details), Mark what I played, and Start a new batch.
struct PrepareView: View {
    /// Send music and Sent show as two labelled pills under the summary only while sending is on for this account.
    var sendOn = false
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var crate: CrateInfo?
    @State private var failed = false
    @State private var notice: Notice?
    /// Play all's order, so the next track starts when one ends.
    @State private var playOrder: [Int] = []
    @State private var sheet: PrepareSheet?
    @State private var confirmClear = false
    @State private var playedOutAsk: PlayedOutConfirm?
    @State private var saving: CrateSave?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var tracks: [CrateTrack] { crate?.tracks ?? [] }

    var body: some View {
        List {
            header
            if let crate {
                if crate.tracks.isEmpty {
                    emptyState
                } else {
                    tracksSection(crate)
                    if crate.canClear { clearSection }
                }
            } else if failed {
                errorState
            } else {
                Section { ForEach(0..<5, id: \.self) { _ in CollectionSkeletonRow() } }
                    .listRowBackground(Color.boothBlack)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Prepare")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .refreshable { await load() }
        .task { if crate == nil { await load() } }
        .onAppear { player.onFinish = { id in Task { await playNext(after: id) } } }
        .safeAreaInset(edge: .bottom) { if let notice { NoticeBar(notice: notice) { self.notice = nil } } }
        .sheet(item: $sheet) { item in sheetView(item) }
        .confirmationDialog("Start a new batch?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Start a new batch") { Task { await clear() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(Self.clearLine(tracks.count))
        }
        .overlay { if let saving { SavingOverlay(save: saving) } }
        .alert(playedOutAsk?.title ?? "", isPresented: Binding(get: { playedOutAsk != nil }, set: { if !$0 { playedOutAsk = nil } })) {
            Button(playedOutAsk?.action ?? "Mark played out") {
                guard var ask = playedOutAsk else { return }
                let picked = ask.confirm()
                playedOutAsk = nil
                if !picked.isEmpty { Task { await markPlayedOut(picked) } }
            }
            .keyboardShortcut(.defaultAction)
            Button("Cancel", role: .cancel) { playedOutAsk = nil }
        } message: {
            Text(playedOutAsk?.message ?? "")
        }
    }

    /// Every Played out path asks first; nothing reaches the server until the person confirms.
    private func askPlayedOut(_ picked: [CrateTrack]) {
        guard !picked.isEmpty else { return }
        playedOutAsk = PlayedOutConfirm(picked)
    }

    // MARK: Header

    private var header: some View {
        Section {
            VStack(alignment: .leading, spacing: 16) {
                CrateCover(urls: crate?.coverURLs ?? [])
                    .frame(maxWidth: 240)
                    .frame(maxWidth: .infinity)
                    .accessibilityHidden(true)
                HStack(alignment: .bottom, spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Prepare").font(.caption.weight(.semibold)).foregroundStyle(Color.mute)
                        Text("Your crate").font(.title.weight(.bold)).foregroundStyle(Color.bone)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(Crate.lines(tracks), id: \.self) { line in
                            Text(line).font(.footnote).foregroundStyle(Color.mute).monospacedDigit()
                        }
                        .redacted(reason: crate == nil ? .placeholder : [])
                    }
                    Spacer(minLength: 0)
                    if !tracks.isEmpty {
                        Button { Task { await playAll(shuffled: true) } } label: {
                            Image(systemName: "shuffle").font(.body.weight(.semibold)).frame(width: 44, height: 44)
                        }
                        .foregroundStyle(Color.mute)
                        .accessibilityLabel("Shuffle your crate")
                        Button { Task { await togglePlayAll() } } label: {
                            Image(systemName: playingFromCrate ? "pause.fill" : "play.fill")
                                .font(.title3.weight(.bold))
                                .foregroundStyle(Color.onPrimary)
                                .frame(width: 52, height: 52)
                                .background(Circle().fill(Color.primary))
                        }
                        .accessibilityLabel(playingFromCrate ? "Pause" : "Play your crate")
                    }
                }
                .buttonStyle(.plain)
                if sendOn { sendPills }
                if !tracks.isEmpty {
                    Button { sheet = .download } label: {
                        Label("Download crate", systemImage: "arrow.down.to.line")
                    }
                    .buttonStyle(LimeButtonStyle())
                }
            }
            .padding(.vertical, 8)
        }
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }

    /// Two labelled secondary pills (nothing-hidden §1, owner 29 Nov): side by side, stacked when they don't fit (320pt).
    private var sendPills: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { sendLinks }
            VStack(alignment: .leading, spacing: 8) { sendLinks }
        }
    }

    @ViewBuilder private var sendLinks: some View {
        NavigationLink { SendView() } label: { Label("Send music", systemImage: "paperplane") }
            .buttonStyle(SecondaryPillStyle())
        NavigationLink { SentView() } label: { Label("Sent", systemImage: "checklist") }
            .buttonStyle(SecondaryPillStyle())
    }

    private var playingFromCrate: Bool {
        guard let id = player.trackID, player.playing else { return false }
        return tracks.contains { $0.id == id }
    }

    // MARK: Tracks

    private func tracksSection(_ crate: CrateInfo) -> some View {
        Section {
            ForEach(Array(crate.tracks.enumerated()), id: \.element.id) { index, t in
                row(t, number: index + 1, crate: crate)
                    .listRowBackground(Color.boothBlack)
                    .listRowSeparatorTint(Color.boothLine)
                    .swipeActions(edge: .leading) {
                        Button { Task { await save([t], folder: nil) } } label: { Label("Download", systemImage: "arrow.down.to.line") }
                            .tint(Color.boothRaised)
                    }
                    .swipeActions(edge: .trailing) {
                        if crate.canMark, t.setsOk, !t.playedOut {
                            Button { askPlayedOut([t]) } label: { Label("Played it out", systemImage: "checkmark") }
                                .tint(Color.boothRaised)
                        }
                    }
            }
        } header: {
            HStack {
                Text("Tracks").font(.footnote.weight(.semibold)).foregroundStyle(Color.mute)
                Spacer()
                if crate.canMark, crate.tracks.contains(where: { $0.setsOk && !$0.playedOut }) {
                    Button("Mark what I played") { sheet = .markPlayed }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Color.mute)
                        .frame(minHeight: 44)
                }
            }
            .textCase(nil)
        }
    }

    private func row(_ t: CrateTrack, number: Int, crate: CrateInfo) -> some View {
        let on = player.trackID == t.id
        let lines = typeSize.isAccessibilitySize ? nil : 1
        return HStack(spacing: 10) {
            Button { Task { await play(t) } } label: {
                HStack(spacing: 10) {
                    Group {
                        if on { Image(systemName: player.playing ? "pause.fill" : "play.fill").font(.caption) }
                        else { Text("\(number)").font(.footnote).monospacedDigit() }
                    }
                    .foregroundStyle(on ? Color.bone : Color.mute)
                    .frame(width: 24)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                        Text(Crate.detail(t)).font(.caption).foregroundStyle(Color.mute).monospacedDigit().lineLimit(lines)
                        StatusTag(track: t)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(on && player.playing ? "Pauses this track" : "Plays this track")
            if crate.canMark, t.setsOk || t.playedOut {
                PlayedOutButton(title: t.title, done: t.playedOut) { askPlayedOut([t]) }
            }
            Menu {
                trackMenu(t, crate: crate)
            } label: {
                Image(systemName: "ellipsis").font(.body.weight(.semibold)).foregroundStyle(Color.mute)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("More for \(t.title)")
        }
        .frame(minHeight: 60)
        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
    }

    @ViewBuilder private func trackMenu(_ t: CrateTrack, crate: CrateInfo) -> some View {
        if crate.canMark, !t.playedOut, !t.setsOk {
            Text("Evaluation only: ask \(t.sender) before playing it out.")
        }
        Button { Task { await save([t], folder: nil) } } label: { Label("Download this track", systemImage: "arrow.down.to.line") }
        if t.canReply {
            Button { sheet = .reply(t) } label: { Label("Reply to \(t.sender)", systemImage: "arrowshape.turn.up.left") }
        }
        Button { sheet = .details(t) } label: { Label("Details", systemImage: "info.circle") }
    }

    private var clearSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Button("Start a new batch") { confirmClear = true }
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Color.mute)
                    .frame(minHeight: 44)
                Text("Empties Prepare. Tracks stay Kept and still count toward your desk.")
                    .font(.caption).foregroundStyle(Color.faint)
            }
            .buttonStyle(.plain)
            .padding(.vertical, 8)
        }
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }

    private var emptyState: some View {
        Section {
            Text("Tracks you keep in the Queue land here, ready to download with a playlist.")
                .font(.subheadline).foregroundStyle(Color.mute)
                .padding(.vertical, 8)
        }
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }

    private var errorState: some View {
        Section {
            VStack(alignment: .leading, spacing: 12) {
                Text("Your crate couldn't load. Check your connection and try again.").foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }.buttonStyle(FloorButtonStyle(prominent: false))
            }
            .padding(.vertical, 8)
        }
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }

    // MARK: Sheets

    @ViewBuilder private func sheetView(_ item: PrepareSheet) -> some View {
        switch item {
        case .download:
            DownloadCrateSheet(count: tracks.count) { folder, playlist in
                sheet = nil
                Task { await save(tracks, folder: folder, playlist: playlist) }
            }
        case .details(let t):
            DetailsSheet(track: t)
        case .reply(let t):
            ReplySheet(track: t) { text in await reply(t, text) }
        case .markPlayed:
            MarkPlayedSheet(tracks: tracks.filter { $0.setsOk && !$0.playedOut }) { picked in
                sheet = nil
                // Let the sheet finish closing before the confirm opens over the page.
                Task { try? await Task.sleep(nanoseconds: 400_000_000); askPlayedOut(picked) }
            }
        case .export(let target, let ids):
            ExportPicker(url: target) { saved in
                sheet = nil
                Task { await finishSave(saved: saved, target: target, ids: ids) }
            }
            .ignoresSafeArea()
        }
    }

    // MARK: Actions

    private func load() async {
        do {
            crate = try await session.access { try await APIClient.shared.prepare(token: $0) }
            failed = false
        } catch {
            if crate == nil { failed = true }
        }
    }

    private func play(_ t: CrateTrack) async {
        playOrder = []
        await start(t)
    }

    private func start(_ t: CrateTrack) async {
        do {
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: t.id, token: $0) }
            player.toggle(t.floorTrack, url: url)
        } catch {
            notice = Notice("That track couldn't play. Try again.", error: true)
        }
    }

    private func togglePlayAll() async {
        if playingFromCrate { player.pause(); return }
        if let id = player.trackID, tracks.contains(where: { $0.id == id }) { player.resume(); return }
        await playAll(shuffled: false)
    }

    private func playAll(shuffled: Bool) async {
        let order = shuffled ? tracks.map(\.id).shuffled() : tracks.map(\.id)
        guard let first = order.first, let t = tracks.first(where: { $0.id == first }) else { return }
        playOrder = order
        if player.trackID == t.id { player.stop() }
        await start(t)
    }

    private func playNext(after id: Int) async {
        guard let i = playOrder.firstIndex(of: id), i + 1 < playOrder.count,
              let next = tracks.first(where: { $0.id == playOrder[i + 1] }) else { return }
        await start(next)
    }

    private func markPlayedOut(_ picked: [CrateTrack]) async {
        guard !picked.isEmpty else { return }
        // Shown at once; a refused save takes it back and says so.
        setPlayedOut(picked.map(\.id), true)
        var failedNames: [String] = []
        for t in picked {
            do { try await session.access { try await APIClient.shared.playedOut(trackID: t.id, token: $0) } }
            catch { failedNames.append(t.title); setPlayedOut([t.id], false) }
        }
        if failedNames.isEmpty {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            notice = Notice(picked.count == 1 ? "\(picked[0].sender) will hear their track was played out"
                                              : "\(picked.count) senders will hear their tracks were played out")
        } else {
            notice = Notice("Couldn't save that for \(failedNames.joined(separator: ", ")). Nothing changed. Try again.", error: true)
        }
    }

    private func setPlayedOut(_ ids: [Int], _ value: Bool) {
        guard var c = crate else { return }
        for i in c.tracks.indices where ids.contains(c.tracks[i].id) { c.tracks[i].playedOut = value }
        crate = c
    }

    private func clear() async {
        let n = tracks.count
        do {
            try await session.access { try await APIClient.shared.clearCrate(token: $0) }
            player.stop()
            crate?.tracks = []
            notice = Notice("New batch started. The \(n) track\(n == 1 ? " is" : "s are") still Kept.")
        } catch {
            notice = Notice("Prepare wasn't emptied, so nothing changed. Check your connection and try again.", error: true)
        }
    }

    private func reply(_ t: CrateTrack, _ text: String) async -> ReplyOutcome? {
        do {
            let r = try await session.access { try await APIClient.shared.reply(trackID: t.id, body: text, token: $0) }
            if r.status != "refused" { sheet = nil; notice = Notice(r.message) }
            return r
        } catch {
            return ReplyOutcome(status: "refused", message: "Not sent. Check your connection and try again.")
        }
    }

    /// Fetches each original into a new folder in the app's temporary space, adds an M3U8 playlist when asked, then
    /// hands the folder (or the one file) to Files. Nothing is marked Downloaded until Files has saved it.
    private func save(_ list: [CrateTrack], folder: String?, playlist: Bool = false) async {
        guard !list.isEmpty else { return }
        let name = Crate.safeFileName(folder ?? "", fallback: "FloorTest set")
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let dir = folder == nil ? root : root.appendingPathComponent(name, isDirectory: true)
        saving = CrateSave(done: 0, total: list.count)
        defer { saving = nil }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var files: [(CrateTrack, String)] = []
            for t in list {
                let link = try await session.access { try await APIClient.shared.downloadLink(trackID: t.id, token: $0) }
                guard let url = URL(string: link.url), url.scheme == "https" else { throw FloorTestError.unsupportedResponse }
                let (tmp, response) = try await URLSession.shared.download(from: url)
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    throw FloorTestError.unsupportedResponse
                }
                var fileName = Crate.safeFileName(link.fileName, fallback: "Track \(t.id)")
                if files.contains(where: { $0.1 == fileName }) { fileName = "\(t.id) \(fileName)" }
                try FileManager.default.moveItem(at: tmp, to: dir.appendingPathComponent(fileName))
                files.append((t, fileName))
                saving?.done += 1
            }
            if playlist {
                try Crate.playlist(files.map { (track: $0.0, file: $0.1) })
                    .write(to: dir.appendingPathComponent("\(name).m3u8"), atomically: true, encoding: .utf8)
            }
            let target = folder == nil ? dir.appendingPathComponent(files[0].1) : dir
            sheet = .export(target, list.map(\.id))
        } catch {
            try? FileManager.default.removeItem(at: root)
            notice = Notice("The download didn't finish, so nothing was saved. Check your connection and try again.", error: true)
        }
    }

    private func finishSave(saved: Bool, target: URL, ids: [Int]) async {
        // The temporary copy goes either way: the whole UUID folder it sits in.
        defer {
            let tmp = FileManager.default.temporaryDirectory.standardizedFileURL.path
            var root = target.standardizedFileURL
            while root.deletingLastPathComponent().path != tmp, root.path.count > tmp.count { root.deleteLastPathComponent() }
            if root.path.hasPrefix(tmp), root.path != tmp { try? FileManager.default.removeItem(at: root) }
        }
        guard saved else { return }
        for id in ids { try? await session.access { try await APIClient.shared.markDownloaded(trackID: id, token: $0) } }
        if var c = crate {
            for i in c.tracks.indices where ids.contains(c.tracks[i].id) { c.tracks[i].downloaded = true }
            crate = c
        }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        notice = Notice(ids.count == 1 ? "Saved to Files. The sender is told their original was downloaded."
                                       : "\(ids.count) tracks saved to Files. Senders are told their originals were downloaded.")
    }

    static func clearLine(_ count: Int) -> String {
        let one = count == 1
        return "Prepare empties. The \(count) track\(one ? "" : "s") \(one ? "stays" : "stay") Kept, \(one ? "stays in its callout" : "stay in their callouts") and still \(one ? "counts" : "count") toward your desk. It frees no room."
    }
}

// MARK: - Pieces

enum PrepareSheet: Identifiable {
    case download, markPlayed
    case details(CrateTrack), reply(CrateTrack)
    case export(URL, [Int])

    var id: String {
        switch self {
        case .download: "download"
        case .markPlayed: "mark"
        case .details(let t): "details-\(t.id)"
        case .reply(let t): "reply-\(t.id)"
        case .export(let url, _): "export-\(url.path)"
        }
    }
}

struct Notice: Equatable {
    let text: String
    let error: Bool
    init(_ text: String, error: Bool = false) { self.text = text; self.error = error }
}

struct CrateSave: Equatable { var done: Int; let total: Int }

/// The one lime button on the page (The One Light Rule).
struct LimeButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(Color.onPrimary)
            .background(Color.cueLimeText)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.4)
            .contentShape(Rectangle())
    }
}

/// The crate's cover: four callout covers two by two, one whole when there are fewer, a plain square when none.
struct CrateCover: View {
    let urls: [URL]

    var body: some View {
        let tiles = urls.count >= 4 ? Array(urls.prefix(4)) : Array(urls.prefix(1))
        ZStack {
            RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.boothCard)
            if tiles.isEmpty {
                Image(systemName: "music.note.list").font(.system(size: 44)).foregroundStyle(Color.faint)
            } else if tiles.count == 4 {
                Grid(horizontalSpacing: 0, verticalSpacing: 0) {
                    GridRow { tile(tiles[0]); tile(tiles[1]) }
                    GridRow { tile(tiles[2]); tile(tiles[3]) }
                }
            } else {
                tile(tiles[0])
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func tile(_ url: URL) -> some View {
        Color.boothRaised
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                AsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() } else { Color.boothRaised }
                }
            }
            .clipped()
    }
}

/// The visible played-out check on each Prepare row (nothing-hidden rule, 29 Nov). Marking emails the sender and the
/// server has no undo, so a marked track shows a filled check that does nothing when tapped.
struct PlayedOutButton: View {
    let title: String
    let done: Bool
    let mark: () -> Void

    var body: some View {
        // Not .disabled: that dims the done state to grey. A done tap does nothing instead.
        Button { if !done { mark() } } label: {
            VStack(spacing: 2) {
                ZStack {
                    if done {
                        Circle().fill(Color.bone)
                        Image(systemName: "checkmark").font(.caption2.weight(.bold)).foregroundStyle(Color.boothBlack)
                    } else {
                        Circle().strokeBorder(Color.boothField, lineWidth: 1.5)
                    }
                }
                .frame(width: 24, height: 24)
                Text(done ? "Played out" : "Mark played")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(done ? Color.bone : Color.mute)
                    .lineLimit(1)
                    .fixedSize()
            }
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Done does nothing on tap, so VoiceOver reads it as a status, not a button.
        .accessibilityRemoveTraits(done ? .isButton : [])
        .accessibilityAddTraits(done ? .isStaticText : [])
        .accessibilityLabel(done ? "\(title), played out" : "Mark \(title) played out")
        .accessibilityHint(done ? "" : "Tells the sender you played it out")
    }
}

/// Played out (lime), Downloaded (with a tick) or Kept.
struct StatusTag: View {
    let track: CrateTrack
    var body: some View {
        if track.playedOut {
            Text("Played out").font(.caption.weight(.semibold)).foregroundStyle(Color.cueLimeText)
        } else if track.downloaded {
            Label("Downloaded", systemImage: "checkmark").font(.caption).foregroundStyle(Color.mute)
        } else {
            Text("Kept").font(.caption).foregroundStyle(Color.mute)
        }
    }
}

struct NoticeBar: View {
    let notice: Notice
    let dismiss: () -> Void
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: notice.error ? "exclamationmark.circle" : "checkmark.circle")
                .foregroundStyle(notice.error ? Color.danger : Color.bone)
            Text(notice.text).font(.footnote).foregroundStyle(Color.bone).frame(maxWidth: .infinity, alignment: .leading)
            Button(action: dismiss) { Image(systemName: "xmark").frame(width: 44, height: 44) }
                .foregroundStyle(Color.mute)
                .accessibilityLabel("Dismiss")
        }
        .padding(.leading, 14)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.boothRaised))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .task(id: notice.text) {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            dismiss()
        }
    }
}

struct SavingOverlay: View {
    let save: CrateSave
    var body: some View {
        VStack(spacing: 12) {
            ProgressView(value: Double(save.done), total: Double(max(save.total, 1))).tint(Color.bone)
            Text("Getting \(save.done) of \(save.total) originals").font(.footnote).foregroundStyle(Color.bone).monospacedDigit()
        }
        .padding(20)
        .frame(maxWidth: 280)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.boothRaised))
        .accessibilityElement(children: .combine)
    }
}

/// Download crate: a folder name and whether to add an M3U8 playlist, then the originals go to Files.
struct DownloadCrateSheet: View {
    let count: Int
    let start: (String, Bool) -> Void
    @State private var name = "FloorTest set \(Date().formatted(.dateTime.day().month(.abbreviated)))"
    @State private var playlist = true
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Folder name", text: $name).font(.body)
                } header: { Text("Folder name") } footer: {
                    Text("The original files in a new folder, saved where you choose in Files. Senders are told their original was downloaded.")
                }
                Section {
                    Toggle("Add an M3U8 playlist", isOn: $playlist).tint(Color.cueLimeText)
                } footer: { Text("Most DJ apps open it, with the tracks in the crate's order.") }
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle("Download crate")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .safeAreaInset(edge: .bottom) {
                Button("Download \(count) \(count == 1 ? "track" : "tracks")") { start(name, playlist) }
                    .buttonStyle(LimeButtonStyle())
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    .padding(16)
            }
        }
        .presentationDetents([.medium, .large])
    }
}

struct DetailsSheet: View {
    let track: CrateTrack
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                ForEach(Crate.facts(track), id: \.0) { k, v in
                    LabeledContent(k) { Text(v).foregroundStyle(Color.bone).multilineTextAlignment(.trailing) }
                        .foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothCard)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(track.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

struct ReplySheet: View {
    let track: CrateTrack
    let send: (String) async -> ReplyOutcome?
    @State private var text = ""
    @State private var sending = false
    @State private var refused: String?
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextEditor(text: $text)
                    .focused($focused)
                    .font(.body)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(minHeight: 160)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.boothCard))
                    .accessibilityLabel("Message to \(track.sender)")
                Text("Sent by email.").font(.footnote).foregroundStyle(Color.mute)
                if let refused { Text(refused).font(.footnote).foregroundStyle(Color.danger) }
                Spacer()
            }
            .padding(16)
            .background(Color.boothBlack)
            .navigationTitle("Reply to \(track.sender)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(sending) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(sending ? "Sending…" : "Send reply") {
                        sending = true
                        Task {
                            let r = await send(String(text.prefix(4000)))
                            sending = false
                            if r?.status == "refused" { refused = r?.message }
                        }
                    }
                    .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(sending)
    }
}

/// Mark what I played: tick the kept tracks you played out; each sender hears it.
struct MarkPlayedSheet: View {
    let tracks: [CrateTrack]
    let mark: ([CrateTrack]) -> Void
    @State private var picked: Set<Int> = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(tracks) { t in
                Button {
                    if picked.contains(t.id) { picked.remove(t.id) } else { picked.insert(t.id) }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: picked.contains(t.id) ? "checkmark.circle.fill" : "circle")
                            .font(.title3)
                            .foregroundStyle(picked.contains(t.id) ? Color.bone : Color.faint)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(t.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                            Text(Crate.detail(t)).font(.caption).foregroundStyle(Color.mute)
                        }
                    }
                    .frame(minHeight: 48)
                }
                .listRowBackground(Color.boothCard)
                .accessibilityAddTraits(picked.contains(t.id) ? .isSelected : [])
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle("Mark what I played")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .safeAreaInset(edge: .bottom) {
                Button(picked.isEmpty ? "Pick what you played" : "Tell \(picked.count) \(picked.count == 1 ? "sender" : "senders")") {
                    mark(tracks.filter { picked.contains($0.id) })
                }
                .buttonStyle(LimeButtonStyle())
                .disabled(picked.isEmpty)
                .padding(16)
            }
        }
    }
}

/// Files' own "save to" picker for the downloaded folder or file.
struct ExportPicker: UIViewControllerRepresentable {
    let url: URL
    let done: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let done: (Bool) -> Void
        init(done: @escaping (Bool) -> Void) { self.done = done }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(!urls.isEmpty) }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(false) }
    }
}

/// A labelled secondary pill: bordered card, 44pt tall, full capsule.
struct SecondaryPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.bone)
            .lineLimit(1)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Capsule().fill(Color.boothCard))
            .overlay(Capsule().stroke(Color.boothLine, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.75 : 1)
            .contentShape(Capsule())
    }
}
