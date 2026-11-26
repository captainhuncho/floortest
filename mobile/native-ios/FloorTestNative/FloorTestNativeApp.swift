import AVFoundation
import MediaPlayer
import Security
import SwiftUI

@main
struct FloorTestNativeApp: App {
    @StateObject private var session = SessionStore()
    var body: some Scene {
        WindowGroup {
            Group {
                if !session.isSignedIn { SignInView() }
                else if session.termsNeeded { TermsView() }
                else { FloorView() }
            }
                .environmentObject(session)
                .task { await session.restore() }
        }
    }
}

private struct KeychainStore: TokenStore {
    let service = "app.floortest.native.session"
    func save(_ tokens: AppTokens) throws {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens"]
        SecItemDelete(query as CFDictionary)
        var insert = query
        insert[kSecValueData as String] = try JSONEncoder().encode(tokens)
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else { throw FloorTestError.message("The secure session could not be saved.") }
    }
    func load() throws -> AppTokens? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw FloorTestError.message("The secure session could not be read.") }
        return try JSONDecoder().decode(AppTokens.self, from: data)
    }
    func clear() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens"] as CFDictionary)
    }
}

@MainActor
final class SessionStore: ObservableObject {
    @Published private(set) var isSignedIn = false
    /// The server answered 403 termsNeeded: the Terms screen shows until they're ticked.
    @Published var termsNeeded = false
    @Published var error: String?
    @Published var working = false
    private let core = SessionCore(api: .shared, store: KeychainStore())

    func restore() async {
        await core.restore()
        await sync()
    }

    func signIn(email: String, password: String, code: String?) async {
        working = true; error = nil
        defer { working = false }
        do { try await core.signIn(email: email, password: password, code: code) }
        catch { self.error = error.localizedDescription }
        await sync()
    }

    func access<T: Sendable>(_ operation: @Sendable (String) async throws -> T) async throws -> T {
        do {
            let result = try await core.access(operation)
            await sync()
            return result
        } catch FloorTestError.termsNeeded {
            termsNeeded = true
            throw FloorTestError.termsNeeded
        } catch {
            await sync()
            throw error
        }
    }

    func loadTerms() async -> TermsScreen { await terms { try await TermsFlow.load(self.core, .shared) } }

    func acceptTerms(hash: String) async -> TermsScreen { await terms { try await TermsFlow.accept(hash: hash, self.core, .shared) } }

    private func terms(_ step: () async throws -> TermsScreen) async -> TermsScreen {
        let screen = (try? await step()) ?? .blocked(TermsFlow.unreadable)
        await sync()
        if screen == .done { termsNeeded = false }
        return screen
    }

    func signOut() async {
        isSignedIn = false
        termsNeeded = false
        let ended = await core.signOut()
        isSignedIn = false
        error = ended ? nil : "Signed out on this iPhone. FloorTest couldn't be reached, so the old sign-in ends when it expires."
    }

    private func sync() async { isSignedIn = await core.isSignedIn }
}

private struct SignInView: View {
    @EnvironmentObject var session: SessionStore
    @State var email = ""; @State var password = ""; @State var code = ""
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(spacing: 8) {
                    Image(systemName: "circle.circle")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.cueLimeText)
                        .accessibilityHidden(true)
                    Text("FloorTest").font(.headline.weight(.bold)).foregroundStyle(Color.bone)
                }
                .frame(maxWidth: .infinity)
                .padding(.bottom, 32)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                FieldBox(label: "Email") {
                    TextField("", text: $email)
                        .textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                FieldBox(label: "Password") {
                    SecureField("", text: $password).textContentType(.password)
                }
                FieldBox(label: "Authenticator code, if enabled") {
                    TextField("", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                }
                if let error = session.error {
                    Text(error).font(.footnote).foregroundStyle(Color.danger)
                }
                Button(session.working ? "Logging in…" : "Log in") {
                    Task { await session.signIn(email: email, password: password, code: code.isEmpty ? nil : code) }
                }
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(session.working || email.isEmpty || password.isEmpty)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color.boothBlack.ignoresSafeArea())
    }
}

