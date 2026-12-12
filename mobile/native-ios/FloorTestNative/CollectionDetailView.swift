import PhotosUI
import SwiftUI
import UIKit

/// One callout's tracks, newest first (board #327/#405 try): the big cover on top (tap it to change it), its state and
/// counts, Shuffle, Play all and Share, then numbered rows. Tap a track to play or pause it on the shared player.
struct CollectionDetailView: View {
    let summary: CollectionSummary
    /// From GET /api/v1/collections `canCreate`: the people who may edit callouts may change their covers.
    var canEditCover = false
    /// A cover changed on this page (nil inside: removed); until then the list's own covers[0].
    @State private var changedCover: String??
    @State private var askingCover = false
    @State private var coverBusy = false
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [CollectionDetail.Track]?
    @State private var failed = false
    @State private var playError: String?
    @State private var searching = false
    @State private var query = ""
    @State private var shareLink: URL?
    @State private var sharing = false
    @Environment(\.openInQueue) private var openInQueue
    @State private var toast: SettingsToast?
    @State private var saving: CollectionDetail.Track?
    @State private var saved: (track: CollectionDetail.Track, file: URL)?
    @State private var noting: CollectionDetail.Track?
    @State private var moving: CollectionDetail.Track?
    /// The desk has a team (#1004): the ··· menu adds Shortlist and Comment for the team.
    @State private var team = false
    @State private var commenting: CollectionDetail.Track?
    @State private var shortlisting: Int?

    private var cover: String? { changedCover ?? summary.covers?.first }

