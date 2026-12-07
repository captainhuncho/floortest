import AVKit
import SwiftUI

/// The full player (spec 6): a full-screen layer over the whole menu, tab bar included (decision 1A). Big art, title
/// and artist, a draggable scrubber, transport, and for Queue tracks only Keep and Not for me. Drag the top half down,
/// tap the chevron, or use VoiceOver's escape to close.
struct ExpandedPlayerView: View {
    @EnvironmentObject var player: PlayerStore
    let close: () -> Void
    private static let headerHeight: CGFloat = 56
    /// Keep ("kept") or Not for me ("passed"), handed to the Queue's own decision handler (decision 3A).
    let decide: (String) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var dragY: CGFloat = 0
    @State private var scrubbing = false
    @State private var stillLoading = false
    @AccessibilityFocusState private var closeFocused: Bool

    private var bigType: Bool { typeSize >= .accessibility1 }
    private var showsDecisions: Bool { ExpandedPlayerRules.showsDecisions(player.source?.origin) }

    var body: some View {
        GeometryReader { geo in
            let column = min(geo.size.width, ExpandedPlayerRules.maxColumn)
            let side = ExpandedPlayerRules.artSide(width: geo.size.width, height: geo.size.height,
                                                    decisions: showsDecisions, accessibilityType: bigType)
            VStack(spacing: 0) {
                header
                    .contentShape(Rectangle())
                    .gesture(dismissDrag)
                ScrollView(.vertical, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 0) {
                        VStack(alignment: .leading, spacing: 0) {
                            art(side: side)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 16)
                            titleBlock.padding(.top, 24)
                        }
                        .contentShape(Rectangle())
                        .gesture(dismissDrag)
                        // On tall screens (Pro Max) the art is capped by the width, so the spare height is shared
                        // between these gaps instead of sitting empty under the controls.
                        Spacer(minLength: 16)
                        PlayerScrubber(elapsed: player.elapsed, duration: player.duration,
                                       ended: player.status == .ended,
                                       onSeek: canSeek ? { player.seek(to: $0) } : nil,
                                       scrubbing: $scrubbing)
                        if stillLoading {
                            Text(verbatim: "Still loading. Check your connection.")
                                .font(.footnote).foregroundStyle(Color.mute).padding(.top, 4)
                        }
                        failure.padding(.top, 8)
                        Spacer(minLength: 16)
                        transport
                        if showsDecisions {
                            Spacer(minLength: 24)
                            decisions
                        }
                    }
                    .frame(minHeight: max(geo.size.height - Self.headerHeight - 16, 0), alignment: .top)
                    .padding(.horizontal, ExpandedPlayerRules.sideMargin)
                    .padding(.bottom, 16)
                }
                .scrollDisabled(!needsScroll(height: geo.size.height, side: side))
            }
            .frame(width: column)
            .frame(maxWidth: .infinity)
        }
        // The fill reaches under the home bar and status bar; top corners round only while dragging.
        .background {
            // RoundedRectangle, not UnevenRoundedRectangle (iOS 16.4+): the bottom corners sit off screen anyway.
            RoundedRectangle(cornerRadius: dragY > 0 && !reduceMotion ? 22 : 0, style: .continuous)
                .fill(Color.boothBlack)
                .ignoresSafeArea()
        }
        .offset(y: reduceMotion ? 0 : dragY)
        .opacity(reduceMotion ? 1 - min(dragY / 400, 0.6) : 1)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, close)
        .onAppear { closeFocused = true }
        .onChange(of: player.current?.id) { if $0 == nil { close() } }
        .task(id: player.status) { await watchLoading() }
    }

    private func needsScroll(height: CGFloat, side: CGFloat) -> Bool {
        bigType || side <= ExpandedPlayerRules.minArt
            || height - side < ExpandedPlayerRules.fixedStack(decisions: showsDecisions)
    }

    // MARK: Header

    private var header: some View {
        ZStack {
            Capsule().fill(Color.boothField).frame(width: 36, height: 5)
                .frame(maxHeight: .infinity, alignment: .top).padding(.top, 6)
                .accessibilityHidden(true)
            Text(verbatim: "NOW PLAYING")
                .font(.system(size: 11, weight: .bold)).tracking(1.2)
                .foregroundStyle(Color.mute)
                .accessibilityHidden(true)
            HStack {
                Button(action: close) {
                    Image(systemName: "chevron.down").font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(Color.bone)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: "Close player"))
                .accessibilityFocused($closeFocused)
                Spacer()
                AirPlayButton()
                    .frame(width: 44, height: 44)
                    .accessibilityLabel(Text(verbatim: "Play on another device"))
            }
            .padding(.horizontal, 12)
        }
        .frame(height: Self.headerHeight)
    }

    // MARK: Art and title

    private func art(side: CGFloat) -> some View {
        ZStack {
            if let image = player.artImage {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Color.boothRaised
                Image(systemName: "music.note").font(.system(size: 46)).foregroundStyle(Color.faint)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
        .scaleEffect(reduceMotion || player.status != .paused ? 1 : 0.92)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: player.status)
        .accessibilityHidden(true)
    }

    @ViewBuilder private var titleBlock: some View {
        if let track = player.current {
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: track.title)
                    .font(.title2.bold()).foregroundStyle(Color.bone)
                    .lineLimit(bigType ? 3 : 2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(verbatim: track.artist)
                    .font(.body).foregroundStyle(Color.mute)
                    .lineLimit(bigType ? 2 : 1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(track.title), \(track.artist)"))
            .accessibilityAddTraits(.isHeader)
        }
    }

    // MARK: Failure

    @ViewBuilder private var failure: some View {
        switch player.status {
        case .failed(.network):
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: "Couldn't play this track.").font(.system(size: 17)).foregroundStyle(Color.danger)
                Text(verbatim: "Check your connection and try again.").font(.footnote).foregroundStyle(Color.mute)
            }
            .accessibilityElement(children: .combine)
        case .failed(.unavailable):
            VStack(alignment: .leading, spacing: 12) {
                Text(verbatim: "This track isn't available any more.").font(.system(size: 17)).foregroundStyle(Color.danger)
                Button(action: close) { Text(verbatim: "Close").frame(maxWidth: .infinity) }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        default:
            EmptyView()
        }
    }

    // MARK: Transport

    private var canSeek: Bool { PlayerRules.commands(source: player.source, status: player.status).seek }
    private var unavailable: Bool { player.status == .failed(.unavailable) }

    private var transport: some View {
        HStack(spacing: 16) {
            if player.controls == .previousNext {
                sideButton("backward.fill", label: "Previous", enabled: !unavailable,
                           hint: player.hasPrevious ? nil : "No earlier track") { Task { await player.previous() } }
                mainButton
                sideButton("forward.fill", label: "Next", enabled: player.hasNext && !unavailable,
                           hint: player.hasNext ? nil : "No later track") { Task { await player.next() } }
            } else {
                sideButton("gobackward.10", label: "Back 10 seconds", enabled: canSeek) { player.skip(by: -10) }
                mainButton
                sideButton("goforward.10", label: "Forward 10 seconds", enabled: canSeek) { player.skip(by: 10) }
            }
        }
        .frame(maxWidth: .infinity)
        .frame(minHeight: 72)
    }

    @ScaledMetric(relativeTo: .title) private var sideSymbol: CGFloat = 28

    private func sideButton(_ symbol: String, label: String, enabled: Bool, hint: String? = nil,
                            action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: min(sideSymbol, 28 * 1.3)))
                .foregroundStyle(Color.bone)
                .frame(width: 56, height: 56).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityHint(Text(verbatim: hint ?? ""))
    }

    private var mainButton: some View {
        let look = MiniPlayerRules.button(for: player.status)
        return Button {
            if player.status == .failed(.network) { Task { await player.retry() } } else { player.toggle() }
        } label: {
            ZStack {
                Circle().fill(Color.primary)
                if player.status == .loading {
                    ProgressView().tint(Color.onPrimary)
                } else if let look {
                    Image(systemName: look.symbol).font(.system(size: 30)).foregroundStyle(Color.onPrimary)
                }
            }
            .frame(width: 72, height: 72)
        }
        .buttonStyle(PressFade())
        .disabled(look == nil || player.status == .loading)
        .opacity(look == nil ? 0.35 : 1)
        .accessibilityLabel(Text(verbatim: look?.label ?? "Play"))
    }

    // MARK: Decisions (Queue tracks only)

    @ViewBuilder private var decisions: some View {
        let enabled = !PlayerRules.isFailed(player.status)
        let layout = bigType ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
        layout {
            if bigType { keepButton(enabled) }
            Button { decide("passed") } label: { Text(verbatim: "Not for me").frame(maxWidth: .infinity) }
                .buttonStyle(FloorButtonStyle(prominent: false))
                .disabled(!enabled)
                .accessibilityHint(Text(verbatim: "Removes this track from the Queue"))
            if !bigType { keepButton(enabled) }
        }
    }

    private func keepButton(_ enabled: Bool) -> some View {
        Button { decide("kept") } label: { Text(verbatim: "Keep").frame(maxWidth: .infinity) }
            .buttonStyle(FloorButtonStyle(prominent: true))
            .disabled(!enabled)
            .accessibilityHint(Text(verbatim: "Keeps this track and returns to the Queue"))
    }

    // MARK: Dismiss drag

    /// Header, art and title only; never while scrubbing (spec 6.7).
    private var dismissDrag: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                guard !scrubbing, value.translation.height > abs(value.translation.width) || dragY > 0 else { return }
                dragY = max(0, value.translation.height)
            }
            .onEnded { value in
                guard !scrubbing else { dragY = 0; return }
                if ExpandedPlayerRules.shouldDismiss(translation: value.translation.height,
                                                     predictedEnd: value.predictedEndTranslation.height) {
                    close()
                } else if reduceMotion {
                    dragY = 0
                } else {
                    withAnimation(.spring(response: 0.38, dampingFraction: 0.9)) { dragY = 0 }
                }
            }
    }

    /// Buffering more than 8 s shows a note under the times, announced once.
    private func watchLoading() async {
        stillLoading = false
        guard player.status == .loading else { return }
        try? await Task.sleep(nanoseconds: 8_000_000_000)
        guard !Task.isCancelled, player.status == .loading else { return }
        stillLoading = true
        UIAccessibility.post(notification: .announcement, argument: "Still loading. Check your connection.")
    }
}

/// The main button dims while pressed.
private struct PressFade: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.75 : 1)
    }
}

/// The system AirPlay picker (the expanded header's trailing button, addendum to spec 6.2).
private struct AirPlayButton: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.tintColor = UIColor(Color.bone)
        view.activeTintColor = UIColor(Color.bone)
        view.prioritizesVideoDevices = false
        return view
    }

    func updateUIView(_ uiView: AVRoutePickerView, context: Context) {}
}
