import MessageUI
import Photos
import SwiftUI
import UIKit

/// The share card preview (owner, 6 Dec; board #347; direction A). Every Share button in the app opens this first.
/// Spotify-style: the card big at the top, swipe between Story and Square, Night/Day dots under it, then one row of round
/// buttons: Copy link, Messages, WhatsApp, Save, More. The plain link works whatever happens to the card.
struct ShareCardSheet: View {
    let link: URL
    let collections: [CollectionSummary]?
    let onShared: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("shareCardFormat") private var formatRaw = CardFormat.story.rawValue
    @AppStorage("shareCardTheme") private var themeRaw = CardTheme.night.rawValue
    @State private var targets: [ShareTarget] = []
    @State private var selected: ShareTarget = .link
    @State private var cards: [Key: Card] = [:]
    @State private var failure: ShareCardFailure?
    @State private var status: String?
    @State private var pill: Pill?
    @State private var composing = false
    /// What More hands to the system share sheet: the card's PNG file, or the plain link.
    @State private var sharing: SharedItem?

    private struct Key: Hashable { let target: ShareTarget; let format: CardFormat; let theme: CardTheme }
    private struct Card { let image: UIImage; let data: Data }
    private struct Pill: Equatable { var id = UUID(); let words: String }
    private struct SharedItem: Identifiable { let id = UUID(); let item: Any; let copiedCaption: Bool }

