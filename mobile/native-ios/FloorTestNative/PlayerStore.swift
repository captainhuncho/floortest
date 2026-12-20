import AVFoundation
import MediaPlayer
import SwiftUI
import UIKit

/// One track the player can load: what it shows at once, and how to fetch its short-lived audio link (again on retry).
struct PlayerItem: Identifiable {
    let track: FloorTrack
    /// A project track (the desk's own library): never marks a received track as playing, never sends listens.
    var library = false
    let audioURL: @MainActor () async throws -> URL

    var id: Int { track.id }
}

@MainActor
final class PlayerStore: ObservableObject {
    /// The rules live in PlayerRules (PlayerModel.swift); this store only applies them to the sound and the lock screen.
    @Published private(set) var status: PlayerStatus = .idle
    @Published private(set) var source: PlayerSource?
    /// The loaded track's title, artist and art, set the moment play is asked for (before its link arrives).
    @Published private(set) var current: FloorTrack?
    @Published private(set) var trackID: Int?
    /// A project track (the desk's own library) loaded. Kept apart from `trackID`: library ids are their own numbers,
    /// so they never mark a received track as playing and never send listens or finishes for one.
    @Published private(set) var libraryTrackID: Int?
    @Published var elapsed: Double = 0
    @Published var duration: Double?
    var listenReporter: ((Int, String) async -> Void)?
    /// Loads a track's artwork (an API path) with the signed-in token, for the lock screen.
    var artLoader: ((String, ArtSize) async -> Data?)?
    /// A Queue card's track played to the end: the Queue moves it down and plays the next card (owner, 9 Dec).
    /// Runs from here, not from a view, so it also carries on with the screen locked or on another tab.
    var queueTrackEnded: ((Int) async -> Void)?
    /// The loaded track's art, loaded once for the lock screen and shared with the mini and full players.
    @Published private(set) var artImage: UIImage?

    var playing: Bool { status == .playing }
    var hasPrevious: Bool { source.map(PlayerRules.hasPrevious) ?? false }
    var hasNext: Bool { source.map(PlayerRules.hasNext) ?? false }
    var controls: PlayerControls { source.map { PlayerRules.controls(for: $0.origin) } ?? .skip10 }

    private var items: [PlayerItem] = []
    private var player: AVPlayer?
    private var remoteTargets: [(MPRemoteCommand, Any)] = []
    private var endObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var routeObserver: NSObjectProtocol?
    private var timeObserver: Any?
    private var itemStatusObservation: NSKeyValueObservation?
    private var timeControlObservation: NSKeyValueObservation?
    private var resumeAfterInterruption = false
    private var listenTask: Task<Void, Never>?
    private var artTask: Task<Void, Never>?
    private var lastReportedPlaybackTime: Double = 0
    /// Each load gets a new token; a link that arrives after another track was asked for is dropped.
    private var loadToken = UUID()
    /// True while the user wants sound (play pressed, not paused): a stall then shows as loading, not paused.
    private var wantsPlay = false
    private var artwork: MPMediaItemArtwork?
    #if DEBUG
    /// A no-network track for screenshots (launch argument -FTPlayerFixture queue|prepare). Compiled out of Release.
    private var fixture = false
    #endif

    init() {
        // Only the category at launch: the session goes active on the first play (resume), so opening the app never
        // stops music another app is playing (board #154).
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        configureRemoteCommands()
        configureAudioInterruptions()
        configureRouteChanges()
        // A sign-in that ends stops the music and clears the lock screen at once, even in the background (board #146).
        SignInEnded.register(self) { [weak self] in self?.stop() }
        applyCommands()
    }

    deinit {
        listenTask?.cancel()
        artTask?.cancel()
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        for observer in [endObserver, interruptionObserver, routeObserver].compactMap({ $0 }) {
            NotificationCenter.default.removeObserver(observer)
        }
        for (command, target) in remoteTargets { command.removeTarget(target) }
    }

    // MARK: Asking for sound

    /// Plays `items[index]`, remembering the rest for Previous / Next. Tapping the loaded track again pauses or resumes.
    /// Returns false when the link couldn't be fetched, so the page can say so.
    @discardableResult
    func play(_ items: [PlayerItem], at index: Int, origin: PlayerOrigin) async -> Bool {
        guard items.indices.contains(index) else { return false }
        let item = items[index]
        if isLoaded(item), player != nil || isFixture {
            toggle()
            return true
        }
        self.items = items
        source = PlayerSource(origin: origin, trackIDs: items.map(\.id), index: index)
        return await load(index: index, at: 0)
    }

