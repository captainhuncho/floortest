import SwiftUI
import UIKit

/// One Up next row (owner, 8 Dec, option A): 44 pt cover, title, "artist · genre" underneath, BPM over length on the
/// right in mono, a dash when there is no BPM. A tap plays the track (it moves to the top).
struct QueueUpNextRow: View {
    let track: FloorTrack
    let art: UIImage?
    let later: Bool
    let onPlay: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var lines: Int { typeSize.isAccessibilitySize ? 3 : 1 }

    var body: some View {
        Button(action: onPlay) {
            HStack(spacing: 12) {
                cover
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(verbatim: track.title)
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Color.bone)
                            .lineLimit(lines)
                        if later { laterMark }
                    }
                    let subtitle = QueueCopy.rowSubtitle(track)
                    if !subtitle.isEmpty {
                        Text(verbatim: subtitle).font(.footnote).foregroundStyle(Color.mute).lineLimit(lines)
                    }
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(verbatim: QueueCopy.rowBPM(track)).foregroundStyle(Color.mute)
                    if let length = QueueCopy.rowLength(track) { Text(verbatim: length).foregroundStyle(Color.faint) }
                }
                .font(.readout())
            }
            .padding(.vertical, 6)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: QueueCopy.cardLabel(track) + (later ? ", Later" : "")))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Plays this track")
    }

    private var cover: some View {
        ZStack {
            Color.boothRaised
            if let art {
                Image(uiImage: art).resizable().scaledToFill()
            } else {
                Image(systemName: "music.note").font(.footnote).foregroundStyle(Color.faint)
            }
        }
        .frame(width: 44, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    private var laterMark: some View {
        Text("Later")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Color.mute)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .overlay(Capsule().stroke(Color.boothLine, lineWidth: 1))
    }
}

/// Keep and Not for me as two 44 pt round buttons on frosted glass, stacked on the right (owner, 8 Dec). They fade
/// while the page scrolls. Swiping the pair right tucks them off the edge, leaving a thin tab; a tap on the tab, or
/// a swipe left on it, brings them back. The card keeps Keep and Not for me as VoiceOver actions either way.
struct QueueDecisionRail: View {
    @Binding var tucked: Bool
    let faded: Bool
    let onDecide: (String) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if tucked { tab } else { buttons }
        }
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 1), value: tucked)
    }

    private var buttons: some View {
        VStack(spacing: 12) {
            round("checkmark", label: "Keep", tint: Color.cueLimeText) { onDecide("kept") }
                .accessibilityHint("Keeps this track and shows the next one")
            round("xmark", label: "Not for me", tint: Color.bone) { onDecide("passed") }
                .accessibilityHint("Removes this track from the Queue")
        }
        .opacity(faded ? 0.35 : 1)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: faded)
        .transition(reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
    }

    /// One gesture per button, so a swipe that starts on it only tucks and never Keeps or passes:
    /// a touch that barely moves is a tap, a swipe right tucks, anything else does nothing.
    private func round(_ symbol: String, label: String, tint: Color, action: @escaping () -> Void) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 18, weight: .bold))
            .foregroundStyle(tint)
            .frame(width: 44, height: 44)
            .background(.ultraThinMaterial, in: Circle())
            .overlay(Circle().stroke(Color.boothLine, lineWidth: 1))
            .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
            .contentShape(Circle())
            .gesture(
                DragGesture(minimumDistance: 0).onEnded { value in
                    switch QueueRailGesture.outcome(dx: value.translation.width, dy: value.translation.height) {
                    case .tap: action()
                    case .tuck: tucked = true
                    case .bringBack, .none: break
                    }
                }
            )
            .accessibilityElement()
            .accessibilityLabel(label)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, action)
            .accessibilityAction(named: "Tuck the buttons away") { tucked = true }
    }

    private var tab: some View {
        Capsule()
            .fill(Color.mute)
            .frame(width: 5, height: 48)
            .frame(width: 44, height: 72, alignment: .trailing)
            .padding(.trailing, 3)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0).onEnded { value in
                    switch QueueRailGesture.outcome(dx: value.translation.width, dy: value.translation.height) {
                    case .tap, .bringBack: tucked = false
                    case .tuck, .none: break
                    }
                }
            )
            .accessibilityElement()
            .accessibilityLabel("Show Keep and Not for me buttons")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default) { tucked = false }
            .transition(.opacity)
    }
}

/// The note after Keep, Not for me or Later, with Undo, to the left of the buttons.
struct QueueUndoToast: View {
    let text: String
    let undoHint: String
    let onUndo: () -> Void

    var body: some View {
        HStack(spacing: 4) {
            Text(verbatim: text)
                .font(.footnote)
                .foregroundStyle(Color.bone)
                .lineLimit(2)
                .accessibilityHidden(true) // VoiceOver hears the same words as an announcement.
            Button(action: onUndo) {
                Text("Undo")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.cueLimeText)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(Text(verbatim: undoHint))
        }
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: Radius.panel, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.panel, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
        .transition(.opacity)
    }
}

/// A title on one line that never makes the card taller (owner, 8 Dec): when it doesn't fit, it waits, then slides
/// left at a steady pace and comes round again, with soft edges. With Reduce Motion it stays still and ends in "…".
/// The card speaks the whole title, so this is hidden from VoiceOver.
struct MarqueeText: View {
    let text: String
    let font: Font
    var color: Color = .bone
    /// Points per second while sliding.
    var speed: Double = 32
    /// Seconds it rests at the start of each pass.
    var pause: Double = 2
    var gap: CGFloat = 48
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var textWidth: CGFloat = 0
    @State private var start = Date()

    private var label: some View { Text(verbatim: text).font(font).foregroundStyle(color).lineLimit(1) }

    var body: some View {
        // The hidden line sets the height; the visible one sits over it.
        label.hidden()
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .leading) {
                GeometryReader { geo in
                    if textWidth > geo.size.width, !reduceMotion {
                        TimelineView(.animation) { context in
                            let x = MarqueeMotion.offset(
                                elapsed: context.date.timeIntervalSince(start),
                                width: Double(textWidth + gap), speed: speed, pause: pause
                            )
                            HStack(spacing: gap) { label.fixedSize(); label.fixedSize() }
                                .offset(x: -CGFloat(x))
                                .frame(width: geo.size.width, alignment: .leading)
                                .clipped()
                                .mask(edges(leading: min(CGFloat(x), 12)))
                        }
                    } else {
                        label.truncationMode(.tail).frame(width: geo.size.width, alignment: .leading)
                    }
                }
            }
            .background(
                Text(verbatim: text).font(font).fixedSize().hidden()
                    .background(GeometryReader { Color.clear.preference(key: MarqueeWidth.self, value: $0.size.width) })
            )
            .onPreferenceChange(MarqueeWidth.self) { textWidth = $0 }
            .onChange(of: text) { _ in start = Date() }
            .accessibilityHidden(true)
    }

    private func edges(leading: CGFloat) -> some View {
        HStack(spacing: 0) {
            LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: .trailing).frame(width: leading)
            Color.black
            LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 20)
        }
    }
}

private struct MarqueeWidth: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
