import SwiftUI
import UIKit

/// The share card preview (owner, 6 Dec; board #347; Jessy's spec #345). Every Share button in the app opens this first:
/// pick a callout or your link, Story or Square, see the card the server draws, then Share, Save image or Copy link.
/// The plain link works whatever happens to the card.
struct ShareCardSheet: View {
    let link: URL
    let collections: [CollectionSummary]?
    let onShared: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("shareCardFormat") private var formatRaw = CardFormat.story.rawValue
    @State private var targets: [ShareTarget] = []
    @State private var selected: ShareTarget = .link
    @State private var cards: [Key: UIImage] = [:]
    @State private var failure: ShareCardFailure?
    @State private var status: String?
    @State private var copied = false

    private struct Key: Hashable { let target: ShareTarget; let format: CardFormat }

    private var format: CardFormat { CardFormat(rawValue: formatRaw) ?? .story }
    private var key: Key { Key(target: selected, format: format) }
    private var card: UIImage? { cards[key] }
    private var caption: String { ShareCardRequest.caption(selected, link: link.absoluteString) }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                topBar
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        if targets.count > 1 { chips }
                        Picker("Card shape", selection: $formatRaw) {
                            Text("Story").tag(CardFormat.story.rawValue)
                            Text("Square").tag(CardFormat.square.rawValue)
                        }
                        .pickerStyle(.segmented)
                        .frame(minHeight: 44)
                        preview(maxHeight: geo.size.height * 0.5)
                        Text(verbatim: status ?? " ")
                            .font(.subheadline)
                            .foregroundStyle(failure == nil ? Color.mute : Color.warn)
                            .frame(minHeight: 20, alignment: .topLeading)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityHidden(status == nil)
                    }
                    .padding(16)
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                }
                actions
            }
        }
        .background(Color.boothBlack)
        .presentationDetents([.large])
        .modifier(SheetCorners())
        .onAppear {
            guard targets.isEmpty else { return }
            targets = ShareCard.targets(collections, now: Date.now.timeIntervalSince1970 * 1000)
            selected = ShareCard.start(targets)
        }
        .task(id: key) { await fetch(key) }
    }

    private var topBar: some View {
        ZStack {
            Text("Share").font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
            HStack {
                Button("Cancel") { dismiss() }.frame(minWidth: 44, minHeight: 44).foregroundStyle(Color.bone)
                Spacer()
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 44)
        .padding(.top, 8)
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(targets, id: \.self) { target in
                    let on = target == selected
                    Button { selected = target } label: {
                        Text(verbatim: Self.name(target))
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .foregroundStyle(on ? Color.onPrimary : Color.bone)
                            .background(on ? Color.primary : Color.boothCard)
                            .overlay(Capsule().stroke(on ? Color.clear : Color.boothLine, lineWidth: 1))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Self.chipLabel(target))
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }

    @ViewBuilder private func preview(maxHeight: CGFloat) -> some View {
        let ratio: CGFloat = format == .story ? 9.0 / 16.0 : 1
        let shape = RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
        Group {
            if let card {
                Image(uiImage: card).resizable().scaledToFit()
                    .accessibilityLabel(Self.cardLabel(selected, format: format))
            } else if failure != nil, case .retry = failure {
                VStack(spacing: 12) {
                    Button("Try again") { Task { await fetch(key) } }
                        .buttonStyle(FloorButtonStyle(prominent: false, onCard: true))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.boothCard)
            } else {
                shape.fill(Color.boothRaised)
                    .modifier(Shimmer(still: reduceMotion))
                    .accessibilityLabel("Making the card")
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .frame(maxWidth: .infinity, maxHeight: maxHeight)
        .clipShape(shape)
        .overlay(shape.stroke(Color.boothLine, lineWidth: 1))
    }

    private var actions: some View {
        VStack(spacing: 12) {
            shareButton
            HStack(spacing: 12) {
                Button { save() } label: { Label("Save image", systemImage: "square.and.arrow.down") }
                    .buttonStyle(FloorButtonStyle(prominent: false, onCard: true))
                    .disabled(card == nil)
                Button { copy() } label: {
                    Label(copied ? "Copied" : "Copy link", systemImage: copied ? "checkmark" : "doc.on.doc")
                }
                .buttonStyle(FloorButtonStyle(prominent: false, onCard: true))
            }
        }
        .padding(16)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
        .background(Color.boothBlack)
        .overlay(alignment: .top) { Color.boothLine.frame(height: 1) }
    }

    /// The card with its words when there is one; the plain link with the same words when there isn't.
    @ViewBuilder private var shareButton: some View {
        Group {
            if let card {
                let image = Image(uiImage: card)
                ShareLink(item: image, message: Text(verbatim: caption),
                          preview: SharePreview(Self.name(selected), image: image)) {
                    Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 48)
                }
            } else {
                ShareLink(item: link, message: Text(verbatim: caption)) {
                    Label("Share link", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 48)
                }
            }
        }
        .buttonStyle(FloorButtonStyle(prominent: true))
        .simultaneousGesture(TapGesture().onEnded { onShared() })
    }

    // MARK: Doing

    private func fetch(_ key: Key) async {
        guard cards[key] == nil else { failure = nil; status = nil; return }
        failure = nil
        status = nil
        do {
            let data = try await session.access {
                try await APIClient.shared.shareCard(key.target, format: key.format, token: $0)
            }
            guard !Task.isCancelled, let image = UIImage(data: data) else { return }
            cards[key] = image
        } catch is CancellationError {
            return
        } catch let refused as ShareCardFailure {
            guard !Task.isCancelled, key == self.key else { return }
            status = refused.words
            UIAccessibility.post(notification: .announcement, argument: refused.words)
            if case .dropped = refused, key.target != .link {
                let after = ShareCard.drop(key.target, from: targets)
                targets = after.targets
                selected = after.next
            } else {
                failure = refused
            }
        } catch {
            guard !Task.isCancelled else { return }
            let words = ShareCardFailure.retry("Couldn't make the card. Check your connection and try again.")
            failure = words
            status = words.words
        }
    }

    private func save() {
        guard let card else { return }
        UIImageWriteToSavedPhotosAlbum(card, nil, nil, nil)
        status = "Saved to Photos."
        UIAccessibility.post(notification: .announcement, argument: "Saved to Photos")
        onShared()
    }

    private func copy() {
        UIPasteboard.general.url = link
        copied = true
        UIAccessibility.post(notification: .announcement, argument: "Link copied")
        onShared()
        Task {
            try? await Task.sleep(for: .seconds(2))
            copied = false
        }
    }

    // MARK: Words

    static func name(_ target: ShareTarget) -> String {
        switch target {
        case .link: "Your link"
        case .callout(_, let name): name
        }
    }

    static func chipLabel(_ target: ShareTarget) -> String {
        switch target {
        case .link: "Your link"
        case .callout(_, let name): "Callout: \(name)"
        }
    }

    static func cardLabel(_ target: ShareTarget, format: CardFormat) -> String {
        let shape = format == .story ? "Story card" : "Square card"
        switch target {
        case .link: return "\(shape) for your link"
        case .callout(_, let name): return "\(shape) for \(name)"
        }
    }
}

/// The sheet's 22 pt corners (Radius.sheet) where iOS can set them.
private struct SheetCorners: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) { content.presentationCornerRadius(Radius.sheet) } else { content }
    }
}

/// The waiting card's slow shimmer; held still with Reduce Motion.
private struct Shimmer: ViewModifier {
    let still: Bool
    @State private var dim = false
    func body(content: Content) -> some View {
        content
            .opacity(dim ? 0.55 : 1)
            .onAppear {
                guard !still else { return }
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { dim = true }
            }
    }
}