    private var format: CardFormat { CardFormat(rawValue: formatRaw) ?? .story }
    private var theme: CardTheme { CardTheme(rawValue: themeRaw) ?? .night }
    private var key: Key { Key(target: selected, format: format, theme: theme) }
    private var card: Card? { cards[key] }
    private var caption: String { ShareCardRequest.caption(selected, link: link.absoluteString) }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 0) {
                topBar
                ScrollView {
                    VStack(spacing: 16) {
                        if targets.count > 1 { chips }
                        pages(height: max(240, geo.size.height * 0.5))
                        pager
                        themeDots
                        Text(verbatim: status ?? " ")
                            .font(.subheadline)
                            .foregroundStyle(failure == nil ? Color.mute : Color.warn)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity, minHeight: 20)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityHidden(status == nil)
                        actions
                            // The pill sits just above the buttons, never on them.
                            .overlay(alignment: .top) { pillView.alignmentGuide(.top) { $0[.bottom] + 8 } }
                    }
                    .padding(16)
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .background(Color(uiColor: .secondarySystemBackground))
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .modifier(SheetCorners())
        .sheet(isPresented: $composing) {
            MessageComposer(body: caption, png: card?.data) { composing = false }.ignoresSafeArea()
        }
        .sheet(item: $sharing) { shared in
            ActivitySheet(items: [shared.item]) { completed in
                sharing = nil
                if completed { onShared() }
                // Said again once the sheet is gone, so it's seen even if the share sheet covered it.
                if shared.copiedCaption { show(ShareCardRequest.captionCopied) }
            }
            .presentationDetents([.medium, .large])
            .ignoresSafeArea()
        }
        .onAppear {
            guard targets.isEmpty else { return }
            targets = ShareCard.targets(collections, now: Date.now.timeIntervalSince1970 * 1000)
            selected = ShareCard.start(targets)
        }
        .task(id: key) { await fetch(key) }
    }

    // MARK: Parts

    /// "Share" centred, a round close button on the right (owner's mockup, 6 Dec).
    private var topBar: some View {
        ZStack {
            Text("Share").font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
            HStack {
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(Color.bone)
                        .frame(width: 30, height: 30)
                        .background(Circle().fill(Color.boothRaised))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .padding(.top, 12)
    }

    private var chips: some View {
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
        .frame(maxWidth: .infinity, alignment: .center)
    }

    /// Story and Square side by side; a sideways swipe moves between them.
    private func pages(height: CGFloat) -> some View {
        TabView(selection: $formatRaw) {
            ForEach(CardFormat.allCases, id: \.self) { shape in
                preview(Key(target: selected, format: shape, theme: theme))
                    .padding(.horizontal, 8)
                    .tag(shape.rawValue)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .frame(height: height)
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func preview(_ key: Key) -> some View {
        let ratio: CGFloat = key.format == .story ? 9.0 / 16.0 : 1
        let shape = RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
        Group {
            if let card = cards[key] {
                Image(uiImage: card.image).resizable().scaledToFit()
                    .accessibilityLabel(Self.cardLabel(key.target, format: key.format, theme: key.theme))
            } else if key == self.key, case .retry = failure {
                Button("Try again") { Task { await fetch(key) } }
                    .buttonStyle(FloorButtonStyle(prominent: false, onCard: true))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.boothCard)
            } else {
                shape.fill(Color.boothRaised)
                    .modifier(Shimmer(still: reduceMotion))
                    .accessibilityLabel("Making the card")
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .clipShape(shape)
        .overlay(shape.stroke(Color.boothLine, lineWidth: 1))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// Two small page dots under the card: which shape is up. Each is a 44 pt tap that moves there without swiping,
    /// and VoiceOver reads them as Story card and Square card.
    private var pager: some View {
        HStack(spacing: 0) {
            ForEach(CardFormat.allCases, id: \.self) { shape in
                let on = shape == format
                Button {
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { formatRaw = shape.rawValue }
                } label: {
                    Circle().fill(on ? Color.bone : Color.faint).frame(width: 7, height: 7).frame(width: 28, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(shape == .story ? "Story card" : "Square card")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    /// Night / Day: two dots, Night first and the default.
    private var themeDots: some View {
        HStack(spacing: 16) {
            ForEach(CardTheme.allCases, id: \.self) { colour in
                let on = colour == theme
                Button { themeRaw = colour.rawValue } label: {
                    Circle()
                        .fill(colour == .night ? Color(white: 0.07) : Color(white: 0.97))
                        .overlay(Circle().stroke(Color.boothField, lineWidth: 1))
                        .frame(width: 22, height: 22)
                        .padding(4)
                        .overlay(Circle().stroke(on ? Color.bone : Color.clear, lineWidth: 2))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(colour == .night ? "Night card" : "Day card")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    /// One row of round buttons; at the largest text sizes it wraps to rows of three.
    private var actions: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 12) { actionButtons }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .top), count: 3), spacing: 16) { actionButtons }
        }
    }

    @ViewBuilder private var actionButtons: some View {
        RoundAction(symbol: "link", title: "Copy link") { copy() }
        RoundAction(symbol: "message.fill", title: "Messages", fill: Self.messagesGreen) { message() }
        RoundAction(symbol: "phone.fill", title: "WhatsApp", fill: Self.whatsAppGreen) { whatsApp() }
        RoundAction(symbol: "arrow.down.to.line", title: "Save", enabled: card != nil) { save() }
        more
    }

    /// The system share sheet with the card alone, as a PNG file, so every app that takes a picture lists itself
    /// (Instagram, TikTok, X, Snapchat and the rest drop out when text rides along). The caption goes to the
    /// clipboard, and the pill says so. With no card it shares the plain link.
    private var more: some View {
        RoundAction(symbol: "ellipsis", title: "More") { shareMore() }
            .accessibilityHint(card == nil ? "Shares your link" : "Shares the card. The caption is copied to paste with it.")
    }

    @ViewBuilder private var pillView: some View {
        if let pill {
            Text(verbatim: pill.words)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.onPrimary)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Capsule().fill(Color.primary))
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .id(pill.id)
                .accessibilityHidden(true)
        }
    }

    // MARK: Doing

    private func fetch(_ key: Key) async {
        guard cards[key] == nil else { failure = nil; status = nil; return }
        failure = nil
        status = nil
        do {
            let data = try await session.access {
                try await APIClient.shared.shareCard(key.target, format: key.format, theme: key.theme, token: $0)
            }
            guard !Task.isCancelled, let image = UIImage(data: data) else { return }
            cards[key] = Card(image: image, data: data)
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

    private func show(_ words: String) {
        let next = Pill(words: words)
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { pill = next }
        UIAccessibility.post(notification: .announcement, argument: words)
        Task {
            try? await Task.sleep(for: .seconds(2))
            if pill?.id == next.id { withAnimation(reduceMotion ? nil : .easeIn(duration: 0.2)) { pill = nil } }
        }
    }

    private func copy() {
        UIPasteboard.general.url = link
        show("Copied")
        onShared()
    }

    /// The card goes out as a file named for the callout; if it can't be written, the plain link goes instead.
    private func shareMore() {
        guard let card else {
            sharing = SharedItem(item: link, copiedCaption: false)
            return
        }
        UIPasteboard.general.string = caption
        show(ShareCardRequest.captionCopied)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(ShareCardRequest.fileName(selected, format: format))
        do {
            try card.data.write(to: file, options: .atomic)
            sharing = SharedItem(item: file, copiedCaption: true)
        } catch {
            sharing = SharedItem(item: link, copiedCaption: true)
        }
    }

    private func message() {
        guard MFMessageComposeViewController.canSendText() else { show("Messages isn't set up on this phone."); return }
        composing = true
        onShared()
    }

    /// WhatsApp takes the words and the link; the card itself goes through More.
    private func whatsApp() {
        guard let url = ShareCardRequest.whatsAppURL(caption) else { return }
        UIApplication.shared.open(url) { opened in
            if opened { onShared() } else { show("WhatsApp isn't on this phone.") }
        }
    }

    /// Add-only Photos access; the message waits for Photos' answer, so a refusal or failure never says "Saved".
    private func save() {
        guard let card else { return }
        let image = card.image
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { access in
            guard access == .authorized || access == .limited else {
                Task { @MainActor in show(ShareCardRequest.saveWords(allowed: false, saved: false)) }
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }) { saved, _ in
                Task { @MainActor in
                    show(ShareCardRequest.saveWords(allowed: true, saved: saved))
                    if saved { onShared() }
                }
            }
        }
    }

    /// The two app colours on the round buttons (owner's mockup): Messages and WhatsApp green, white glyphs.
    static let messagesGreen = Color(red: 0x34 / 255, green: 0xC7 / 255, blue: 0x59 / 255)
    static let whatsAppGreen = Color(red: 0x25 / 255, green: 0xD3 / 255, blue: 0x66 / 255)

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

    static func cardLabel(_ target: ShareTarget, format: CardFormat, theme: CardTheme) -> String {
        let shape = format == .story ? "Story" : "Square"
        let colour = theme == .night ? "night" : "day"
        switch target {
        case .link: return "\(shape) card for your link, \(colour)"
        case .callout(_, let name): return "\(shape) card for \(name), \(colour)"
        }
    }
}

/// A round share button with its name under it; 56 pt circle, so the tap target is well over 44 pt.
private struct RoundAction: View {
    let symbol: String
    let title: String
    var fill: Color? = nil
    var enabled = true
    let action: () -> Void
    var body: some View {
        Button(action: action) { RoundLabel(symbol: symbol, title: title, fill: fill) }
            .buttonStyle(.plain)
            .disabled(!enabled)
            .opacity(enabled ? 1 : 0.4)
    }
}

private struct RoundLabel: View {
    let symbol: String
    let title: String
    var fill: Color? = nil
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 56
    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.title3.weight(.semibold))
                .foregroundStyle(fill == nil ? Color.bone : Color.white)
                .frame(width: side, height: side)
                .background(Circle().fill(fill ?? Color.boothRaised))
                .accessibilityHidden(true)
            Text(title)
                .font(.caption)
                .foregroundStyle(Color.bone)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(minWidth: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// Messages with the card attached and the words in the body.
private struct MessageComposer: UIViewControllerRepresentable {
    let body: String
    let png: Data?
    let done: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let controller = MFMessageComposeViewController()
        controller.messageComposeDelegate = context.coordinator
        controller.body = body
        if let png { controller.addAttachmentData(png, typeIdentifier: "public.png", filename: "floortest-card.png") }
        return controller
    }

    func updateUIViewController(_ controller: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let done: () -> Void
        init(done: @escaping () -> Void) { self.done = done }
        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            done()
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

/// UIKit's share sheet, for sharing a file on its own (SwiftUI's ShareLink always offers its text too).
private struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    let done: (Bool) -> Void

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, _ in done(completed) }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