@MainActor
private final class PlayerStore: ObservableObject {
    @Published var trackID: Int?; @Published var playing = false
    @Published var elapsed: Double = 0
    @Published var duration: Double?
    var listenReporter: ((Int, String) async -> Void)?
    private var player: AVPlayer?
    private var remoteTargets: [Any] = []
    private var endObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var timeObserver: Any?
    private var resumeAfterInterruption = false
    private var listenTask: Task<Void, Never>?
    private var lastReportedPlaybackTime: Double = 0

    init() {
        let audio = AVAudioSession.sharedInstance()
        try? audio.setCategory(.playback, mode: .default)
        try? audio.setActive(true)
        configureRemoteCommands()
        configureAudioInterruptions()
    }

    deinit {
        listenTask?.cancel()
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        if let interruptionObserver { NotificationCenter.default.removeObserver(interruptionObserver) }
        let commands = MPRemoteCommandCenter.shared()
        if remoteTargets.indices.contains(0) { commands.playCommand.removeTarget(remoteTargets[0]) }
        if remoteTargets.indices.contains(1) { commands.pauseCommand.removeTarget(remoteTargets[1]) }
        if remoteTargets.indices.contains(2) { commands.togglePlayPauseCommand.removeTarget(remoteTargets[2]) }
    }

    func toggle(_ track: FloorTrack, url: URL) {
        if trackID == track.id, player != nil {
            playing ? pause() : resume()
            return
        }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        let item = AVPlayerItem(url: url)
        player = AVPlayer(playerItem: item)
        trackID = track.id
        elapsed = 0
        duration = track.duration
        lastReportedPlaybackTime = 0
        timeObserver = player?.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 0.5, preferredTimescale: 600),
            queue: .main
        ) { [weak self, weak item] time in
            Task { @MainActor in
                guard let self else { return }
                let seconds = time.seconds
                if seconds.isFinite {
                    self.elapsed = max(0, seconds)
                    self.reportListenBeatIfNeeded(at: seconds)
                }
                let measured = item?.duration.seconds ?? .nan
                if measured.isFinite, measured > 0 { self.duration = measured }
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.finished() }
        }
        updateNowPlaying(track)
        resume()
    }

    func resume() {
        guard let player else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        player.play()
        playing = true
        updatePlaybackState()
        startListenReporting()
    }

    func pause() {
        player?.pause()
        playing = false
        listenTask?.cancel()
        listenTask = nil
        updatePlaybackState()
    }

    func stop() {
        listenTask?.cancel()
        listenTask = nil
        player?.pause()
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        player = nil
        trackID = nil
        playing = false
        elapsed = 0
        duration = nil
        lastReportedPlaybackTime = 0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
    }

    private func finished() {
        playing = false
        if let duration { elapsed = duration }
        listenTask?.cancel()
        listenTask = nil
        updatePlaybackState()
    }

    private func startListenReporting() {
        listenTask?.cancel()
        guard let trackID, let listenReporter else { return }
        lastReportedPlaybackTime = elapsed
        listenTask = Task { [weak self] in
            guard let self, self.playing, self.trackID == trackID else { return }
            await listenReporter(trackID, "play")
        }
    }

    /** Drive listen beats from AVPlayer's advancing media clock, not a sleeping task that iOS may suspend. */
    private func reportListenBeatIfNeeded(at playbackTime: Double) {
        guard
            playing,
            playbackTime - lastReportedPlaybackTime >= 9.5,
            let trackID,
            let listenReporter
        else { return }
        lastReportedPlaybackTime = playbackTime
        listenTask?.cancel()
        listenTask = Task { [weak self] in
            guard let self, self.playing, self.trackID == trackID else { return }
            await listenReporter(trackID, "beat")
        }
    }

    private func updateNowPlaying(_ track: FloorTrack) {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: track.title,
            MPMediaItemPropertyArtist: track.artist,
            MPMediaItemPropertyGenre: track.genre,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: 0,
            MPNowPlayingInfoPropertyPlaybackRate: 1,
        ]
        if let duration = track.duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func updatePlaybackState() {
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = player?.currentTime().seconds ?? 0
        info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1 : 0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
    }

    private func configureRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        commands.nextTrackCommand.isEnabled = false
        commands.previousTrackCommand.isEnabled = false
        remoteTargets = [
            commands.playCommand.addTarget { [weak self] _ in
                Task { @MainActor in self?.resume() }
                return .success
            },
            commands.pauseCommand.addTarget { [weak self] _ in
                Task { @MainActor in self?.pause() }
                return .success
            },
            commands.togglePlayPauseCommand.addTarget { [weak self] _ in
                Task { @MainActor in
                    guard let self else { return }
                    self.playing ? self.pause() : self.resume()
                }
                return .success
            },
        ]
    }

    private func configureAudioInterruptions() {
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            Task { @MainActor in
                guard
                    let self,
                    let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                    let type = AVAudioSession.InterruptionType(rawValue: rawType)
                else { return }

                switch type {
                case .began:
                    self.resumeAfterInterruption = self.playing
                    self.playing = false
                    self.listenTask?.cancel()
                    self.listenTask = nil
                    self.updatePlaybackState()
                case .ended:
                    let rawOptions = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                    let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
                    let shouldResume = self.resumeAfterInterruption && options.contains(.shouldResume)
                    self.resumeAfterInterruption = false
                    if shouldResume { self.resume() }
                @unknown default:
                    self.resumeAfterInterruption = false
                }
            }
        }
    }
}

