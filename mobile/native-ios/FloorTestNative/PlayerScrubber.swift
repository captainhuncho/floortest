import SwiftUI

/// The full player's scrubber (spec 6.4): a 4 pt track with a thumb, elapsed on the left and time left on the right.
/// It shares its maths with the Queue card's bar (QueueScrubber), so both seek the same way; the Queue card keeps its
/// own look. The drag takes priority over the player's dismiss drag and reports `scrubbing` so the two never mix.
struct PlayerScrubber: View {
    let elapsed: Double
    let duration: Double?
    var ended = false
    var onSeek: ((Double) -> Void)?
    @Binding var scrubbing: Bool

    @State private var dragSeconds: Double?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var shown: Double {
        if let dragSeconds { return dragSeconds }
        if ended, let duration { return duration }
        return elapsed
    }
    private var known: Bool { (duration ?? 0) > 0 }

    var body: some View {
        VStack(spacing: 2) {
            GeometryReader { geo in
                let fraction = QueueScrubber.fraction(elapsed: shown, duration: duration)
                let thumb: CGFloat = dragSeconds == nil ? 12 : 20
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.boothField).frame(height: 4)
                    Capsule().fill(Color.bone).frame(width: geo.size.width * fraction, height: 4)
                    if onSeek != nil && known {
                        Circle().fill(Color.bone)
                            .frame(width: thumb, height: thumb)
                            .offset(x: geo.size.width * fraction - thumb / 2)
                            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: thumb)
                    }
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
                .highPriorityGesture(scrub(width: geo.size.width))
            }
            .frame(height: 44)
            ViewThatFits(in: .horizontal) {
                HStack { elapsedText; Spacer(); remainingText }
                VStack(alignment: .leading, spacing: 2) { elapsedText; remainingText }
            }
            .font(.readout(.footnote))
            .foregroundStyle(Color.mute)
            .accessibilityHidden(true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "Playback position"))
        .accessibilityValue(Text(verbatim: known ? QueueScrubber.spoken(elapsed: shown, duration: duration) : "Duration unknown"))
        .accessibilityHint(Text(verbatim: onSeek == nil ? "Shows progress only" : ""))
        .modifier(Adjustable(elapsed: elapsed, duration: duration, onSeek: onSeek))
    }

    private var elapsedText: some View { Text(verbatim: QueueScrubber.clock(shown)) }

    private var remainingText: some View {
        Text(verbatim: duration.flatMap { $0 > 0 ? "-" + QueueScrubber.clock(max($0 - shown, 0)) : nil } ?? "-:--")
    }

    private func scrub(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                scrubbing = true
                guard onSeek != nil, let duration, duration > 0 else { return }
                dragSeconds = QueueScrubber.seconds(atX: value.location.x, width: width, duration: duration)
            }
            .onEnded { value in
                if let duration, duration > 0 {
                    onSeek?(QueueScrubber.seconds(atX: value.location.x, width: width, duration: duration))
                }
                dragSeconds = nil
                scrubbing = false
            }
    }

    /// VoiceOver: swipe up or down to move 10 seconds, only when it can seek.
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
