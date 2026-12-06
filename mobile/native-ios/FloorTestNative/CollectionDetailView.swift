import SwiftUI

/// One collection's tracks, newest first. Tap a track to play or pause it on the shared player.
struct CollectionDetailView: View {
    let summary: CollectionSummary
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [CollectionDetail.Track]?
    @State private var failed = false
    @State private var playError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            Section {
                Text(summary.summary).font(.footnote).foregroundStyle(Color.faint)
                    .listRowBackground(Color.boothBlack)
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

    private func play(_ t: CollectionDetail.Track) async {
        do {
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: t.id, token: $0) }
            player.toggle(t.floorTrack, url: url)
            playError = nil
        } catch {
            playError = "That track couldn't play. Try again."
        }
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
    /// The name and folder after a change on this page; until then the list's.
    @State private var saved: ProjectSummary?
    @State private var renaming = false
    @State private var draftName = ""
    @State private var organiseProblem: String?
    private var current: ProjectSummary { saved ?? project }
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [ProjectTrack]?
    @State private var failed = false
    @State private var playError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            Section {
                Text(project.note).font(.footnote).foregroundStyle(Color.faint)
                    .listRowBackground(Color.boothBlack)
                if let organiseProblem {
                    Text(organiseProblem).font(.footnote).foregroundStyle(Color.danger)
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
                    Button { draftName = current.name; renaming = true } label: {
                        Text(current.name).font(.headline).foregroundStyle(Color.bone).lineLimit(1)
                    }
                    .accessibilityHint("Renames the project")
                }
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button { draftName = current.name; renaming = true } label: { Label("Rename", systemImage: "pencil") }
                        Menu {
                            Picker("Folder", selection: Binding(get: { current.folderId }, set: { id in Task { await move(to: id) } })) {
                                Text("No folder").tag(Int?.none)
                                ForEach(folders) { Text($0.name).tag(Int?.some($0.id)) }
                            }
                        } label: { Label("Move to folder", systemImage: "folder") }
                    } label: {
                        Image(systemName: "ellipsis.circle").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel("Project options")
                }
            }
        }
        .alert("Rename project", isPresented: $renaming) {
            TextField("Project name", text: $draftName)
            Button("Cancel", role: .cancel) {}
            Button("Save") { Task { await rename() } }
        }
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

    private func rename() async {
        guard let clean = NewCollectionName.valid(draftName), clean != current.name else { return }
        await save(ProjectChange(name: clean))
    }

    private func move(to folder: Int?) async {
        guard folder != current.folderId else { return }
        await save(ProjectChange(folder: .some(folder)))
    }

    private func save(_ change: ProjectChange) async {
        do {
            saved = try await session.access { try await APIClient.shared.updateProject(id: project.id, change: change, token: $0) }
            organiseProblem = nil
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

    private func play(_ t: ProjectTrack) async {
        do {
            let url = try await session.access { try await APIClient.shared.projectAudioURL(trackID: t.id, token: $0) }
            player.toggle(t.floorTrack, url: url, library: true)
            playError = nil
        } catch {
            playError = "That track couldn't play. Try again."
        }
    }
}
