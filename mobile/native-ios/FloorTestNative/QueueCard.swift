import SwiftUI
import UIKit

/// One Queue card (floor-queue-spec.md, Queue): square artwork you tap to play or pause, then artist, title,
/// genre · sender and BPM, and the scrubber once the track is loaded. Art and words are one VoiceOver element with
/// Keep, Not for me and Later as actions; the scrubber is its own adjustable element. Playing shows as a 2 pt lime
/// edge (olive by day) and a "Playing" tag; idle shows "Tap to play".
struct QueueCard<Swipe: Gesture>: View {
    let track: FloorTrack
    let art: UIImage?
    let artSide: CGFloat
    let loaded: Bool
    let playing: Bool
    let elapsed: Double
    let duration: Double?
    /// The card's drag: sideways for Keep or Not for me, up for Later.
    let drag: CGSize
    /// Nil while the player can't seek: the bar then shows progress only.
    var onSeek: ((Double) -> Void)?
    let onPlay: () -> Void
    let onDecide: (String) -> Void
    let onLater: () -> Void
    /// Tap and swipe in one gesture on the artwork and words, so a swipe up there is never taken by the page scroll.
    let swipe: Swipe

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            details
            if loaded {
                QueueScrubberView(elapsed: elapsed, duration: duration, onSeek: onSeek)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
            }
        }
        .background(Color.boothCard)
        .overlay(
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                .stroke(playing ? Color.cueLimeText : Color.boothLine, lineWidth: playing ? 2 : 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 0) {
            artwork
            VStack(alignment: .leading, spacing: 8) {
                Eyebrow(track.artist)
                Text(verbatim: track.title)
                    .font(.title.weight(.bold))
                    .foregroundStyle(Color.bone)
                    .fixedSize(horizontal: false, vertical: true)
                meta
            }
            .padding(16)
        }
        .contentShape(Rectangle())
        .gesture(swipe)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: QueueCopy.cardLabel(track)))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(playing ? "Pauses this track" : "Plays this track")
        .accessibilityAction(.default, onPlay)
        .accessibilityAction(named: "Keep") { onDecide("kept") }
        .accessibilityAction(named: "Not for me") { onDecide("passed") }
        .accessibilityAction(named: "Later", onLater)
    }

    private var artwork: some View {
        ZStack {
            if let art {
                Image(uiImage: art).resizable().scaledToFill()
            } else {
                Color.boothRaised
                Image(systemName: "music.note").font(.system(size: 56)).foregroundStyle(Color.faint)
            }
        }
        .frame(width: artSide, height: artSide)
        .clipped()
        .overlay(alignment: .bottomLeading) { playTag }
        .overlay(alignment: stampAlignment) { stamp }
        .frame(maxWidth: .infinity)
        .background(Color.boothRaised)
        .accessibilityHidden(true)
    }

    /// "Playing" while it plays, "Tap to play" otherwise: a dark pill, so it reads on any artwork.
    private var playTag: some View {
        HStack(spacing: 6) {
            if playing { Circle().fill(Color.cueLimeText).frame(width: 7, height: 7) }
            Text(playing ? "Playing" : "Tap to play")
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color.bone)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Color.boothBlack.opacity(0.75), in: Capsule())
        .environment(\.colorScheme, .dark)
        .padding(12)
    }

    private var goingUp: Bool { drag.height < 0 && -drag.height > abs(drag.width) }
    private var stampAlignment: Alignment { goingUp ? .top : (drag.width > 0 ? .topLeading : .topTrailing) }
    private var stampWord: String { goingUp ? "Later" : (drag.width > 0 ? "Keep" : "Not for me") }
    private var dragDistance: Double { Double(goingUp ? -drag.height : abs(drag.width)) }

    /// Which way the card goes while it is dragged: always a dark pill, so the night tokens read on any artwork.
    @ViewBuilder private var stamp: some View {
        if drag != .zero {
            Text(stampWord)
                .font(.headline)
                .foregroundStyle(drag.width > 0 || goingUp ? Color.bone : Color.mute)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Color.boothBlack.opacity(0.85), in: Capsule())
                .environment(\.colorScheme, .dark)
                .padding(12)
                .opacity(min(dragDistance / QueueSwipe.commitDistance, 1))
        }
    }

    private var metaLine: String { [track.genre, track.sender].filter { !$0.isEmpty }.joined(separator: " · ") }

    private var meta: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 6) { metaParts }
            VStack(alignment: .leading, spacing: 4) { metaParts }
        }
        .font(.footnote)
    }

    @ViewBuilder private var metaParts: some View {
        if !metaLine.isEmpty {
            Text(verbatim: metaLine).foregroundStyle(Color.faint).fixedSize(horizontal: false, vertical: true)
        }
        if let bpm = track.bpm {
            Text(verbatim: "\(Int(bpm)) BPM").font(.readout()).foregroundStyle(Color.mute)
        }
    }
}

/// The bone progress bar with mono times. A 44 pt tall drag target and VoiceOver-adjustable when it can seek.
struct QueueScrubberView: View {
    let elapsed: Double
    let duration: Double?
    var onSeek: ((Double) -> Void)?
    @State private var dragSeconds: Double?

