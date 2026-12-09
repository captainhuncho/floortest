import SwiftUI

/// The mini player (spec 5): art, title and artist, play or pause, and a thin progress line. On iOS 26.1+ it sits in
/// the system's bottom accessory over the tab bar (decision 2A), filled solid so page text never shows through; earlier it draws the
/// same floating capsule itself, just above the tab bar, so it sits where Apple Music's does on every iOS version. Tapping or swiping up on the row opens the full player when there is one (`open`).
struct MiniPlayerView: View {
    @EnvironmentObject var player: PlayerStore
    /// True inside the iOS 26 accessory, which supplies the capsule's edge; otherwise the view draws its own.
    var inAccessory = false
    var open: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let artSide: CGFloat = 40

    var body: some View {
        if let track = player.current {
            ZStack(alignment: .bottom) {
                HStack(spacing: 8) {
                    row(track)
                    playButton
                }
                .padding(.horizontal, 16)
                .frame(minHeight: 56)
                progressLine
            }
            .frame(maxHeight: typeSize >= .accessibility1 ? 72 : nil)
            .background {
                // Solid in the iOS 26 accessory too: the system glass alone lets page text show through the title.
                Capsule(style: .continuous)
                    .fill(Color.boothPanel)
                    .overlay {
                        if !inAccessory {
                            Capsule(style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1)
                        }
                    }
            }
            .padding(.horizontal, inAccessory ? 0 : 12)
            .padding(.bottom, inAccessory ? 0 : 8)
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(Text(verbatim: "Now playing"))
        }
    }

    // MARK: Row

    @ViewBuilder private func row(_ track: FloorTrack) -> some View {
        let content = HStack(spacing: 8) {
            art
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: track.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.bone)
                    .lineLimit(1)
                if typeSize < .accessibility1 || PlayerRules.isFailed(player.status) {
                    Text(verbatim: subtitle(track))
                        .font(.footnote)
                        .foregroundStyle(PlayerRules.isFailed(player.status) ? Color.danger : Color.mute)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
        .contentShape(Rectangle())

        if let open {
            Button(action: open) { content }
                .buttonStyle(.plain)
                .simultaneousGesture(swipeUp(open))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: "\(track.title), \(track.artist)"))
                .accessibilityValue(Text(verbatim: stateWord))
                .accessibilityHint(Text(verbatim: "Opens the player"))
                .accessibilityAction(named: Text(verbatim: "Open player"), open)
        } else {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: "\(track.title), \(track.artist)"))
                .accessibilityValue(Text(verbatim: stateWord))
        }
    }

    private func subtitle(_ track: FloorTrack) -> String {
        switch player.status {
        case .failed(.network): "Couldn't play"
        case .failed(.unavailable): "Not available"
        default: track.artist
        }
    }

    private var stateWord: String {
        switch player.status {
        case .playing: "Playing"
        case .loading: "Loading"
        case .ended: "Ended"
        case .failed(.network): "Couldn't play"
        case .failed(.unavailable): "Not available"
        case .paused, .idle: "Paused"
        }
    }

    /// Up only, vertical dominant, at least 24 pt (spec 5.5). Never on the play button.
    private func swipeUp(_ open: @escaping () -> Void) -> some Gesture {
        DragGesture(minimumDistance: 12).onEnded { value in
            let dy = value.translation.height, dx = value.translation.width
            if dy <= -24, abs(dy) > abs(dx) { open() }
        }
    }

    // MARK: Art

    private var art: some View {
        ZStack {
            if let image = player.artImage {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Color.boothRaised
                Image(systemName: "music.note").font(.system(size: 17)).foregroundStyle(Color.faint)
            }
        }
        .frame(width: Self.artSide, height: Self.artSide)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
        .accessibilityHidden(true)
    }

    // MARK: Play button

    @ViewBuilder private var playButton: some View {
        if let look = MiniPlayerRules.button(for: player.status) {
            Button(action: press) {
                ZStack {
                    if player.status == .loading {
                        ProgressView().tint(Color.bone).frame(width: 20, height: 20)
                    } else {
                        Image(systemName: look.symbol).font(.system(size: 22)).foregroundStyle(Color.bone)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(player.status == .loading)
            .accessibilityLabel(Text(verbatim: look.label))
        }
    }

    private func press() {
        switch player.status {
        case .failed(.network): Task { await player.retry() }
        default: player.toggle()
        }
    }

    // MARK: Progress

    private var fraction: Double {
        if player.status == .ended { return 1 }
        guard let d = player.duration, d > 0 else { return 0 }
        return min(max(player.elapsed / d, 0), 1)
    }

    /// Decorative, never interactive (spec 5.2).
    private var progressLine: some View {
        GeometryReader { geo in
            let width = max(geo.size.width - 40, 0)
            ZStack(alignment: .leading) {
                Capsule().fill(Color.boothLine)
                Capsule().fill(Color.bone).frame(width: width * fraction)
            }
            .frame(width: width, height: 2)
            .frame(maxWidth: .infinity)
        }
        .frame(height: 2)
        .padding(.bottom, 3)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
