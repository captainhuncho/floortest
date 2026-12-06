import AVFoundation
import MediaPlayer
import SwiftUI

@MainActor
final class PlayerStore: ObservableObject {
    @Published var trackID: Int?; @Published var playing = false
    /// A project track (the desk's own library) playing. Kept apart from `trackID`: library ids are their own numbers,
    /// so they never mark a received track as playing and never send listens or finishes for one.
    @Published private(set) var libraryTrackID: Int?
    @Published var elapsed: Double = 0
    @Published var duration: Double?
    var listenReporter: ((Int, String) async -> Void)?
    /// Called when a track plays to its end, with that track's id: Prepare's Play all moves on to the next track.
    var onFinish: ((Int) -> Void)?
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

    func toggle(_ track: FloorTrack, url: URL, library: Bool = false) {
        if (library ? libraryTrackID : trackID) == track.id, player != nil {
            playing ? pause() : resume()
            return
        }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        let item = AVPlayerItem(url: url)
        player = AVPlayer(playerItem: item)
        trackID = library ? nil : track.id
        libraryTrackID = library ? track.id : nil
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

    /// Moves the loaded track to `seconds`. A jump forward doesn't count as listening: the listen clock restarts here.
    func seek(to seconds: Double) {
        guard let player, seconds.isFinite else { return }
        let target = min(max(seconds, 0), duration ?? seconds)
        elapsed = target
        lastReportedPlaybackTime = target
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = target
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    func stop() {
        listenTask?.cancel()
        listenTask = nil
        player?.pause()
        if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        player = nil
        trackID = nil
        libraryTrackID = nil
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
        if let trackID { onFinish?(trackID) }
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
