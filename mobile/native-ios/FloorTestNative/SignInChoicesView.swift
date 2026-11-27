import SwiftUI

/// Behind "I have an account" (owner, 27 Nov): the app's crest, then one full-width pill per way in, icon on the left
/// and the label centred. Rows that can't be used yet are dimmed, can't be tapped, and carry a "Soon" or "Phase 2"
/// pill. No lime on this screen.
struct SignInChoicesView: View {
    let onBack: () -> Void
    let onPassword: () -> Void
    let onEmailCode: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The icon's slot grows with the text so the symbol is never clipped.
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 24
    /// A pill at normal sizes; at large text the row is tall, so a rounded rectangle instead of a stretched oval.
    private var rowShape: AnyShape { typeSize > .xxLarge ? AnyShape(RoundedRectangle(cornerRadius: 24)) : AnyShape(Capsule()) }

    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                BackHeader(onBack: onBack, showsLogo: false)
                Image("Crest").resizable().frame(width: 64, height: 64).accessibilityHidden(true)
                Text("Back to the desk").font(.headline28).foregroundStyle(Color.bone)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 8)
                VStack(spacing: 12) {
                    ForEach(SignInChoice.allCases) { row($0) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .background(Color.boothBlack.ignoresSafeArea())
    }

    private func row(_ choice: SignInChoice) -> some View {
        Button {
            switch choice {
            case .password: onPassword()
            case .emailCode: onEmailCode()
            case .apple, .passkey: break
            }
        } label: {
            label(choice)
                .foregroundStyle(choice.available ? Color.bone : Color.mute)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(Color.boothCard, in: rowShape)
                .overlay(rowShape.stroke(Color.boothLine, lineWidth: 1))
                .contentShape(rowShape)
        }
        .buttonStyle(.plain)
        .disabled(!choice.available)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(choice.available ? choice.title : "\(choice.title), coming soon")
        .accessibilityAddTraits(.isButton)
    }

    /// Icon left and label centred; at large text the label wraps beside the icon and the pill drops under it.
    @ViewBuilder private func label(_ choice: SignInChoice) -> some View {
        let icon = Image(systemName: choice.icon).font(.body.weight(.semibold)).frame(width: iconWidth)
        if typeSize > .xxLarge {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                icon
                VStack(alignment: .leading, spacing: 6) {
                    Text(choice.title).fixedSize(horizontal: false, vertical: true)
                    if let pill = choice.pill { Pill(text: pill) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            HStack(spacing: 12) {
                icon
                Text(choice.title)
                    .font(.body.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .fixedSize(horizontal: false, vertical: true)
                // The right slot balances the icon so the label stays centred when there is no pill.
                Group {
                    if let pill = choice.pill { Pill(text: pill) } else { Color.clear.frame(width: iconWidth, height: 1) }
                }
            }
        }
    }
}

/// "Soon" / "Phase 2" on a row that can't be used yet.
private struct Pill: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.mute)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .overlay(Capsule().stroke(Color.boothLine, lineWidth: 1))
            .fixedSize()
    }
}

/// Back chevron in its own 44 pt slot, mirrored on the right so the logo stays centred and never under the chevron.
struct BackHeader: View {
    var onBack: (() -> Void)?
    var showsLogo = true

    var body: some View {
        HStack(spacing: 0) {
            Group {
                if let onBack {
                    Button(action: onBack) {
                        Image(systemName: "chevron.left").frame(width: 44, height: 44)
                    }
                    .foregroundStyle(Color.mute)
                    .accessibilityLabel("Back")
                } else {
                    Color.clear
                }
            }
            .frame(width: 44, height: 44)
            Spacer(minLength: 8)
            if showsLogo { Logo() }
            Spacer(minLength: 8)
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.bottom, showsLogo ? 32 : 0)
    }
}
