import SwiftUI

/// Settings → Played out → "What did you play?" (board #473, spec v2): tick the kept tracks you played, add an
/// optional place, and each sender's receipt says Played out, after the app's usual confirm. Senders by name only.
struct PlayedOutView: View {
    @EnvironmentObject var session: SessionStore
    /// Tells Settings the new count once something was marked.
    var changed: (Int) -> Void = { _ in }
    @State private var list: PlayedOutList?
    @State private var loadError: String?
    @State private var offline = false
    @State private var ticked: Set<Int> = []
    @State private var place = ""
    @State private var asking = false
    @State private var sending = false
    @State private var sendError: String?
    @State private var toast: SettingsToast?
    @FocusState private var placeFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        List {
            if let list {
                loaded(list)
            } else if let loadError {
                Section {
                    Text(loadError).foregroundStyle(Color.bone).frame(minHeight: 44, alignment: .leading)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                }
                .listRowBackground(Color.boothCard)
            } else {
                Section {
                    ForEach(0..<4, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                }
                .listRowBackground(Color.boothCard)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(PlayedOut.loading)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(PlayedOut.title)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) { if let list, !list.tracks.isEmpty { bottomBar(list) } }
        .refreshable { await load() }
        .task { if list == nil { await load() } }
        .settingsToast($toast)
        .confirmationDialog(PlayedOut.confirmTitle, isPresented: $asking, titleVisibility: .visible) {
            Button(PlayedOut.confirmAction, role: .destructive) { Task { await send() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(PlayedOut.confirmMessage(tickedTracks))
        }
    }

    private var tickedTracks: [PlayedOutList.Track] { (list?.tracks ?? []).filter { ticked.contains($0.id) } }

    @ViewBuilder private func loaded(_ list: PlayedOutList) -> some View {
        Section {
            if list.tracks.isEmpty {
                Text(PlayedOut.empty).font(.body).foregroundStyle(Color.mute).frame(minHeight: 44, alignment: .leading)
            } else {
                ForEach(list.tracks) { t in row(t) }
            }
        } header: {
            Text(PlayedOut.window(from: list.from, to: list.to)).font(.footnote).foregroundStyle(Color.faint).textCase(nil)
        }
        .listRowBackground(Color.boothCard)
        if !list.tracks.isEmpty {
            Section {
                TextField(PlayedOut.placeHint, text: Binding(get: { place }, set: { place = PlayedOut.place($0) }))
                    .font(.body)
                    .foregroundStyle(Color.bone)
                    .focused($placeFocused)
                    .submitLabel(.done)
                    .disabled(sending)
                    .frame(minHeight: 44)
                    .accessibilityLabel(PlayedOut.placeLabel)
            } header: {
                Text(PlayedOut.placeLabel).font(.footnote).foregroundStyle(Color.mute).textCase(nil)
            } footer: {
                if place.count >= PlayedOut.counterFrom {
                    Text("\(place.count)/\(PlayedOut.placeLimit)").font(.footnote).foregroundStyle(Color.faint)
                }
            }
            .listRowBackground(Color.boothCard)
        }
        if let note = PlayedOut.heldBack(list.heldBack) {
            Section { Text(note).font(.footnote).foregroundStyle(Color.faint) }
                .listRowBackground(Color.clear)
        }
    }

    private func row(_ t: PlayedOutList.Track) -> some View {
        let on = ticked.contains(t.id)
        return Button {
            if on { ticked.remove(t.id) } else { ticked.insert(t.id) }
            sendError = nil
        } label: {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(on ? Color.bone : Color.mute)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: t.title).font(.body).foregroundStyle(Color.bone).lineLimit(2)
                    Text(verbatim: PlayedOut.line(t)).font(.footnote).foregroundStyle(Color.mute).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(sending)
        .listRowBackground(on ? Color.boothRaised : Color.boothCard)
        .accessibilityLabel("\(t.title), \(t.artist), \(on ? "ticked" : "not ticked")")
        .accessibilityHint(on ? "Double tap to untick." : "Double tap to tick.")
    }

    private func bottomBar(_ list: PlayedOutList) -> some View {
        let senders = PlayedOut.senders(tickedTracks)
        return VStack(spacing: 8) {
            if let sendError {
                Text(sendError).font(.footnote).foregroundStyle(Color.danger).multilineTextAlignment(.center)
            } else if offline {
                Text(PlayedOut.offline).font(.footnote).foregroundStyle(Color.mute).multilineTextAlignment(.center)
            }
            Button {
                placeFocused = false
                asking = true
            } label: {
                Text(sending ? PlayedOut.sending : ticked.isEmpty ? PlayedOut.tickWhatYouPlayed : PlayedOut.button(senders: senders))
                    .font(.body.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: 50)
            }
            .buttonStyle(.borderedProminent)
            .tint(Color.bone)
            .foregroundStyle(Color.boothBlack)
            .disabled(ticked.isEmpty || sending || offline)
            if list.promptOpen {
                Button(PlayedOut.noneThisWeekend) { Task { await none() } }
                    .font(.body).foregroundStyle(Color.mute).frame(minHeight: 44)
                    .disabled(sending || offline)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(Color.boothBlack)
    }

    // MARK: Actions

    private func load() async {
        do {
            let fresh = try await session.access { try await APIClient.shared.playedOutList(token: $0) }
            let ids = Set(fresh.tracks.map(\.id))
            ticked = ticked.intersection(ids)
            list = fresh
            loadError = nil
            offline = false
            changed(fresh.tracks.count)
        } catch is URLError {
            offline = list != nil
            if list == nil { loadError = PlayedOut.loadFailed }
        } catch {
            if list == nil { loadError = PlayedOut.loadFailed }
        }
    }

    private func send() async {
        let marking = tickedTracks
        guard !marking.isEmpty, !sending else { return }
        sending = true
        sendError = nil
        defer { sending = false }
        do {
            let note = PlayedOut.place(place)
            let r = try await session.access { try await APIClient.shared.markPlayedOut(marking.map(\.id), note: note, token: $0) }
            let done = Set(r.done)
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                list = list.map { l in
                    PlayedOutList(from: l.from, to: l.to, tracks: l.tracks.filter { !done.contains($0.id) },
                                  heldBack: l.heldBack, senders: l.senders, promptOpen: false)
                }
                ticked.subtract(done)
            }
            changed(list?.tracks.count ?? 0)
            if r.failed.isEmpty {
                place = ""
                toast = SettingsToast(text: PlayedOut.done(senders: PlayedOut.senders(marking.filter { done.contains($0.id) })))
            } else if done.isEmpty {
                sendError = PlayedOut.failed
            } else {
                sendError = PlayedOut.partial(marked: done.count, failed: r.failed.count)
            }
            if let sendError { UIAccessibility.post(notification: .announcement, argument: sendError) }
        } catch is URLError {
            offline = true
        } catch FloorTestError.message(let m) where m == PlayedOut.tooMany {
            sendError = PlayedOut.tooMany
        } catch {
            sendError = PlayedOut.failed
        }
    }

    private func none() async {
        do {
            try await session.access { try await APIClient.shared.playedOutNone(token: $0) }
            list = list.map { PlayedOutList(from: $0.from, to: $0.to, tracks: $0.tracks, heldBack: $0.heldBack, senders: $0.senders, promptOpen: false) }
        } catch is URLError {
            offline = true
        } catch {
            sendError = SecurityScreen.somethingWrong
        }
    }
}
