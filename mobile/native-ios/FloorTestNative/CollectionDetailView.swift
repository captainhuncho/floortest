import PhotosUI
import SwiftUI
import UIKit

/// One collection's tracks, newest first. Tap a track to play or pause it on the shared player.
struct CollectionDetailView: View {
    let summary: CollectionSummary
    /// From GET /api/v1/collections `canCreate`: the people who may edit callouts may change their covers.
    var canEditCover = false
    /// A cover changed on this page (nil inside: removed); until then the list's own covers[0].
    @State private var changedCover: String??
    @State private var coverProblem: String?
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [CollectionDetail.Track]?
    @State private var failed = false
    @State private var playError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            Section {
                CoverHeader(art: changedCover ?? summary.covers?.first, initials: summary.initials)
                    .listRowBackground(Color.boothBlack)
                Text(summary.summary).font(.footnote).foregroundStyle(Color.faint)
                    .listRowBackground(Color.boothBlack)
                if let coverProblem {
                    Text(coverProblem).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
                if let playError {
                    Text(playError).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
            }
            if let tracks {
                if tracks.isEmpty {
                    Text("Nothing in this collection yet.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(tracks) { t in
                        Button { Task { await play(t) } } label: { row(t) }
                            .listRowBackground(Color.boothCard)
                    }
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("This collection couldn't load. Check your connection and try again.")
                        .foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .listRowBackground(Color.boothBlack)
            } else {
                ForEach(0..<4, id: \.self) { _ in CollectionSkeletonRow().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(summary.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        // The list's covers[0] may be a track's art, not the callout's own, so Remove shows once one is set here.
        .modifier(CoverEditing(kind: .callout, id: summary.id, canEdit: canEditCover,
                               canRemove: (changedCover ?? nil) != nil, onChange: { changedCover = .some($0) }, problem: $coverProblem))
        .refreshable { await load() }
        .task { if tracks == nil { await load() } }
    }

    private func row(_ t: CollectionDetail.Track) -> some View {
        let isPlaying = player.trackID == t.id && player.playing
        // One line each, except at the largest text sizes, where a cut line would leave only a word or two.
        let lines = typeSize.isAccessibilitySize ? nil : 1
        return HStack(spacing: 12) {
            Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                .foregroundStyle(Color.bone)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 4) {
                Text(t.title).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text(t.artist).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
                Text("\(t.decisionLabel) · from \(t.sender)").font(.footnote).foregroundStyle(Color.faint).lineLimit(lines)
            }
        }
        .padding(.vertical, 4)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityHint(isPlaying ? "Pauses this track" : "Starts this track")
    }

    private func load() async {
        do {
            let detail = try await session.access { try await APIClient.shared.collection(id: summary.id, token: $0) }
            tracks = detail.tracks
            failed = false
        } catch {
            if tracks == nil { failed = true }
        }
    }

    /// The tapped track plays, with the rest of the collection before and after it for Previous / Next.
    private func play(_ t: CollectionDetail.Track) async {
        let list = tracks ?? [t]
        let cover = changedCover ?? summary.covers?.first
        let items = list.map { track in
            PlayerItem(track: track.floorTrack.showingCover(cover)) {
                try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }
            }
        }
        let ok = await player.play(items, at: list.firstIndex(of: t) ?? 0, origin: .collection)
        playError = ok ? nil : "That track couldn't play. Try again."
    }
}

/// One project's tracks, newest first: the desk's own files. Tap a track to play or pause it on the shared player.
/// Library tracks play from their own route and use the player's library slot, so they never count as listens.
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
    @State private var coverProblem: String?
    private var art: String? { changedArt ?? project.art }
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [ProjectTrack]?
    @State private var failed = false
    @State private var playError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            Section {
                CoverHeader(art: art, initials: project.initials)
                    .listRowBackground(Color.boothBlack)
                Text(project.note).font(.footnote).foregroundStyle(Color.faint)
                    .listRowBackground(Color.boothBlack)
                if let organiseProblem {
                    Text(organiseProblem).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
                if let coverProblem {
                    Text(coverProblem).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
                if let playError {
                    Text(playError).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
            }
            if let tracks {
                if tracks.isEmpty {
                    Text("Nothing in this project yet.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(tracks) { t in
                        Button { Task { await play(t) } } label: { row(t) }
                            .listRowBackground(Color.boothCard)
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
                ForEach(0..<4, id: \.self) { _ in CollectionSkeletonRow().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(current.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .toolbar {
            if canOrganise {
                // Tap the name to rename it (owner, 6 Dec).
                ToolbarItem(placement: .principal) {
                    Button { startRename() } label: {
                        Text(current.name).font(.headline).foregroundStyle(Color.bone).lineLimit(1)
                    }
                    .accessibilityHint("Renames the project")
                }
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button { startRename() } label: { Label("Rename", systemImage: "pencil") }
                        Menu {
                            Picker("Folder", selection: Binding(get: { current.folderId }, set: { id in Task { await move(to: id) } })) {
                                Text("No folder").tag(Int?.none)
                                ForEach(folders) { Text($0.name).tag(Int?.some($0.id)) }
                            }
                        } label: { Label("Move to folder", systemImage: "folder") }
                    } label: {
                        MoreButtonLabel()
                    }
                    .accessibilityLabel("Project options")
                }
            }
        }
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
        .modifier(CoverEditing(kind: .project, id: project.id, canEdit: canEditCover, canRemove: art != nil,
                               onChange: { changedArt = .some($0) }, problem: $coverProblem))
        .refreshable { await load() }
        .task { if tracks == nil { await load() } }
    }

    private func row(_ t: ProjectTrack) -> some View {
        let isPlaying = player.libraryTrackID == t.id && player.playing
        let lines = typeSize.isAccessibilitySize ? nil : 1
        return HStack(spacing: 12) {
            Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                .foregroundStyle(Color.bone)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 4) {
                Text(t.title).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text(t.line).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
            }
        }
        .padding(.vertical, 4)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityHint(isPlaying ? "Pauses this track" : "Starts this track")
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

    /// The tapped track plays, with the rest of the project before and after it for Previous / Next.
    private func play(_ t: ProjectTrack) async {
        let list = tracks ?? [t]
        let items = list.map { track in
            PlayerItem(track: track.floorTrack.showingCover(art), library: true) {
                try await session.access { try await APIClient.shared.projectAudioURL(trackID: track.id, token: $0) }
            }
        }
        let ok = await player.play(items, at: list.firstIndex(of: t) ?? 0, origin: .project)
        playError = ok ? nil : "That track couldn't play. Try again."
    }
}

// MARK: Covers (board #386)

/// Turns a picked photo (often HEIC) into a JPEG the cover route takes, no larger than `CoverUpload.maxSide`.
enum CoverPhoto {
    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let fit = CoverUpload.fitted(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let size = CGSize(width: fit.width, height: fit.height)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let jpeg = drawn.jpegData(compressionQuality: 0.85), jpeg.count <= CoverUpload.maxBytes else { return nil }
        return jpeg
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

/// The square cover at the top of a callout or project page, or its initials while there is none.
struct CoverHeader: View {
    let art: String?
    let initials: String
    @EnvironmentObject var session: SessionStore
    @Environment(\.displayScale) private var displayScale
    @State private var image: UIImage?
    private let side: CGFloat = 160

    var body: some View {
        ZStack {
            Color.boothRaised
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Text(initials).font(.system(size: 34, weight: .semibold)).foregroundStyle(Color.faint)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
        .task(id: art) { await load() }
    }

    private func load() async {
        guard let url = APIClient.shared.artURL(art) else { image = nil; return }
        guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
              !Task.isCancelled
        else { return }
        image = QueueArtLoader.image(data, side: side, scale: displayScale)
    }
}

/// A Cover menu in the page's top bar: choose a photo (uploaded at once) or remove the cover. Shown only to people
/// who may edit this callout or project; the server checks again and its words show if it says no.
struct CoverEditing: ViewModifier {
    let kind: CoverUpload.Kind
    let id: Int
    let canEdit: Bool
    let canRemove: Bool
    let onChange: (String?) -> Void
    @Binding var problem: String?
    @EnvironmentObject var session: SessionStore
    @State private var choosing = false
    @State private var item: PhotosPickerItem?
    @State private var busy = false

    func body(content: Content) -> some View {
        content
            .toolbar {
                if canEdit {
                    ToolbarItem(placement: .primaryAction) {
                        if busy { ProgressView() } else {
                            Menu {
                                Button { choosing = true } label: { Label(canRemove ? "Change cover" : "Add a cover", systemImage: "photo") }
                                if canRemove {
                                    Button(role: .destructive) { Task { await remove() } } label: { Label("Remove cover", systemImage: "trash") }
                                }
                            } label: {
                                Image(systemName: "photo.badge.plus").frame(minWidth: 44, minHeight: 44)
                            }
                            .accessibilityLabel("Cover")
                        }
                    }
                }
            }
            .photosPicker(isPresented: $choosing, selection: $item, matching: .images)
            .onChange(of: item) { new in
                guard let new else { return }
                item = nil
                Task { await upload(new) }
            }
    }

    private func upload(_ picked: PhotosPickerItem) async {
        busy = true
        defer { busy = false }
        guard let jpeg = await CoverPhoto.load(picked) else { problem = CoverPhoto.unreadable; return }
        do {
            let art = try await session.access { try await APIClient.shared.setCover(kind, id: id, jpeg: jpeg, token: $0) }
            problem = nil
            onChange(art)
        } catch {
            problem = error.localizedDescription
        }
    }

    private func remove() async {
        busy = true
        defer { busy = false }
        do {
            try await session.access { try await APIClient.shared.removeCover(kind, id: id, token: $0) }
            problem = nil
            onChange(nil)
        } catch {
            problem = error.localizedDescription
        }
    }
}

