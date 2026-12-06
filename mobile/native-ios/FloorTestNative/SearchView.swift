import SwiftUI

/// Search, from the magnifier at the top right of every tab: tracks and contacts as you type (design spec, 6 Dec).
/// A track plays in the shared player (the app has no track page); contacts are text only while their screen is parked.
/// Only an answer for the words now in the field is shown, so a late reply to older typing never lands.
struct SearchView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @Environment(\.dynamicTypeSize) private var typeSize

    private enum Phase: Equatable { case idle, loading, loaded, failed, signedOut }

    @State private var query = ""
    @State private var phase = Phase.idle
    @State private var results: SearchResults?
    @State private var resultsQuery = ""
    @State private var showSkeleton = false
    @State private var slow = false
    /// Return and Retry search at once; typing waits for the debounce.
    @State private var skipWait = false
    @State private var attempt = 0
    @State private var playError: String?
    @State private var failure = ""

    private var lines: Int { typeSize.isAccessibilitySize ? 2 : 1 }

    var body: some View {
        ScrollView {
            content
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color.boothBlack)
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search tracks and contacts")
        .onSubmit(of: .search) { searchNow() }
        .onChange(of: query) { text in
            let capped = SearchQuery.capped(text)
            if capped != text { query = capped }
        }
        .task(id: "\(attempt)|\(query)") { await search() }
    }

    // MARK: Content

    @ViewBuilder private var content: some View {
        if SearchQuery.cleaned(query) == nil {
            message("Search your tracks and contacts.", footnote: "Type at least \(SearchQuery.minimumLength) letters.")
        } else if phase == .signedOut {
            VStack(spacing: 16) {
                message("Your session ended. Sign in to search.")
                Button("Sign in") { Task { await session.signOut() } }
                    .buttonStyle(FloorButtonStyle(prominent: true))
            }
        } else if phase == .failed {
            VStack(spacing: 16) {
                message(failure, color: .danger)
                Button("Retry") { searchNow() }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        } else if let results {
            if results.isEmpty {
                message(SearchQuery.noResults(resultsQuery))
            } else {
                found(results)
            }
        } else if showSkeleton {
            skeleton
        }
    }

    private func found(_ results: SearchResults) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            if let playError {
                Text(playError).font(.subheadline).foregroundStyle(Color.danger)
                    .accessibilityAddTraits(.updatesFrequently)
            }
            if !results.tracks.isEmpty {
                section("Tracks") {
                    ForEach(Array(results.tracks.enumerated()), id: \.element.id) { i, t in trackRow(t).rowLine(i > 0) }
                }
            }
            if !results.contacts.isEmpty {
                section("Contacts") {
                    ForEach(Array(results.contacts.enumerated()), id: \.element.id) { i, c in contactRow(c).rowLine(i > 0) }
                }
            }
        }
    }

    private func section<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow(title)
            VStack(spacing: 0) { rows() }
            .background(Color.boothCard)
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        }
    }

    private func trackRow(_ t: SearchResults.Item) -> some View {
        let playing = player.trackID == t.id && player.playing
        return Button { Task { await play(t) } } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.title).font(.body).foregroundStyle(Color.bone).lineLimit(lines)
                    Text(t.detail).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
                }
                Spacer(minLength: 8)
                Image(systemName: playing ? "pause.fill" : "play.fill")
                    .foregroundStyle(Color.mute)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(t.title), \(t.detail)")
        .accessibilityHint(playing ? "Pauses the track" : "Plays the track")
    }

    private func contactRow(_ c: SearchResults.Item) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(c.title).font(.body).foregroundStyle(Color.bone).lineLimit(lines)
            Text(c.detail).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// Still bars in the shape of the result rows: no movement, so nothing to turn off for Reduce Motion.
    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(spacing: 0) {
                    ForEach(0..<5, id: \.self) { i in
                        VStack(alignment: .leading, spacing: 8) {
                            Capsule().fill(Color.boothRaised).frame(width: 180, height: 12)
                            Capsule().fill(Color.boothRaised).frame(width: 110, height: 10)
                        }
                        .padding(.horizontal, 14)
                        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                        .rowLine(i > 0)
                    }
            }
            .background(Color.boothCard)
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading results")
            if slow {
                Text("Still loading…").font(.footnote).foregroundStyle(Color.mute)
            }
        }
    }

    private func message(_ text: String, footnote: String? = nil, color: Color = .bone) -> some View {
        VStack(spacing: 6) {
            Text(text).font(.body).foregroundStyle(color)
                .accessibilityAddTraits(.updatesFrequently)
            if let footnote {
                Text(footnote).font(.footnote).foregroundStyle(Color.mute)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 48)
    }

    // MARK: Work

    private func searchNow() {
        skipWait = true
        attempt += 1
    }

    /// Runs per keystroke; a newer keystroke cancels this one, so a stale answer never lands.
    private func search() async {
        guard let q = SearchQuery.cleaned(query) else {
            phase = .idle
            results = nil
            return
        }
        if skipWait {
            skipWait = false
        } else {
            try? await Task.sleep(nanoseconds: SearchQuery.debounceNanoseconds)
            if Task.isCancelled { return }
        }
        phase = .loading
        // Old results stay on screen while the next ones load; the skeleton is only for a first load that is slow.
        let timer = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 300_000_000)
            if Task.isCancelled { return }
            showSkeleton = true
            try? await Task.sleep(nanoseconds: 2_700_000_000)
            if Task.isCancelled { return }
            slow = true
        }
        defer {
            timer.cancel()
            showSkeleton = false
            slow = false
        }
        do {
            let found = try await session.access { try await APIClient.shared.search(q, token: $0) }
            if Task.isCancelled || !found.answers(query) { return }
            results = found
            resultsQuery = q
            playError = nil
            phase = .loaded
            UIAccessibility.post(notification: .announcement, argument: SearchQuery.announcement(found))
        } catch FloorTestError.signedOut {
            phase = .signedOut
        } catch {
            if Task.isCancelled || (error as? URLError)?.code == .cancelled || error is CancellationError { return }
            failure = SearchQuery.failureWords(error)
            phase = .failed
        }
    }

    private func play(_ t: SearchResults.Item) async {
        do {
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: t.id, token: $0) }
            player.toggle(t.floorTrack, url: url)
            playError = nil
        } catch {
            playError = "That track couldn't play. Try again."
        }
    }
}

private extension View {
    /// The hairline between rows: drawn above every row but the first.
    func rowLine(_ show: Bool) -> some View {
        overlay(alignment: .top) {
            if show { Rectangle().fill(Color.boothLine).frame(height: 1) }
        }
    }
}
