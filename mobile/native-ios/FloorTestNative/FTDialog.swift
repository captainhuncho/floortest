import SwiftUI
import UIKit

/// A centred pop-up for short asks (owner, 7 Dec: folder flows follow the [untitled] pattern): bold title, one grey
/// line, an optional field, then full-width buttons stacked with the main one on top and Cancel under it. A
/// destructive main button is red text on a pale red pill.
struct FTDialogCard<Field: View>: View {
    let title: String
    var message: String?
    let primaryTitle: String
    var destructive = false
    var primaryEnabled = true
    var busy = false
    var problem: String?
    /// An optional second choice under the main one, shown as a destructive pill (e.g. Remove cover).
    var secondaryTitle: String?
    var onSecondary: (() -> Void)?
    let onPrimary: () -> Void
    let onCancel: () -> Void
    @ViewBuilder var field: () -> Field

    var body: some View {
        VStack(spacing: 16) {
            VStack(spacing: 6) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                if let message {
                    Text(message).font(.subheadline).foregroundStyle(Color.mute)
                }
            }
            .multilineTextAlignment(.center)
            field()
            if let problem {
                Text(problem).font(.footnote).foregroundStyle(Color.danger).multilineTextAlignment(.center)
            }
            VStack(spacing: 8) {
                Button(action: onPrimary) {
                    ZStack {
                        Text(primaryTitle).opacity(busy ? 0 : 1)
                        if busy { ProgressView().tint(destructive ? Color.danger : Color.onPrimary) }
                    }
                    .dialogPill(fill: destructive ? Color.danger.opacity(0.14) : Color.primary,
                                text: destructive ? Color.danger : Color.onPrimary)
                }
                .disabled(!primaryEnabled || busy)
                .opacity(primaryEnabled ? 1 : 0.45)
                if let secondaryTitle, let onSecondary {
                    Button(secondaryTitle, action: onSecondary)
                        .dialogPill(fill: Color.danger.opacity(0.14), text: Color.danger)
                        .disabled(busy)
                }
                Button("Cancel", action: onCancel)
                    .dialogPill(fill: Color.boothRaised, text: Color.bone)
                    .disabled(busy)
            }
        }
        .padding(20)
        .frame(maxWidth: 340)
        .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.sheet, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: Radius.sheet, style: .continuous).strokeBorder(Color.boothLine) }
        .padding(.horizontal, 24)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, onCancel)
    }
}

/// The text field used inside a dialog: 16 pt or larger so iOS doesn't zoom, full width, soft fill.
struct FTDialogField: View {
    let placeholder: String
    @Binding var text: String
    var maxLength: Int
    var onSubmit: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        TextField(placeholder, text: $text)
            .font(.body)
            .submitLabel(.done)
            .focused($focused)
            .onSubmit(onSubmit)
            .onChange(of: text) { new in if new.count > maxLength { text = String(new.prefix(maxLength)) } }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(Color.boothPanel, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: Radius.control, style: .continuous).strokeBorder(Color.boothLine) }
            .onAppear { focused = true }
    }
}

private extension View {
    func dialogPill(fill: Color, text: Color) -> some View {
        font(.body.weight(.semibold))
            .foregroundStyle(text)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(fill, in: Capsule())
            .contentShape(Capsule())
    }
}

extension View {
    /// Shows `card` centred over a dimmed screen, above the navigation and tab bars.
    /// `onDismiss` runs once the dialog has gone, e.g. to open the photo picker it asked for.
    func ftDialog<Card: View>(isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil,
                              @ViewBuilder card: @escaping () -> Card) -> some View {
        modifier(FTDialogPresenter(isPresented: isPresented, onDismiss: onDismiss, card: card))
    }
}

/// Open or close a dialog with no slide: the dialog fades in by itself (fullScreenCover would slide up from below).
func withoutSlide(_ change: () -> Void) {
    var transaction = Transaction()
    transaction.disablesAnimations = true
    withTransaction(transaction, change)
}

private struct FTDialogPresenter<Card: View>: ViewModifier {
    @Binding var isPresented: Bool
    let onDismiss: (() -> Void)?
    let card: () -> Card

    func body(content: Content) -> some View {
        content.fullScreenCover(isPresented: $isPresented, onDismiss: onDismiss) {
            FTDialogBackdrop(card: card)
        }
    }
}

private struct FTDialogBackdrop<Card: View>: View {
    let card: () -> Card
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    var body: some View {
        ZStack {
            Color.black.opacity(shown ? 0.45 : 0).ignoresSafeArea()
                .accessibilityHidden(true)
            card()
                .opacity(shown ? 1 : 0)
                .scaleEffect(shown || reduceMotion ? 1 : 0.96)
        }
        .background(ClearCoverBackground())
        .onAppear { withAnimation(.easeOut(duration: 0.18)) { shown = true } }
    }
}

/// fullScreenCover paints an opaque backdrop; clear it so the screen shows through the dim (iOS 16.0 has no
/// presentationBackground).
private struct ClearCoverBackground: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        DispatchQueue.main.async { view.superview?.superview?.backgroundColor = .clear }
        return view
    }
    func updateUIView(_ uiView: UIView, context: Context) {}
}

/// The "…" button for an options menu ([untitled] pattern): a plain ellipsis on a small soft square, 44 pt to tap.
/// On iOS 26 the toolbar already gives it a glass circle, so it draws no square of its own there.
struct MoreButtonLabel: View {
    var body: some View {
        if #available(iOS 26, *) {
            glyph.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        } else {
            glyph
                .frame(width: 34, height: 34)
                .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
    }

    private var glyph: some View {
        Image(systemName: "ellipsis").font(.body.weight(.semibold)).foregroundStyle(Color.bone)
    }
}