    private var shown: Double { dragSeconds ?? elapsed }

    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.boothRaised).frame(height: 4)
                    Capsule()
                        .fill(Color.bone)
                        .frame(width: geo.size.width * QueueScrubber.fraction(elapsed: shown, duration: duration), height: 4)
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
                // Always takes the touch, even before it can seek, so the card never swipes or plays from here.
                .highPriorityGesture(scrub(width: geo.size.width))
            }
            .frame(height: 44)
            .queueControlFrame()
            HStack {
                Text(verbatim: QueueScrubber.clock(shown))
                Spacer()
                if let duration, duration > 0 { Text(verbatim: QueueScrubber.clock(duration)) }
            }
            .font(.readout())
            .foregroundStyle(Color.mute)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Playback progress")
        .accessibilityValue(Text(verbatim: QueueScrubber.spoken(elapsed: shown, duration: duration)))
        // Until the player can seek, the bar only shows progress and VoiceOver says so.
        .accessibilityHint(onSeek == nil ? "Shows progress only" : "")
        .modifier(Adjustable(elapsed: elapsed, duration: duration, onSeek: onSeek))
    }

    private func scrub(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                guard onSeek != nil, let duration, duration > 0 else { return }
                dragSeconds = QueueScrubber.seconds(atX: value.location.x, width: width, duration: duration)
            }
            .onEnded { value in
                if let duration, duration > 0 {
                    onSeek?(QueueScrubber.seconds(atX: value.location.x, width: width, duration: duration))
                }
                dragSeconds = nil
            }
    }

    /// Swipe up or down with VoiceOver to move 10 seconds; added only when the player can seek.
    private struct Adjustable: ViewModifier {
        let elapsed: Double
        let duration: Double?
        let onSeek: ((Double) -> Void)?

        func body(content: Content) -> some View {
            if let onSeek, let duration, duration > 0 {
                content.accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: onSeek(QueueScrubber.stepped(elapsed, forward: true, duration: duration))
                    case .decrement: onSeek(QueueScrubber.stepped(elapsed, forward: false, duration: duration))
                    @unknown default: break
                    }
                }
            } else {
                content
            }
        }
    }
}

/// Loads a queue track's artwork with the bearer token. The URL comes only from `APIClient.artURL` (our host, https).
/// Nothing is cached on disk, redirects are not followed (the token never goes to another host), and any failure
/// leaves the placeholder with no error.
enum QueueArtLoader {
    /// Pictures now come as uploaded (covers at most 4,000,000 bytes; track art 4000 px WebP), so this leaves room.
    static let maxBytes = 12_000_000
    private static let session = APIClient.uncachedSession()

    /// Pictures already fetched while the app runs, kept in memory only and never written to the phone: the art is
    /// private. Every screen and the lock screen read through here, so a picture fetched once shows at once everywhere.
    private static let cache: NSCache<NSURL, NSData> = {
        let cache = NSCache<NSURL, NSData>()
        // Room for the warm-up's full-size pictures (owner, 8 Dec); the system still empties it under memory pressure.
        cache.totalCostLimit = 150_000_000
        return cache
    }()
    private static let inFlight = InFlight()

    static func data(from url: URL, token: String) async throws -> Data {
        if let hit = cache.object(forKey: url as NSURL) { return hit as Data }
        let data = try await inFlight.run(url) { try await fetch(url, token: token) }
        cache.setObject(data as NSData, forKey: url as NSURL, cost: data.count)
        return data
    }

    /// A sign-in that ends takes its pictures with it, so the next person on this phone never sees them.
    static func clear() { cache.removeAllObjects() }

    /// Fetches `paths` into the memory cache as the app opens, four at a time. A picture that fails is skipped; its
    /// screen asks again when it shows. Pictures are fetched as the 1080 px copy (`large`) the tiles,
    /// headers and Queue cards show, so the warmed copy is the one shown.
    static func warm(_ paths: [String], session: SessionStore) async {
        let urls = paths.compactMap { APIClient.shared.artURL($0, size: .large) }
        await withTaskGroup(of: Void.self) { group in
            let first = min(4, urls.count)
            for url in urls.prefix(first) {
                group.addTask { _ = try? await session.access { try await data(from: url, token: $0) } }
            }
            var next = first
            while await group.next() != nil, next < urls.count {
                let url = urls[next]
                next += 1
                group.addTask { _ = try? await session.access { try await data(from: url, token: $0) } }
            }
        }
    }

    private static func fetch(_ url: URL, token: String) async throws -> Data {
        var request = URLRequest(url: url)
        request.timeoutInterval = 10
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("image/webp,image/*", forHTTPHeaderField: "Accept")
        let (data, response) = try await session.data(for: request, delegate: NoRedirects())
        guard let http = response as? HTTPURLResponse else { throw FloorTestError.unsupportedResponse }
        if http.statusCode == 401 { throw FloorTestError.signedOut }
        guard http.statusCode == 200, data.count <= maxBytes else { throw FloorTestError.unsupportedResponse }
        return data
    }

    /// Decoded no bigger than it is shown (`side` points at the screen's scale).
    static func image(_ data: Data, side: CGFloat, scale: CGFloat) -> UIImage? {
        guard let image = UIImage(data: data) else { return nil }
        let (width, height) = (image.size.width * image.scale, image.size.height * image.scale)
        // The art fills a square, so the shorter edge sets the size; the aspect ratio is kept.
        let factor = side * scale / max(min(width, height), 1)
        guard factor > 0, factor < 1 else { return image }
        return image.preparingThumbnail(of: CGSize(width: width * factor, height: height * factor)) ?? image
    }

    /// One download per picture at a time: a second ask for the same link waits for the first.
    private actor InFlight {
        private var tasks: [URL: Task<Data, Error>] = [:]

        func run(_ url: URL, _ work: @escaping @Sendable () async throws -> Data) async throws -> Data {
            if let running = tasks[url] { return try await running.value }
            let task = Task { try await work() }
            tasks[url] = task
            defer { tasks[url] = nil }
            return try await task.value
        }
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest
        ) async -> URLRequest? { nil }
    }
}