    var body: some View {
        ScrollViewReader { scroller in
        List {
            // At the top, so the keyboard never covers it.
            if searching {
                FolderSearchField(placeholder: "Search this callout", text: $query)
                    .listRowBackground(Color.boothCard)
                    .id(FolderSearchField.rowID)
            }
            // While searching the header steps aside, so the matches sit right under the search line.
            if !searching {
            Section {
                FolderHeader(
                    art: cover, initials: summary.initials, seed: summary.id, kind: "Callout", name: summary.name,
                    line: summary.stateWords, meta: summary.countsLine,
                    canChangeCover: canEditCover, coverBusy: coverBusy, canPlay: !(tracks ?? []).isEmpty,
                    playing: playingHere, onCover: { askingCover = true },
                    onShuffle: { Task { await shuffle() } }, onPlay: { Task { await togglePlayAll() } }
                ) {
                    // Your link opens only the active callout, so only that one gets a card (board #347).
                    if shareable {
                        Button { Task { await openShare() } } label: { FolderRoundLabel(systemImage: "square.and.arrow.up") }
                            .accessibilityLabel("Share this callout")
                    } else {
                        FolderRoundSpacer()
                    }
                }
                .listRowBackground(Color.boothBlack)
                .listRowSeparator(.hidden)
                ForEach([playError].compactMap { $0 }, id: \.self) { problem in
                    Text(problem).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
            }
            }
            if let tracks {
                let shown = tracks.filter { FolderSearch.matches(query, title: $0.title, artist: $0.artist) }
                if tracks.isEmpty {
                    Text("Nothing in this callout yet.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else if shown.isEmpty {
                    Text("No tracks match that search.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(shown) { t in
                        HStack(spacing: 0) {
                            Button { Task { await start(tracks, at: tracks.firstIndex(of: t) ?? 0) } } label: { row(t, number: (tracks.firstIndex(of: t) ?? 0) + 1) }
                                .buttonStyle(.plain)
                                .contextMenu { menu(t) }
                            TrackMenuButton(title: t.title) { menu(t) }
                        }
                        .listRowBackground(Color.boothBlack)
                        .listRowSeparatorTint(Color.boothLine)
                    }
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("This callout couldn't load. Check your connection and try again.")
                        .foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .listRowBackground(Color.boothBlack)
            } else {
                ForEach(0..<4, id: \.self) { _ in CollectionSkeletonRow().listRowBackground(Color.boothBlack) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .onChange(of: searching) { on in if on { scroller.scrollTo(FolderSearchField.rowID, anchor: .top) } }
        }
        .navigationTitle(summary.name)
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .toolbar { FolderSearchButton(searching: $searching, query: $query) }
        // The list's covers[0] may be a track's art, not the callout's own, so Remove shows once one is set here.
        .modifier(CoverChanging(kind: .callout, id: summary.id, art: cover, canRemove: (changedCover ?? nil) != nil,
                                asking: $askingCover, busy: $coverBusy, onChange: { changedCover = .some($0) }))
        .sheet(isPresented: $sharing) {
            if let shareLink { ShareCardSheet(link: shareLink, collections: [summary], onShared: {}).environmentObject(session) }
        }
        .sheet(isPresented: Binding(get: { saved != nil }, set: { if !$0 { saved = nil } })) {
            if let saved {
                ExportPicker(url: saved.file) { ok in
                    let track = saved.track
                    self.saved = nil
                    // Files keeps its own copy; the temporary one goes, saved or cancelled.
                    TempExport.cleanUp(saved.file)
                    if ok { Task { try? await session.access { try await APIClient.shared.markDownloaded(trackID: track.id, token: $0) } } }
                }
            }
        }
        .sheet(item: $noting) { t in
            NoteSheet(track: t) { toast = SettingsToast(text: TrackMenu.noteSaved) }.environmentObject(session)
        }
        .sheet(item: $commenting) { t in
            TeamCommentsSheet(track: t) { Task { await load() } }.environmentObject(session)
        }
        .sheet(item: $moving) { t in
            MoveToCalloutSheet(track: t, from: summary.id) { callout in
                tracks?.removeAll { $0.id == t.id }
                toast = SettingsToast(text: TrackMenu.moved(t.title, to: callout.name))
            }
            .environmentObject(session)
        }
        .settingsToast($toast)
        .refreshable { await load() }
        .task { if tracks == nil { await load() } }
    }

    /// The track's ··· menu (track-menus spec v2), in its groups: go to it, answer, use it, organise. Only the items
    /// the app can do today; the server checks every one.
    @ViewBuilder private func menu(_ t: CollectionDetail.Track) -> some View {
        if TrackMenu.opensInQueue(decision: t.decision) {
            Section {
                Button { openInQueue(t.id) } label: { Label(TrackMenu.openInQueue, systemImage: "tray.full") }
            }
        }
        Section {
            Button { noting = t } label: { Label(TrackMenu.addNote, systemImage: "note.text") }
        }
        if team {
            Section(TrackMenu.teamNote) {
                Button { Task { await toggleShortlist(t) } } label: {
                    if let name = t.shortlistedBy {
                        Label(TrackMenu.shortlisted(by: name), systemImage: "star.fill")
                    } else {
                        Label(TrackMenu.shortlist, systemImage: "star")
                    }
                }
                .disabled(shortlisting != nil)
                Button { commenting = t } label: { Label(TrackMenu.commentForTeam, systemImage: "text.bubble") }
            }
        }
        Section {
            Button { Task { await download(t) } } label: { Label(TrackMenu.download, systemImage: "arrow.down.to.line") }
                .disabled(saving != nil)
            if let link = APIClient.shared.queueLink(trackID: t.id) {
                Button {
                    UIPasteboard.general.url = link
                    toast = SettingsToast(text: TrackMenu.linkCopied)
                } label: { Label(TrackMenu.copyLink, systemImage: "link") }
            }
        }
        Section {
            Button { moving = t } label: { Label(TrackMenu.moveToCallout, systemImage: "folder") }
        }
    }

    /// Shortlist for the team, or take it off; the list re-reads so the label shows who shortlisted it.
    private func toggleShortlist(_ t: CollectionDetail.Track) async {
        guard shortlisting == nil else { return }
        shortlisting = t.id
        defer { shortlisting = nil }
        do {
            _ = try await session.access { try await APIClient.shared.toggleShortlist(trackID: t.id, token: $0) }
            await load()
        } catch FloorTestError.message(let m) {
            toast = SettingsToast(text: m)
        } catch {
            toast = SettingsToast(text: TrackMenu.failed)
        }
    }

    /// The original, fetched to the app's temporary space, then handed to Files. Marked Downloaded once Files saved it.
    private func download(_ t: CollectionDetail.Track) async {
        guard saving == nil else { return }
        saving = t
        defer { saving = nil }
        var made: URL?
        do {
            let link = try await session.access { try await APIClient.shared.downloadLink(trackID: t.id, token: $0) }
            guard let url = URL(string: link.url), url.scheme == "https" else { throw FloorTestError.unsupportedResponse }
            let (tmp, response) = try await APIClient.fileSession.download(from: url)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw FloorTestError.unsupportedResponse
            }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            made = dir
            let file = dir.appendingPathComponent(Crate.safeFileName(link.fileName, fallback: "Track \(t.id)"))
            try FileManager.default.moveItem(at: tmp, to: file)
            saved = (t, file)
        } catch {
            // A download or move that stopped partway leaves nothing behind.
            if let made { try? FileManager.default.removeItem(at: made) }
            toast = SettingsToast(text: TrackMenu.failed, isError: true)
        }
    }

    private var shareable: Bool {
        ShareCard.targets([summary], now: Date.now.timeIntervalSince1970 * 1000).contains(.callout(id: summary.id, name: summary.name))
    }

    private var playingHere: Bool {
        guard let id = player.trackID, player.playing else { return false }
        return (tracks ?? []).contains { $0.id == id }
    }

    private func row(_ t: CollectionDetail.Track, number: Int) -> some View {
        // The sender shows when it isn't the artist, as the old row did ("from …").
        let who = t.sender.isEmpty || t.sender == t.artist ? t.artist : "\(t.artist) · from \(t.sender)"
        return FolderRow(number: number, on: player.trackID == t.id, playing: player.playing, title: t.title,
                         detail: who, tag: t.decisionLabel, length: TrackLength.text(t.duration))
    }

    private func load() async {
        do {
            let detail = try await session.access { try await APIClient.shared.collection(id: summary.id, token: $0) }
            tracks = detail.tracks
            team = detail.team == true
            failed = false
        } catch {
            if tracks == nil { failed = true }
        }
    }

    private func togglePlayAll() async {
        let list = tracks ?? []
        if playingHere { player.pause(); return }
        if let id = player.trackID, list.contains(where: { $0.id == id }) { player.resume(); return }
        await start(list, at: 0)
    }

    private func shuffle() async {
        let order = (tracks ?? []).shuffled()
        guard let first = order.first else { return }
        if player.trackID == first.id { player.stop() }
        await start(order, at: 0)
    }

    /// Plays `list` from `index`, the rest before and after it for Previous / Next.
    private func start(_ list: [CollectionDetail.Track], at index: Int) async {
        guard !list.isEmpty else { return }
        let items = list.map { track in
            PlayerItem(track: track.floorTrack.showingCover(cover)) {
                try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }
            }
        }
        let ok = await player.play(items, at: index, origin: .collection)
        playError = ok ? nil : "That track couldn't play. Try again."
    }

    /// The share card needs your link, read fresh from the server.
    private func openShare() async {
        let me = try? await session.access { try await APIClient.shared.me(token: $0) }
        guard let link = me?.handle.flatMap({ PublicLink.url(host: APIClient.shared.host, handle: $0) }) else {
            playError = "Your link couldn't load. Check your connection and try again."
            return
        }
        playError = nil
        shareLink = link
        sharing = true
    }
}

/// One project's tracks, newest first: the desk's own files (board #327/#405 try). The big cover on top (tap it to
/// change it), Shuffle, Play all and a ··· menu, then numbered rows. Library tracks play from their own route and use
/// the player's library slot, so they never count as listens.
struct ProjectDetailView: View {
    let project: ProjectSummary
    /// The desk's project folders, for Move to folder.
    var folders: [ProjectFolder] = []
    /// Rename and Move to folder: the owner and A&R / Admin, once the server sends folders (#382).
    var canOrganise = false
    /// Called after a rename or move is saved, so the projects list reloads even if it was shown before the save landed.
    var onSaved: () -> Void = {}
    /// The name and folder after a change on this page; until then the list's.
    @State private var saved: ProjectSummary?
    @State private var renaming = false
    @State private var draftName = ""
    @State private var savingName = false
    @State private var renameProblem: String?
    @State private var organiseProblem: String?
    private var current: ProjectSummary { saved ?? project }
    /// From GET /api/v1/projects `canCreate`: the owner or an A&R / Admin may change project covers.
    var canEditCover = false
    /// A cover changed on this page (nil inside: removed); until then the list's own art.
    @State private var changedArt: String??
    @State private var askingCover = false
    @State private var coverBusy = false
    private var art: String? { changedArt ?? project.art }
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [ProjectTrack]?
    @State private var failed = false
    @State private var playError: String?
    @State private var searching = false
    @State private var query = ""
    @State private var toast: SettingsToast?
    @State private var adding = false

    var body: some View {
        ScrollViewReader { scroller in
        List {
            // At the top, so the keyboard never covers it.
            if searching {
                FolderSearchField(placeholder: "Search this project", text: $query)
                    .listRowBackground(Color.boothCard)
                    .id(FolderSearchField.rowID)
            }
            // While searching the header steps aside, so the matches sit right under the search line.
            if !searching {
            Section {
                FolderHeader(
                    art: art, initials: project.initials, seed: project.id, kind: "Project", name: current.name,
                    line: "Your project", meta: current.note,
                    canChangeCover: canEditCover, coverBusy: coverBusy, canPlay: !(tracks ?? []).isEmpty,
                    playing: playingHere, onCover: { askingCover = true },
                    onName: canOrganise ? { startRename() } : nil,
                    onShuffle: { Task { await shuffle() } }, onPlay: { Task { await togglePlayAll() } }
                ) {
                    if canOrganise || canEditCover {
                        Menu { options } label: { FolderRoundLabel(systemImage: "ellipsis") }
                            .accessibilityLabel("Project options")
                    } else {
                        FolderRoundSpacer()
                    }
                }
                .listRowBackground(Color.boothBlack)
                .listRowSeparator(.hidden)
                ForEach([organiseProblem, playError].compactMap { $0 }, id: \.self) { problem in
                    Text(problem).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
            }
            }
            if let tracks {
                let shown = tracks.filter { FolderSearch.matches(query, title: $0.title, artist: $0.artist) }
                if tracks.isEmpty {
                    Text("Nothing in this project yet.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else if shown.isEmpty {
                    Text("No tracks match that search.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(shown) { t in
                        HStack(spacing: 0) {
                            Button { Task { await start(tracks, at: tracks.firstIndex(of: t) ?? 0) } } label: { row(t, number: (tracks.firstIndex(of: t) ?? 0) + 1) }
                                .buttonStyle(.plain)
                                .contextMenu { menu(t) }
                            TrackMenuButton(title: t.title) { menu(t) }
                        }
                        .listRowBackground(Color.boothBlack)
                        .listRowSeparatorTint(Color.boothLine)
                    }
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("This project couldn't load. Check your connection and try again.")
                        .foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .listRowBackground(Color.boothBlack)
            } else {
                ForEach(0..<4, id: \.self) { _ in CollectionSkeletonRow().listRowBackground(Color.boothBlack) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .onChange(of: searching) { on in if on { scroller.scrollTo(FolderSearchField.rowID, anchor: .top) } }
        }
        .navigationTitle(current.name)
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .toolbar { FolderSearchButton(searching: $searching, query: $query) }
        .ftDialog(isPresented: $renaming) {
            FTDialogCard(title: "Rename project", primaryTitle: "Save",
                         primaryEnabled: NewCollectionName.valid(draftName) != nil, busy: savingName,
                         problem: renameProblem, onPrimary: { Task { await rename() } },
                         onCancel: { withoutSlide { renaming = false } }) {
                FTDialogField(placeholder: "Project name", text: $draftName,
                              maxLength: NewCollectionName.maxLength) { Task { await rename() } }
            }
        }
        // A project's art is only ever its own cover (the server builds none from tracks), so Remove shows with it.
        .modifier(CoverChanging(kind: .project, id: project.id, art: art, canRemove: art != nil,
                                asking: $askingCover, busy: $coverBusy, onChange: { changedArt = .some($0) }))
        .settingsToast($toast)
        .refreshable { await load() }
        .task { if tracks == nil { await load() } }
    }

    @ViewBuilder private var options: some View {
        if canEditCover {
            Button { askingCover = true } label: { Label(art == nil ? "Add a cover" : "Change cover", systemImage: "photo") }
        }
        if canOrganise {
            Button { startRename() } label: { Label("Rename", systemImage: "character.cursor.ibeam") }
            Menu {
                Picker("Folder", selection: Binding(get: { current.folderId }, set: { id in Task { await move(to: id) } })) {
                    Text("No folder").tag(Int?.none)
                    ForEach(folders) { Text($0.name).tag(Int?.some($0.id)) }
                }
            } label: { Label("Move to folder", systemImage: "folder") }
        }
    }

    /// The track's ··· menu (track-menus spec v1): anyone on the desk may add a copy to the review queue or Prepare;
    /// the track stays here. Rename, Move and Delete come with their app calls.
    @ViewBuilder private func menu(_ t: ProjectTrack) -> some View {
        Button { Task { await add(t, to: .review) } } label: { Label(TrackMenu.addToQueue, systemImage: "tray.and.arrow.down") }
        Button { Task { await add(t, to: .prepare) } } label: { Label(TrackMenu.addToPrepare, systemImage: "square.stack") }
    }

    private func add(_ t: ProjectTrack, to target: ProjectTrackTarget) async {
        guard !adding else { return }
        adding = true
        defer { adding = false }
        do {
            let r = try await session.access { try await APIClient.shared.addProjectTrack(t.id, to: target, token: $0) }
            toast = SettingsToast(text: TrackMenu.added(t.title, to: target, already: r.already))
        } catch FloorTestError.message(let words) {
            toast = SettingsToast(text: words, isError: true)
        } catch {
            toast = SettingsToast(text: TrackMenu.failed, isError: true)
        }
    }

    private var playingHere: Bool {
        guard let id = player.libraryTrackID, player.playing else { return false }
        return (tracks ?? []).contains { $0.id == id }
    }

    private func row(_ t: ProjectTrack, number: Int) -> some View {
        FolderRow(number: number, on: player.libraryTrackID == t.id, playing: player.playing, title: t.title,
                  detail: t.artist, tag: nil, length: TrackLength.text(t.duration))
    }

    private func startRename() {
        draftName = current.name
        renameProblem = nil
        withoutSlide { renaming = true }
    }

    /// Stays open while saving; closes on success, shows the server's words in the pop-up if it says no.
    private func rename() async {
        guard !savingName, let clean = NewCollectionName.valid(draftName) else { return }
        guard clean != current.name else { withoutSlide { renaming = false }; return }
        savingName = true
        defer { savingName = false }
        await save(ProjectChange(name: clean))
        if let organiseProblem { renameProblem = organiseProblem } else { withoutSlide { renaming = false } }
    }

    private func move(to folder: Int?) async {
        guard folder != current.folderId else { return }
        await save(ProjectChange(folder: .some(folder)))
    }

    private func save(_ change: ProjectChange) async {
        do {
            saved = try await session.access { try await APIClient.shared.updateProject(id: project.id, change: change, token: $0) }
            organiseProblem = nil
            onSaved()
        } catch {
            organiseProblem = error.localizedDescription
        }
    }

    private func load() async {
        do {
            tracks = try await session.access { try await APIClient.shared.projectTracks(id: project.id, token: $0) }
            failed = false
        } catch {
            if tracks == nil { failed = true }
        }
    }

    private func togglePlayAll() async {
        let list = tracks ?? []
        if playingHere { player.pause(); return }
        if let id = player.libraryTrackID, list.contains(where: { $0.id == id }) { player.resume(); return }
        await start(list, at: 0)
    }

    private func shuffle() async {
        let order = (tracks ?? []).shuffled()
        guard let first = order.first else { return }
        if player.libraryTrackID == first.id { player.stop() }
        await start(order, at: 0)
    }

    /// Plays `list` from `index`, the rest before and after it for Previous / Next.
    private func start(_ list: [ProjectTrack], at index: Int) async {
        guard !list.isEmpty else { return }
        let items = list.map { track in
            PlayerItem(track: track.floorTrack.showingCover(art), library: true) {
                try await session.access { try await APIClient.shared.projectAudioURL(trackID: track.id, token: $0) }
            }
        }
        let ok = await player.play(items, at: index, origin: .project)
        playError = ok ? nil : "That track couldn't play. Try again."
    }
}

// MARK: Covers (board #386)

/// Turns a picked photo (often HEIC) into a JPEG the cover route takes, no larger than `CoverUpload.maxSide`, at the
/// highest of `CoverUpload.qualities` that fits `CoverUpload.maxBytes`.
enum CoverPhoto {
    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let fit = CoverUpload.fitted(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let size = CGSize(width: fit.width, height: fit.height)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return CoverUpload.qualities.lazy.compactMap { drawn.jpegData(compressionQuality: $0) }
            .first { $0.count <= CoverUpload.maxBytes }
    }

    /// Reads a PhotosPicker choice. PhotosPicker runs outside the app, so no photo-library permission is asked.
    static func load(_ item: PhotosPickerItem) async -> Data? {
        guard let data = try? await item.loadTransferable(type: Data.self) else { return nil }
        return jpeg(from: data)
    }

    static let unreadable = "That photo couldn't be used. Try another one."
}

/// The create sheets' optional cover: pick a photo, see it small, change or remove it. Uploads after the item exists.
struct CoverPickRow: View {
    @Binding var jpeg: Data?
    @State private var item: PhotosPickerItem?
    @State private var problem: String?

    var body: some View {
        PhotosPicker(selection: $item, matching: .images) {
            HStack(spacing: 12) {
                preview
                Text(jpeg == nil ? "Add a cover" : "Change cover").foregroundStyle(Color.bone)
                Spacer()
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .onChange(of: item) { new in
            guard let new else { return }
            Task {
                if let picked = await CoverPhoto.load(new) { jpeg = picked; problem = nil } else { problem = CoverPhoto.unreadable }
            }
        }
        if jpeg != nil {
            Button("Remove cover", role: .destructive) { jpeg = nil; item = nil }
                .frame(minHeight: 44)
        }
        if let problem {
            Text(problem).font(.footnote).foregroundStyle(Color.danger)
        }
    }

    @ViewBuilder private var preview: some View {
        if let jpeg, let image = UIImage(data: jpeg) {
            Image(uiImage: image).resizable().scaledToFill()
                .frame(width: 44, height: 44)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .accessibilityHidden(true)
        } else {
            RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.boothRaised)
                .frame(width: 44, height: 44)
                .overlay(Image(systemName: "photo").foregroundStyle(Color.mute))
                .accessibilityHidden(true)
        }
    }
}

/// The square cover at the top of a callout or project page; with no cover of its own, its colour cover (or initials
/// where no seed is given).
struct CoverHeader: View {
    let art: String?
    let initials: String
    var seed: Int?
    var side: CGFloat = 232
    @EnvironmentObject var session: SessionStore
    @Environment(\.displayScale) private var displayScale
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Color.boothRaised
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else if art == nil, let seed {
                CoverGradientView(index: CoverGradient.index(for: seed))
            } else if art == nil {
                Text(initials).font(.system(size: 44, weight: .semibold)).foregroundStyle(Color.faint)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
        .accessibilityHidden(true)
        .task(id: art) { await load() }
    }

    private func load() async {
        guard let url = APIClient.shared.artURL(art, size: .large) else { image = nil; return }
        guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
              !Task.isCancelled
        else { return }
        image = QueueArtLoader.image(data, side: side, scale: displayScale)
    }
}

/// Changing a callout's or project's cover: tapping the cover (or Change cover in the menu) opens the Cover sheet.
struct CoverChanging: ViewModifier {
    let kind: CoverUpload.Kind
    let id: Int
    let art: String?
    let canRemove: Bool
    @Binding var asking: Bool
    @Binding var busy: Bool
    let onChange: (String?) -> Void
    @EnvironmentObject var session: SessionStore
    @State private var open = false

    func body(content: Content) -> some View {
        content
            .onChange(of: asking) { ask in
                guard ask else { return }
                asking = false
                open = true
            }
            .sheet(isPresented: $open) {
                CoverSheet(kind: kind, id: id, art: art, canRemove: canRemove, busy: $busy, onChange: onChange)
                    .environmentObject(session)
            }
    }
}

// MARK: Page parts (board #327/#405)

/// The top of a project or callout page: the big centred cover, the name, two lines, then Shuffle, Play all and one
/// more round button. Tapping the cover changes it for people who may; there is no pen badge on it (owner, 7 Dec).
struct FolderHeader<Extra: View>: View {
    let art: String?
    let initials: String
    /// Picks the colour cover shown while there is no cover of its own.
    let seed: Int
    let kind: String
    let name: String
    let line: String
    let meta: String
    let canChangeCover: Bool
    let coverBusy: Bool
    let canPlay: Bool
    let playing: Bool
    let onCover: () -> Void
    var onName: (() -> Void)? = nil
    let onShuffle: () -> Void
    let onPlay: () -> Void
    @ViewBuilder let extra: () -> Extra

    var body: some View {
        VStack(spacing: 16) {
            cover
            VStack(spacing: 4) {
                Text(kind).font(.caption.weight(.semibold)).foregroundStyle(Color.mute)
                title
                Text(line).font(.subheadline).foregroundStyle(Color.mute)
                Text(meta).font(.footnote).foregroundStyle(Color.faint).monospacedDigit()
            }
            .multilineTextAlignment(.center)
            HStack(spacing: 32) {
                Button(action: onShuffle) { FolderRoundLabel(systemImage: "shuffle") }
                    .disabled(!canPlay)
                    .accessibilityLabel("Shuffle")
                Button(action: onPlay) {
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                        .font(.title2.weight(.bold))
                        .foregroundStyle(Color.onPrimary)
                        .frame(width: 60, height: 60)
                        .background(Circle().fill(Color.primary))
                }
                .disabled(!canPlay)
                .opacity(canPlay ? 1 : 0.5)
                .accessibilityLabel(playing ? "Pause" : "Play all")
                extra()
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
    }

    @ViewBuilder private var cover: some View {
        let picture = CoverHeader(art: art, initials: initials, seed: seed)
            .overlay { if coverBusy { ProgressView().tint(Color.bone) } }
        if canChangeCover {
            Button(action: onCover) { picture }
                .buttonStyle(.plain)
                .accessibilityLabel("Cover")
                .accessibilityHint("Changes the cover")
        } else {
            picture
        }
    }

    @ViewBuilder private var title: some View {
        let text = Text(name).font(.title2.weight(.bold)).foregroundStyle(Color.bone)
        if let onName {
            Button(action: onName) { text }
                .buttonStyle(.plain)
                .accessibilityAddTraits(.isHeader)
                .accessibilityHint("Renames it")
        } else {
            text.accessibilityAddTraits(.isHeader)
        }
    }
}

/// A 44-point round button face for the header's side buttons.
struct FolderRoundLabel: View {
    let systemImage: String

    var body: some View {
        Image(systemName: systemImage)
            .font(.body.weight(.semibold))
            .foregroundStyle(Color.bone)
            .frame(width: 44, height: 44)
            .background(Circle().fill(Color.boothRaised))
            .contentShape(Circle())
    }
}

/// Holds the third button's place so Play stays centred when there is nothing to put there.
struct FolderRoundSpacer: View {
    var body: some View { Color.clear.frame(width: 44, height: 44).accessibilityHidden(true) }
}

/// One numbered row: the number (or the play / pause mark while it's the player's track), title, a detail line, an
/// optional word such as Kept, and the length.
struct FolderRow: View {
    let number: Int
    let on: Bool
    let playing: Bool
    let title: String
    let detail: String
    let tag: String?
    let length: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let lines = typeSize.isAccessibilitySize ? nil : 1
        HStack(spacing: 12) {
            Group {
                if on { Image(systemName: playing ? "pause.fill" : "play.fill").font(.caption) }
                else { Text("\(number)").font(.footnote).monospacedDigit() }
            }
            .foregroundStyle(on ? Color.bone : Color.mute)
            .frame(width: 24)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text(detail).font(.caption).foregroundStyle(Color.mute).lineLimit(lines)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                if let length { Text(length).font(.footnote).foregroundStyle(Color.mute).monospacedDigit() }
                if let tag { Text(tag).font(.caption).foregroundStyle(Color.faint) }
            }
        }
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(on && playing ? "Pauses this track" : "Plays this track")
    }
}

/// The search line a page shows under its header while the top bar's search is on.
struct FolderSearchField: View {
    static let rowID = "folder-search"
    let placeholder: String
    @Binding var text: String
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Color.mute).accessibilityHidden(true)
            TextField(placeholder, text: $text)
                .font(.body)
                .foregroundStyle(Color.bone)
                .focused($focused)
                .submitLabel(.search)
                .autocorrectionDisabled()
        }
        .frame(minHeight: 44)
        .onAppear { DispatchQueue.main.async { focused = true } }
    }
}

/// The top bar's search button: shows the search line, or closes it and clears what was typed.
struct FolderSearchButton: ToolbarContent {
    @Binding var searching: Bool
    @Binding var query: String

    var body: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Button {
                if searching { query = "" }
                searching.toggle()
            } label: {
                Image(systemName: searching ? "xmark" : "magnifyingglass").frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel(searching ? "Close search" : "Search")
        }
    }
}

/// The ··· at the end of a track row: 44 pt, the app's small menu. Long-press on the row opens the same items.
struct TrackMenuButton<Items: View>: View {
    let title: String
    @ViewBuilder let items: () -> Items

    var body: some View {
        Menu { items() } label: {
            Image(systemName: "ellipsis")
                .font(.body.weight(.semibold))
                .foregroundStyle(Color.mute)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(TrackMenu.more(title))
    }
}

/// Add a note (track menus spec v2): a private note on the track for the desk, the website's note box. The text
/// stays plain; it's never sent to the sender.
struct NoteSheet: View {
    let track: CollectionDetail.Track
    let saved: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var working = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: Binding(get: { text }, set: { text = String($0.prefix(TrackMenu.noteLimit)) }))
                        .font(.body)
                        .foregroundStyle(Color.bone)
                        .frame(minHeight: 120)
                        .focused($focused)
                        .disabled(working)
                        .accessibilityLabel(TrackMenu.noteLabel)
                } header: {
                    Text(TrackMenu.noteLabel).textCase(nil)
                } footer: {
                    if let error { Text(error).foregroundStyle(Color.danger) }
                }
                .listRowBackground(Color.boothCard)
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(Text(verbatim: track.title))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(working ? TrackMenu.savingNote : TrackMenu.saveNote) { Task { await save() } }
                        .disabled(working || TrackMenu.note(text).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() async {
        let note = TrackMenu.note(text)
        guard !note.isEmpty, !working else { return }
        working = true
        error = nil
        defer { working = false }
        do {
            try await session.access { try await APIClient.shared.addNote(trackID: track.id, body: note, token: $0) }
            saved()
            dismiss()
        } catch FloorTestError.message(let m) {
            error = m
        } catch {
            self.error = TrackMenu.failed
        }
    }
}

/// Move to callout (track menus spec v2): the desk's other callouts; picking one moves the track there.
struct MoveToCalloutSheet: View {
    let track: CollectionDetail.Track
    let from: Int
    let moved: (CollectionSummary) -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var callouts: [CollectionSummary]?
    @State private var failed = false
    @State private var working: Int?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let callouts {
                    Section {
                        ForEach(callouts) { c in
                            Button { Task { await move(to: c) } } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(verbatim: c.name).font(.body).foregroundStyle(Color.bone)
                                        Text(c.summary).font(.footnote).foregroundStyle(Color.mute)
                                    }
                                    Spacer(minLength: 0)
                                    if working == c.id { ProgressView() }
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(working != nil)
                        }
                    } footer: {
                        if let error { Text(error).foregroundStyle(Color.danger) }
                    }
                    .listRowBackground(Color.boothCard)
                } else if failed {
                    Section {
                        Text(TrackMenu.failed).foregroundStyle(Color.bone).frame(minHeight: 44, alignment: .leading)
                        Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                    }
                    .listRowBackground(Color.boothCard)
                } else {
                    Section { ForEach(0..<3, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) } }
                        .listRowBackground(Color.boothCard)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(TrackMenu.moveToCallout)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working != nil) }
            }
            .task { if callouts == nil { await load() } }
        }
        .presentationDetents([.medium, .large])
    }

    private func load() async {
        do {
            let all = try await session.access { try await APIClient.shared.collections(token: $0) }
            callouts = TrackMenu.moveTargets(all, from: from)
            failed = false
        } catch {
            failed = callouts == nil
        }
    }

    private func move(to c: CollectionSummary) async {
        guard working == nil else { return }
        working = c.id
        error = nil
        defer { working = nil }
        do {
            _ = try await session.access { try await APIClient.shared.moveTrack(track.id, toCallout: c.id, token: $0) }
            moved(c)
            dismiss()
        } catch FloorTestError.message(let m) {
            error = m
        } catch {
            self.error = TrackMenu.failed
        }
    }
}

/// Comment for the team (track menus spec v2): the team's comments on the track, then a box to add one. Plain text
/// only; never sent to the sender.
struct TeamCommentsSheet: View {
    let track: CollectionDetail.Track
    let posted: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var comments: [TeamComment]?
    @State private var failed = false
    @State private var text = ""
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let comments {
                        ForEach(comments) { c in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: c.author).font(.footnote.weight(.semibold)).foregroundStyle(Color.mute)
                                Text(verbatim: c.body).font(.body).foregroundStyle(Color.bone)
                            }
                            .frame(minHeight: 44, alignment: .leading)
                            .accessibilityElement(children: .combine)
                        }
                    } else if failed {
                        Text(TrackMenu.failed).foregroundStyle(Color.bone).frame(minHeight: 44, alignment: .leading)
                    } else {
                        ForEach(0..<2, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                    }
                } footer: {
                    Text(TrackMenu.teamNote).foregroundStyle(Color.mute)
                }
                .listRowBackground(Color.boothCard)
                Section {
                    TextField(TrackMenu.commentForTeam, text: Binding(get: { text }, set: { text = String($0.prefix(TrackMenu.commentLimit)) }),
                              axis: .vertical)
                        .lineLimit(1...6)
                        .font(.body)
                        .disabled(working)
                    Button(working ? TrackMenu.posting : TrackMenu.comment) { Task { await post() } }
                        .disabled(working || TrackMenu.comment(text).isEmpty)
                        .frame(minHeight: 44)
                } footer: {
                    if let error { Text(error).foregroundStyle(Color.danger) }
                }
                .listRowBackground(Color.boothCard)
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(Text(verbatim: track.title))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
            .task { await load() }
        }
        .presentationDetents([.medium, .large])
    }

    private func load() async {
        do {
            comments = try await session.access { try await APIClient.shared.teamComments(trackID: track.id, token: $0) }
            failed = false
        } catch {
            failed = comments == nil
        }
    }

    private func post() async {
        let body = TrackMenu.comment(text)
        guard !body.isEmpty, !working else { return }
        working = true
        error = nil
        defer { working = false }
        do {
            try await session.access { try await APIClient.shared.addTeamComment(trackID: track.id, body: body, token: $0) }
            text = ""
            await load()
            posted()
        } catch FloorTestError.message(let m) {
            error = m
        } catch {
            self.error = TrackMenu.failed
        }
    }
}