private struct FloorView: View {
    @EnvironmentObject var session: SessionStore
    @StateObject var player = PlayerStore()
    @State var tracks: [FloorTrack] = []; @State var error: String?; @State var loading = true; @State var refreshing = false
    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    if loading { ProgressView("Loading the Floor").tint(Color.mute).foregroundStyle(Color.mute) }
                    else if let track = tracks.first { card(track) }
                    else {
                        VStack(spacing: 12) {
                            Image(systemName: error == nil ? "checkmark.circle" : "wifi.exclamationmark")
                                .font(.largeTitle)
                                .foregroundStyle(error == nil ? Color.cueLimeText : Color.danger)
                                .accessibilityHidden(true)
                            Text(error == nil ? "Floor clear" : "Could not refresh")
                                .font(.title2.bold()).foregroundStyle(Color.bone)
                            Text(error ?? "There are no tracks waiting for a decision.")
                                .foregroundStyle(Color.mute)
                                .multilineTextAlignment(.center)
                            if error != nil {
                                Button("Try again") { Task { await load() } }
                                    .buttonStyle(FloorButtonStyle(prominent: false))
                                    .padding(.top, 6)
                                    .disabled(refreshing)
                            }
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity, minHeight: 520)
            }
                .refreshable { beginPullRefresh() }
                .background(Color.boothBlack)
                .navigationTitle("The Floor")
                .toolbarBackground(Color.boothBlack, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            player.stop(); Task { await session.signOut() }
                        } label: {
                            Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                        }
                        .accessibilityLabel("Sign out")
                        .accessibilityHint("Ends this FloorTest session on this iPhone")
                    }
                }
                .task {
                    player.listenReporter = { trackID, event in
                        _ = try? await session.access {
                            try await APIClient.shared.reportListen(trackID: trackID, event: event, token: $0)
                        }
                    }
                    await load(showLoading: true)
                }
        }
    }
    func card(_ track: FloorTrack) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Eyebrow(track.artist)
                Text(track.title)
                    .font(.title2.weight(.bold))
                    .foregroundStyle(Color.bone)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    Text([track.genre, track.sender].filter { !$0.isEmpty }.joined(separator: " · "))
                        .foregroundStyle(Color.faint)
                    if let bpm = track.bpm {
                        Text("\(Int(bpm)) BPM").font(.readout()).foregroundStyle(Color.mute)
                    }
                }
                .font(.footnote)
                .fixedSize(horizontal: false, vertical: true)
            }
            Button { Task { await play(track) } } label: {
                Label(
                    player.trackID == track.id && player.playing ? "Pause" : "Play",
                    systemImage: player.trackID == track.id && player.playing ? "pause.fill" : "play.fill"
                )
            }
            .buttonStyle(FloorButtonStyle(prominent: false))
            .accessibilityHint(player.trackID == track.id && player.playing ? "Pauses this track" : "Starts this track")
            playbackProgress(track)
            ViewThatFits(in: .horizontal) {
                decisionButtons(track, vertical: false)
                decisionButtons(track, vertical: true)
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Color.danger) }
        }
        .padding(16)
        .background(Color.boothCard)
        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }
    @ViewBuilder
    func decisionButtons(_ track: FloorTrack, vertical: Bool) -> some View {
        let buttons = Group {
            Button { Task { await decide(track, "passed") } } label: {
                Label("Not for me", systemImage: "xmark")
            }
            .buttonStyle(FloorButtonStyle(prominent: false))
            .accessibilityHint("Removes this track from The Floor")
            Button { Task { await decide(track, "kept") } } label: {
                Label("Keep", systemImage: "checkmark")
            }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .accessibilityHint("Keeps this track and advances to the next one")
        }
        if vertical {
            VStack(spacing: 12) { buttons }
        } else {
            HStack(spacing: 12) { buttons }
        }
    }
    @ViewBuilder
    func playbackProgress(_ track: FloorTrack) -> some View {
        let elapsed = player.trackID == track.id ? player.elapsed : 0
        let duration = player.trackID == track.id ? (player.duration ?? track.duration) : track.duration
        VStack(spacing: 6) {
            ProgressView(value: duration.flatMap { $0 > 0 ? min(elapsed / $0, 1) : nil } ?? 0)
                .tint(Color.cueLimeText)
            HStack {
                Text(playbackTime(elapsed))
                Spacer()
                Text(duration.map(playbackTime) ?? "—:—")
            }
            .font(.readout(.caption))
            .foregroundStyle(Color.faint)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Playback progress")
        .accessibilityValue(duration.map { "\(playbackTime(elapsed)) of \(playbackTime($0))" } ?? playbackTime(elapsed))
    }
    func playbackTime(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "0:00" }
        let whole = Int(seconds.rounded(.down))
        return "\(whole / 60):\(String(format: "%02d", whole % 60))"
    }
    func load(showLoading: Bool = false) async {
        guard !refreshing else { return }
        refreshing = true
        if showLoading { loading = true }
        error = nil
        defer { refreshing = false; loading = false }
        do {
            tracks = try await session.access { try await APIClient.shared.queue(token: $0) }
        } catch is CancellationError {
            self.error = "The refresh was interrupted. Try again."
        } catch let urlError as URLError where urlError.code == .cancelled {
            self.error = "The refresh was interrupted. Try again."
        } catch {
            self.error = error.localizedDescription
        }
    }
    func beginPullRefresh() {
        // SwiftUI may cancel its refresh task as the pull gesture settles. Keep the
        // network request in an independent task so releasing the gesture cannot
        // turn a successful reload into URLError.cancelled.
        Task { await load() }
    }
    func play(_ track: FloorTrack) async {
        do { player.toggle(track, url: try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }) }
        catch { self.error = error.localizedDescription }
    }
    func decide(_ track: FloorTrack, _ decision: String) async {
        do { try await session.access { try await APIClient.shared.decide(trackID: track.id, decision: decision, token: $0) }; player.stop(); tracks.removeAll { $0.id == track.id } }
        catch { self.error = error.localizedDescription }
    }
}
