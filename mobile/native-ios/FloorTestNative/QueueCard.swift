import SwiftUI
import UIKit

/// One Queue card (floor-queue-spec.md, Queue): square artwork with a play circle, then artist, title, genre · sender
/// and BPM, the sender's message (up to three lines) when there is one, and the scrubber once the track is loaded. Art and words are one VoiceOver element with Keep and Not for
/// me as actions; the scrubber is its own adjustable element. Playing shows as a 2 pt bone border.
struct QueueCard: View {
    let track: FloorTrack
    let art: UIImage?
    let artSide: CGFloat
    let loaded: Bool
    let playing: Bool
    let elapsed: Double
    let duration: Double?
    let drag: CGFloat
    /// Nil while the player can't seek: the bar then shows progress only.
    var onSeek: ((Double) -> Void)?
    let onPlay: () -> Void
    let onDecide: (String) -> Void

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
                .stroke(playing ? Color.bone : Color.boothLine, lineWidth: playing ? 2 : 1)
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
                if let note = QueueCopy.message(track) {
                    Text(verbatim: note)
                        .font(.subheadline)
                        .foregroundStyle(Color.mute)
                        .lineLimit(QueueCopy.messageLines)
                        .padding(.leading, 12)
                        .overlay(alignment: .leading) { Rectangle().fill(Color.boothLine).frame(width: 2) }
                        .padding(.top, 4)
                }
            }
            .padding(16)
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: onPlay)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: QueueCopy.cardLabel(track)))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(playing ? "Pauses this track" : "Plays this track")
        .accessibilityAction(.default, onPlay)
        .accessibilityAction(named: "Keep") { onDecide("kept") }
        .accessibilityAction(named: "Not for me") { onDecide("passed") }
    }

    private var artwork: some View {
        ZStack {
            if let art {
                Image(uiImage: art).resizable().scaledToFill()
            } else {
                Color.boothRaised
                Image(systemName: "music.note").font(.system(size: 56)).foregroundStyle(Color.faint)
            }
            Circle()
                .fill(Color.black.opacity(0.55))
                .frame(width: 64, height: 64)
                .queueControlFrame()
                .overlay(
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundStyle(Color.white)
                )
        }
        .frame(width: artSide, height: artSide)
        .clipped()
        .overlay(alignment: drag > 0 ? .topLeading : .topTrailing) { stamp }
        .frame(maxWidth: .infinity)
        .background(Color.boothRaised)
        .accessibilityHidden(true)
    }

    /// Which way the card goes while it is dragged: always a dark pill, so the night tokens read on any artwork.
    @ViewBuilder private var stamp: some View {
        if drag != 0 {
            Text(drag > 0 ? "Keep" : "Not for me")
                .font(.headline)
                .foregroundStyle(drag > 0 ? Color.bone : Color.mute)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Color.boothBlack.opacity(0.85), in: Capsule())
                .environment(\.colorScheme, .dark)
                .padding(12)
                .opacity(min(Double(abs(drag)) / QueueSwipe.commitDistance, 1))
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
    static let maxBytes = 5_000_000
    private static let session = APIClient.uncachedSession()

    static func data(from url: URL, token: String) async throws -> Data {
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

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest
        ) async -> URLRequest? { nil }
    }
}
