import SwiftUI

/// Search, from the magnifier at the top right of every tab. It opens full screen over the tabs and follows the owner's
/// reference (6 Dec, Mobbin "[untitled] Searching library"): a back arrow and the field in one row, the keyboard up,
/// All / Tracks / Contacts chips, then one plain list with the typed words in bold.
/// A track plays in the shared player (the app has no track page); contacts are text only while their screen is parked.
/// Only an answer for the words now in the field is shown, so a late reply to older typing never lands.
struct SearchView: View {
    let close: () -> Void

    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @Environment(\.dynamicTypeSize) private var typeSize
    @FocusState private var typing: Bool

    private enum Phase: Equatable { case idle, loading, loaded, failed, signedOut }

    @State private var query = ""
    @State private var phase = Phase.idle
    @State private var results: SearchResults?
    @State private var resultsQuery = ""
    @State private var showSkeleton = false
    @State private var slow = false
    /// The search in flight or waiting out the debounce; a newer keystroke cancels it.
    @State private var work: Task<Void, Never>?
    @State private var playError: String?
    @State private var failure = ""
    @State private var scope = SearchScope.all

    private var lines: Int { typeSize.isAccessibilitySize ? 2 : 1 }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                content
                    .padding(.horizontal, 16)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Color.boothBlack)
        .onAppear { typing = true }
        // Every edit (typing, deleting, the clear button) starts over: wait out the debounce, then ask.
        .onChange(of: query) { text in
            let capped = SearchQuery.capped(text)
            if capped != text { query = capped } else { schedule(wait: true) }
        }
        .onDisappear { work?.cancel() }
    }

    // MARK: Header

    /// Back arrow and the field in one row, as in the reference.
    private var header: some View {
        HStack(spacing: 8) {
            Button(action: close) {
                Image(systemName: "chevron.left")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.bone)
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Back")
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(Color.mute).accessibilityHidden(true)
                TextField("Search tracks and contacts", text: $query)
                    .font(.body)
                    .foregroundStyle(Color.bone)
                    .focused($typing)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit { schedule(wait: false) }
                    .accessibilityLabel("Search tracks and contacts")
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(Color.mute)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.leading, 14)
            .frame(minHeight: 48)
            .background(Color.boothCard, in: Capsule())
            .overlay(Capsule().stroke(Color.boothLine, lineWidth: 1))
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 12)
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
                Button("Retry") { schedule(wait: false) }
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
        let tracks = scope.tracks(results), contacts = scope.contacts(results)
        return VStack(alignment: .leading, spacing: 16) {
            chips
            if let playError {
                Text(playError).font(.subheadline).foregroundStyle(Color.danger)
                    .accessibilityAddTraits(.updatesFrequently)
            }
            VStack(spacing: 4) {
                ForEach(tracks) { trackRow($0) }
                ForEach(contacts) { contactRow($0) }
            }
            if tracks.isEmpty && contacts.isEmpty {
                message(scope == .tracks
                        ? "No tracks match \u{201C}\(resultsQuery)\u{201D}."
                        : "No contacts match \u{201C}\(resultsQuery)\u{201D}.")
            }
        }
    }

    /// All, Tracks, Contacts: narrows what is already loaded, no new request.
    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(SearchScope.allCases) { option in
                    let on = scope == option
                    Button(option.rawValue) { scope = option }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(on ? Color.onPrimary : Color.bone)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 44)
                        .background(on ? Color.primary : Color.boothCard, in: Capsule())
                        .overlay(Capsule().stroke(on ? Color.clear : Color.boothLine, lineWidth: 1))
                        .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }

    /// The row text with the typed words in bold.
    private func highlighted(_ text: String) -> AttributedString {
        var out = AttributedString(text)
        for hit in SearchQuery.matches(of: resultsQuery, in: text) {
            guard let lower = AttributedString.Index(hit.lowerBound, within: out),
                  let upper = AttributedString.Index(hit.upperBound, within: out) else { continue }
            out[lower..<upper].font = .body.weight(.bold)
        }
        return out
    }

    private func trackRow(_ t: SearchResults.Item) -> some View {
        let playing = player.trackID == t.id && player.playing
        return Button { Task { await play(t) } } label: {
            HStack(spacing: 14) {
                // A square tile with a play badge in place of artwork (the search route sends none).
                RoundedRectangle(cornerRadius: Radius.control, style: .continuous)
                    .fill(Color.boothRaised)
                    .frame(width: 56, height: 56)
                    .overlay(alignment: .bottomTrailing) {
                        // Fixed size: the badge sits on a fixed 56pt tile, so it must not grow with large text.
                        Image(systemName: playing ? "pause.fill" : "play.fill")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Color.onPrimary)
                            .frame(width: 24, height: 24)
                            .background(Color.primary, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            .padding(4)
                    }
                    .accessibilityHidden(true)
                lineStack(title: t.title, detail: t.detail)
            }
            .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(t.title), \(t.detail)")
        .accessibilityHint(playing ? "Pauses the track" : "Plays the track")
    }

    private func contactRow(_ c: SearchResults.Item) -> some View {
        HStack(spacing: 14) {
            Circle()
                .fill(Color.boothRaised)
                .frame(width: 56, height: 56)
                .overlay(Image(systemName: "person.fill").foregroundStyle(Color.mute))
                .accessibilityHidden(true)
            lineStack(title: c.title, detail: c.detail)
        }
        .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func lineStack(title: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(highlighted(title)).font(.body).foregroundStyle(Color.bone).lineLimit(lines)
            Text(detail).font(.subheadline).foregroundStyle(Color.mute).lineLimit(lines)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Still tiles and bars in the shape of the result rows: no movement, so nothing to turn off for Reduce Motion.
    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(spacing: 4) {
                ForEach(0..<5, id: \.self) { _ in
                    HStack(spacing: 14) {
                        RoundedRectangle(cornerRadius: Radius.control, style: .continuous)
                            .fill(Color.boothRaised).frame(width: 56, height: 56)
                        VStack(alignment: .leading, spacing: 8) {
                            Capsule().fill(Color.boothRaised).frame(width: 180, height: 12)
                            Capsule().fill(Color.boothRaised).frame(width: 110, height: 10)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
                }
            }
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

    /// Return and Retry ask at once; typing waits for the debounce. Whatever was pending is cancelled first.
    private func schedule(wait: Bool) {
        work?.cancel()
        work = Task { await search(wait: wait) }
    }

    private func search(wait: Bool) async {
        guard let q = SearchQuery.cleaned(query) else {
            phase = .idle
            results = nil
            return
        }
        if wait {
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
