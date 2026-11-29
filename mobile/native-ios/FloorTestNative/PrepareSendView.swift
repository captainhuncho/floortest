import SwiftUI

/// Prepare & send: your crate of kept tracks, sending music, and the Sent receipts. Send music shows only while the
/// website's `send_music` switch is on for you (owner, 29 Nov), read from the server each time the page opens.
struct PrepareSendView: View {
    @EnvironmentObject var session: SessionStore
    @State private var sendOn = false

    var body: some View {
        List {
            Section {
                NavigationLink { PrepareView() } label: {
                    Label("Prepare", systemImage: "checklist").frame(minHeight: 44)
                }
                if sendOn {
                    NavigationLink { SendView() } label: {
                        Label("Send music", systemImage: "paperplane").frame(minHeight: 44)
                    }
                }
            }
            .listRowBackground(Color.boothCard)
            Section {
                NavigationLink { SentView() } label: {
                    Label("Sent receipts", systemImage: "checkmark.seal").frame(minHeight: 44)
                }
                .accessibilityHint("Your sends and their receipts")
                .listRowBackground(Color.boothCard)
            }
        }
        .foregroundStyle(Color.bone)
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Prepare & send")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .task {
            // A failed read keeps the last answer; the first answer is "off", so Send never shows by mistake.
            if let me = try? await session.access({ try await APIClient.shared.me(token: $0) }) { sendOn = me.sendMusic }
        }
    }
}


/// Prepare (the website's "Your crate"): every kept track still in your crate, most recently kept first. Tap one to
/// play or pause it on the shared player. Downloading the crate, marking what you played and starting a new batch
/// stay on the website for now.
struct PrepareView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @State private var tracks: [CrateTrack]?
    @State private var failed = false
    @State private var playError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Your crate").font(.title2.weight(.bold)).foregroundStyle(Color.bone)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Crate.lines(tracks ?? []), id: \.self) { line in
                        Text(line).font(.footnote).foregroundStyle(Color.mute)
                    }
                    .redacted(reason: tracks == nil ? .placeholder : [])
                }
                .listRowBackground(Color.boothBlack)
                if let playError {
                    Text(playError).font(.footnote).foregroundStyle(Color.danger)
                        .listRowBackground(Color.boothBlack)
                }
            }
            if let tracks {
                if tracks.isEmpty {
                    Text("Tracks you keep in the Queue land here, ready for your set.").foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(tracks) { t in
                        Button { Task { await play(t) } } label: { row(t) }
                            .listRowBackground(Color.boothCard)
                    }
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Your crate couldn't load. Check your connection and try again.").foregroundStyle(Color.mute)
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
        .navigationTitle("Prepare")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .refreshable { await load() }
        .task { if tracks == nil { await load() } }
    }

    private func row(_ t: CrateTrack) -> some View {
        let isPlaying = player.trackID == t.id && player.playing
        let lines = typeSize.isAccessibilitySize ? nil : 1
        let detail = [t.genre, t.bpm.map { "\(Int($0)) BPM" }, "from \(t.sender)"].compactMap { $0 }.filter { !$0.isEmpty }
        return HStack(spacing: 12) {
            Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                .foregroundStyle(Color.bone)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 4) {
                Text(t.title).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(lines)
                Text(t.artist).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
                Text(detail.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.faint).lineLimit(lines)
            }
            Spacer(minLength: 0)
            if t.downloaded {
                Label("Downloaded", systemImage: "arrow.down.circle")
                    .labelStyle(.iconOnly)
                    .foregroundStyle(Color.mute)
                    .accessibilityLabel("Downloaded")
            }
        }
        .padding(.vertical, 4)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityHint(isPlaying ? "Pauses this track" : "Starts this track")
    }

    private func load() async {
        do {
            tracks = try await session.access { try await APIClient.shared.prepare(token: $0) }
            failed = false
        } catch {
            if tracks == nil { failed = true }
        }
    }

    private func play(_ t: CrateTrack) async {
        do {
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: t.id, token: $0) }
            player.toggle(t.floorTrack, url: url)
            playError = nil
        } catch {
            playError = "That track couldn't play. Try again."
        }
    }
}