    /// One track with nothing before or after it (Search, a collection's cover).
    @discardableResult
    func play(_ item: PlayerItem, origin: PlayerOrigin = .single) async -> Bool {
        await play([item], at: 0, origin: origin)
    }

    func isLoaded(_ item: PlayerItem) -> Bool {
        item.library ? libraryTrackID == item.id : trackID == item.id
    }

    func toggle() {
        switch status {
        case .playing, .loading: pause()
        case .failed(.network): Task { await retry() }
        case .failed(.unavailable), .idle: break
        case .paused, .ended: resume()
        }
    }

    func resume() {
        if case .failed = status { return }
        if status == .ended { seek(to: 0) }
        wantsPlay = true
        #if DEBUG
        if fixture { setStatus(.playing); return }
        #endif
        guard let player else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        player.play()
        setStatus(player.timeControlStatus == .playing ? .playing : (status == .loading ? .loading : .playing))
        startListenReporting()
    }

    func pause() {
        wantsPlay = false
        player?.pause()
        listenTask?.cancel()
        listenTask = nil
        if status == .playing || status == .loading { setStatus(.paused) }
    }

    /// Moves the loaded track to `seconds`. A jump forward doesn't count as listening: the listen clock restarts here.
    func seek(to seconds: Double) {
        guard seconds.isFinite, player != nil || isFixture else { return }
        let target = min(max(seconds, 0), duration ?? seconds)
        elapsed = target
        lastReportedPlaybackTime = target
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        if status == .ended, let duration, target < duration { setStatus(.paused) }
        updateNowPlayingTime()
    }

    /// Back or forward 10 s (Queue and single tracks).
    func skip(by delta: Double) {
        seek(to: PlayerRules.skip(from: elapsed, by: delta, duration: duration))
    }

    func next() async {
        guard let source, PlayerRules.hasNext(source) else { return }
        await load(index: source.index + 1, at: 0)
    }

    /// Past 3 s restarts the track; otherwise the track before (the first track only restarts).
    func previous() async {
        guard let source else { return }
        switch PlayerRules.previous(source, elapsed: elapsed) {
        case .restart: seek(to: 0)
        case .track(let index): await load(index: index, at: 0)
        }
    }

    /// After a failed link or connection: fetch a fresh link (they last 5 minutes) and carry on where it stopped.
    @discardableResult
    func retry() async -> Bool {
        guard let source, status == .failed(.network) else { return false }
        return await load(index: source.index, at: elapsed)
    }

    func stop() {
        loadToken = UUID()
        wantsPlay = false
        listenTask?.cancel()
        listenTask = nil
        artTask?.cancel()
        artTask = nil
        tearDownPlayer()
        // Closing the player hands the sound back, so music another app was playing can carry on.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        items = []
        source = nil
        current = nil
        trackID = nil
        libraryTrackID = nil
        status = .idle
        elapsed = 0
        duration = nil
        artwork = nil
        artImage = nil
        lastReportedPlaybackTime = 0
        #if DEBUG
        fixture = false
        #endif
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
        applyCommands()
    }

    // MARK: Loading

    /// Shows the track at once (loading), then fetches its link. A link that comes back after another ask is ignored.
    @discardableResult
    private func load(index: Int, at start: Double) async -> Bool {
        guard items.indices.contains(index), var source else { return false }
        let item = items[index]
        let sameTrack = isLoaded(item)
        source.index = index
        self.source = source
        tearDownPlayer()
        listenTask?.cancel()
        listenTask = nil
        current = item.track
        trackID = item.library ? nil : item.id
        libraryTrackID = item.library ? item.id : nil
        elapsed = start
        if !sameTrack { duration = item.track.duration }
        lastReportedPlaybackTime = start
        wantsPlay = true
        status = .loading
        if !sameTrack { artwork = nil; artImage = nil; loadArtwork(for: item.track) }
        updateNowPlayingInfo()
        applyCommands()
        #if DEBUG
        if fixture { setStatus(.playing); return true }
        #endif

        let token = UUID()
        loadToken = token
        do {
            let url = try await item.audioURL()
            guard loadToken == token else { return false }
            startPlayer(url: url, at: start)
            return true
        } catch {
            guard loadToken == token else { return false }
            wantsPlay = false
            setStatus(.failed(PlayerRules.failure(for: error)))
            return false
        }
    }

    private func startPlayer(url: URL, at start: Double) {
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        self.player = player
        if start > 0 { player.seek(to: CMTime(seconds: start, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
        timeObserver = player.addPeriodicTimeObserver(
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
                if measured.isFinite, measured > 0, measured != self.duration {
                    self.duration = measured
                    self.updateNowPlayingInfo()
                }
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in await self?.finished() }
        }
        // An expired or broken link fails here, after the link itself was fetched: Try again fetches a new one.
        itemStatusObservation = item.observe(\.status) { [weak self] observed, _ in
            guard observed.status == .failed else { return }
            Task { @MainActor in
                guard let self, self.player?.currentItem === observed else { return }
                self.wantsPlay = false
                self.listenTask?.cancel()
                self.setStatus(.failed(.network))
            }
        }
        // Waiting for data while play is wanted shows as loading; sound arriving shows as playing.
        timeControlObservation = player.observe(\.timeControlStatus) { [weak self] observed, _ in
            let state = observed.timeControlStatus
            Task { @MainActor in
                guard let self, self.player === observed, self.wantsPlay else { return }
                switch state {
                case .playing: self.setStatus(.playing)
                case .waitingToPlayAtSpecifiedRate: if self.status != .ended { self.setStatus(.loading) }
                case .paused: break
                @unknown default: break
                }
            }
        }
        resume()
    }

    private func tearDownPlayer() {
        itemStatusObservation = nil
        timeControlObservation = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        player?.pause()
        player = nil
    }

    /// Ended, listens stop, lock screen at rate 0; a list then carries on to its next track (PlayerRules.afterEnd).
    private func finished() async {
        wantsPlay = false
        if let duration { elapsed = duration }
        listenTask?.cancel()
        listenTask = nil
        setStatus(.ended)
        guard let source else { return }
        if case .next(let index) = PlayerRules.afterEnd(source) { await load(index: index, at: 0); return }
        if source.origin == .queue, let trackID { await queueTrackEnded?(trackID) }
    }

    // MARK: Listens (received tracks only)

    private func startListenReporting() {
        listenTask?.cancel()
        guard !isFixture, let trackID, let listenReporter else { return }
        lastReportedPlaybackTime = elapsed
        listenTask = Task { [weak self] in
            guard let self, self.wantsPlay, self.trackID == trackID else { return }
            await listenReporter(trackID, "play")
        }
    }

    /** Drive listen beats from AVPlayer's advancing media clock, not a sleeping task that iOS may suspend. */
    private func reportListenBeatIfNeeded(at playbackTime: Double) {
        guard
            playing,
            !isFixture,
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

    // MARK: Lock screen and Control Center

    private func setStatus(_ new: PlayerStatus) {
        guard status != new else { return }
        status = new
        updateNowPlayingTime()
        applyCommands()
    }

    /// Title, artist, length and artwork: on track change, length first known and artwork loaded. Not every tick.
    private func updateNowPlayingInfo() {
        guard let current else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: current.title,
            MPMediaItemPropertyArtist: current.artist,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1 : 0,
        ]
        if let duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let artwork = artwork ?? Self.crestArtwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
    }

    /// Play, pause, seek and end: the position and rate only.
    private func updateNowPlayingTime() {
        guard current != nil else { return }
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
        info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1 : 0
        if let duration { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
    }

    private func loadArtwork(for track: FloorTrack) {
        artTask?.cancel()
        guard let path = track.art, let artLoader else { return }
        let id = track.id
        artTask = Task { [weak self] in
            // The large copy first (already in memory from the screen, so no wait), then the original over it.
            for size in PlayerArt.sizes(for: path) {
                guard let data = await artLoader(path, size), !Task.isCancelled, let image = UIImage(data: data) else { continue }
                guard let self, self.current?.id == id else { return }
                self.artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                self.artImage = image
                self.updateNowPlayingInfo()
            }
        }
    }

    /// No track art: the Crest on booth black.
    private static let crestArtwork: MPMediaItemArtwork? = {
        guard let crest = UIImage(named: "Crest") else { return nil }
        let side: CGFloat = 600
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            UIColor(Color.boothBlack).setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            let inset = side * 0.25
            crest.draw(in: CGRect(x: inset, y: inset, width: side - inset * 2, height: side - inset * 2))
        }
        return MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }()

    /// Only the commands the app itself shows for this track are on (PlayerRules.commands).
    private func applyCommands() {
        let on = PlayerRules.commands(source: source, status: status)
        let commands = MPRemoteCommandCenter.shared()
        commands.playCommand.isEnabled = on.playPause
        commands.pauseCommand.isEnabled = on.playPause
        commands.togglePlayPauseCommand.isEnabled = on.playPause
        commands.nextTrackCommand.isEnabled = on.next
        commands.previousTrackCommand.isEnabled = on.previous
        commands.skipBackwardCommand.isEnabled = on.skip
        commands.skipForwardCommand.isEnabled = on.skip
        commands.changePlaybackPositionCommand.isEnabled = on.seek
    }

    private func configureRemoteCommands() {
        let commands = MPRemoteCommandCenter.shared()
        commands.skipBackwardCommand.preferredIntervals = [NSNumber(value: PlayerRules.skipSeconds)]
        commands.skipForwardCommand.preferredIntervals = [NSNumber(value: PlayerRules.skipSeconds)]
        func on(_ command: MPRemoteCommand, _ action: @escaping @MainActor (PlayerStore, MPRemoteCommandEvent) async -> Void) {
            let target = command.addTarget { [weak self] event in
                Task { @MainActor in
                    guard let self else { return }
                    await action(self, event)
                }
                return .success
            }
            remoteTargets.append((command, target))
        }
        on(commands.playCommand) { store, _ in store.resume() }
        on(commands.pauseCommand) { store, _ in store.pause() }
        on(commands.togglePlayPauseCommand) { store, _ in store.toggle() }
        on(commands.nextTrackCommand) { store, _ in await store.next() }
        on(commands.previousTrackCommand) { store, _ in await store.previous() }
        on(commands.skipBackwardCommand) { store, _ in store.skip(by: -PlayerRules.skipSeconds) }
        on(commands.skipForwardCommand) { store, _ in store.skip(by: PlayerRules.skipSeconds) }
        on(commands.changePlaybackPositionCommand) { store, event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else { return }
            store.seek(to: event.positionTime)
        }
    }

    private func configureAudioInterruptions() {
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let rawOptions = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            Task { @MainActor in
                guard let self, let rawType, let type = AVAudioSession.InterruptionType(rawValue: rawType) else { return }
                switch type {
                case .began:
                    self.resumeAfterInterruption = self.playing
                    self.pause()
                case .ended:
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

    /// Headphones pulled or a speaker gone: pause, in the app and on the lock screen alike.
    private func configureRouteChanges() {
        routeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            Task { @MainActor in
                guard let self, let raw, AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable,
                      self.wantsPlay
                else { return }
                self.pause()
            }
        }
    }

    private var isFixture: Bool {
        #if DEBUG
        return fixture
        #else
        return false
        #endif
    }
}

#if DEBUG
extension PlayerStore {
    /// Seeds three no-network tracks, paused at 1:26 of 3:48, for renders. `-FTPlayerFixture queue` (default) or
    /// `prepare` sets where they came from. Never in Release; never tap decision controls with it (board #276).
    func seedFixtureFromLaunchArguments() {
        guard let value = UserDefaults.standard.string(forKey: "FTPlayerFixture") else { return }
        let origin: PlayerOrigin = value == "prepare" ? .prepare : value == "collection" ? .collection : .queue
        let titles = [("Night Bus Home", "Ama Serwaa"), ("Harmattan", "Kojo Mensah and the Lagoon Band"),
                      ("Low Tide", "Efua")]
        let fixtureItems = titles.enumerated().map { offset, entry in
            PlayerItem(
                track: FloorTrack(id: 900_001 + offset, title: entry.0, artist: entry.1, genre: "House", bpm: nil,
                                  duration: 228, setsOk: false, createdAt: 0, sender: "", collection: nil, audio: ""),
                audioURL: { throw URLError(.notConnectedToInternet) }
            )
        }
        stop()
        fixture = true
        items = origin == .queue ? Array(fixtureItems.prefix(1)) : fixtureItems
        source = PlayerSource(origin: origin, trackIDs: items.map(\.id), index: 0)
        current = items[0].track
        trackID = items[0].id
        duration = 228
        elapsed = 86
        status = .paused
        updateNowPlayingInfo()
        applyCommands()
    }
}
#endif
