import SwiftUI
import UIKit

/// FloorTest's colours and type from DESIGN.md ("The Booth at 2am"), night and day. Every colour comes from here so
/// both themes work (The Token Only Rule); Cue Lime marks the one main action in an area (The One Light Rule).
extension Color {
    private static func token(night: UInt32, day: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .light ? UIColor(hex: day) : UIColor(hex: night) })
    }

    /// The page.
    static let boothBlack = token(night: 0x101010, day: 0xF9F9F9)
    /// Floating surfaces: sheets, menus.
    static let boothPanel = token(night: 0x171717, day: 0xEFEFEF)
    /// Sections, cards, rows and inputs.
    static let boothCard = token(night: 0x1D1D1D, day: 0xFFFFFF)
    /// Raised and active items.
    static let boothRaised = token(night: 0x292929, day: 0xE3E3E3)
    /// 1px borders and dividers.
    static let boothLine = token(night: 0x2C2C2C, day: 0xE0E0E0)
    /// Text field edges.
    static let boothField = token(night: 0x6A6A6A, day: 0x8B8B8B)
    /// Main text: the theme's ink.
    static let bone = token(night: 0xEFEFEF, day: 0x0D0D0D)
    /// Secondary text and section eyebrows.
    static let mute = token(night: 0xA1A1A1, day: 0x4B4B4B)
    /// Meta, help text and labels.
    static let faint = token(night: 0x939393, day: 0x646464)
    /// Main buttons: white at night, black by day (owner, 29 Nov: shades of white and grey, no green fills).
    static let primary = token(night: 0xEFEFEF, day: 0x0D0D0D)
    /// The new-track banner's fill: primary by day, a dimmer white by night so it doesn't glare (owner, 4 Dec).
    static let bannerFill = token(night: 0xC8C8C5, day: 0x0D0D0D)
    /// Text on a primary fill.
    static let onPrimary = token(night: 0x101010, day: 0xFFFFFF)
    /// The only green: text links and the selected tab, olive by day so it stays readable. Never a fill.
    static let cueLimeText = token(night: 0xD5FF48, day: 0x4A6400)
    /// Destructive actions and errors only.
    static let danger = token(night: 0xFF6B5A, day: 0xC4321F)
    /// On/off switches (owner, 8 Dec: on and off must look clearly different, day and night; still no green fill).
    /// On: the banner's fill with a contrasting knob. Off: a grey track with an edge and a dimmed knob.
    static let switchOnKnob = token(night: 0x101010, day: 0xFFFFFF)
    static let switchOffTrack = token(night: 0x3A3A3A, day: 0xE3E3E3)
    static let switchOffEdge = token(night: 0x4A4A4A, day: 0xCFCFCF)
    static let switchOffKnob = token(night: 0x8A8A8A, day: 0xFFFFFF)
}

// Floor and Queue tokens (floor-queue-spec.md, decisions 3 and 4, 29 Nov).
extension Color {
    /// Warnings that aren't errors, such as a track past the 7-day mark.
    static let warn = Color(UIColor { $0.userInterfaceStyle == .light ? UIColor(hex: 0x8A5300) : UIColor(hex: 0xD98A2B) })
    /// Secondary button fill by day (night keeps the card fill with its 1px line).
    static let buttonGrey = Color(UIColor { $0.userInterfaceStyle == .light ? UIColor(hex: 0xE7E7E3) : UIColor(hex: 0x2A2A28) })
}


private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

/// Corner radii by role (DESIGN.md Shapes): controls 8, cards 12, panels 16, sheets 22.
enum Radius {
    static let control: CGFloat = 8
    static let card: CGFloat = 12
    static let panel: CGFloat = 16
    static let sheet: CGFloat = 22
}

extension Font {
    /// Page titles (Headline). Scales with Dynamic Type.
    static let headline28 = Font.system(.title, design: .default, weight: .bold)
    /// Readouts: counts, durations, BPM. JetBrains Mono on the site; the system mono until its TTF is in the repo.
    static func readout(_ style: Font.TextStyle = .footnote) -> Font { .system(style, design: .monospaced) }
}

/// The 11 pt bold spaced-caps section eyebrow in Mute (The One Eyebrow Rule).
struct Eyebrow: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text.uppercased())
            .font(.caption2.weight(.bold))
            .tracking(1)
            .foregroundStyle(Color.mute)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Buttons: the main action is a lime fill; everything else is a bordered card. 48 pt tall, 8 pt corners.
struct FloorButtonStyle: ButtonStyle {
    let prominent: Bool
    /// A secondary button sitting on a card: at night it takes the raised fill and the Field edge (3:1 against the
    /// card), so it doesn't vanish into the card's own fill. By day it is the same grey as anywhere else.
    var onCard = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.multilineTextAlignment) private var inheritedAlignment
    @Environment(\.colorScheme) private var scheme

    func makeBody(configuration: Configuration) -> some View {
        // Secondary: the card fill with a 1px line at night, the neutral grey with no line by day (decision 3, 29 Nov).
        let dayGrey = !prominent && scheme == .light
        return configuration.label
            .font(.body.weight(.semibold))
            // Labels that wrap are centred. Only at the accessibility sizes: elsewhere it shifts one-line labels a hair.
            .multilineTextAlignment(typeSize.isAccessibilitySize ? .center : inheritedAlignment)
            .frame(maxWidth: .infinity, minHeight: 48)
            .padding(.horizontal, 12)
            .foregroundStyle(prominent ? Color.onPrimary : Color.bone)
            .background(prominent ? Color.primary : dayGrey ? Color.buttonGrey : onCard ? Color.boothRaised : Color.boothCard)
            .overlay {
                if !prominent && !dayGrey {
                    RoundedRectangle(cornerRadius: Radius.control, style: .continuous)
                        .stroke(onCard ? Color.boothField : Color.boothLine, lineWidth: 1)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
            .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.5)
            .contentShape(Rectangle())
    }
}

/// A labelled text field: eyebrow above, Booth Card fill, Field edge, 17 pt text (no iOS zoom), 52 pt tall.
struct FieldBox<Field: View>: View {
    let label: String
    @ViewBuilder let field: Field

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Eyebrow(label)
            field
                .font(.body)
                .foregroundStyle(Color.bone)
                .padding(.horizontal, 14)
                .frame(minHeight: 52)
                .background(Color.boothCard)
                .overlay(RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothField, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: Radius.control, style: .continuous))
        }
    }
}

/// A password with its eye, inside a FieldBox. The dotted box and the readable one both stay on the page and the eye
/// picks which is seen: taking the dotted box away closes the keyboard and makes iOS offer to save a password that is
/// still being typed.
struct PasswordInput<Focus: Hashable>: View {
    @Binding var text: String
    @Binding var isShown: Bool
    let content: UITextContentType
    let focus: FocusState<Focus?>.Binding
    /// The focus values of the dotted box and of the readable one.
    let hidden: Focus
    let shown: Focus

    var body: some View {
        HStack(spacing: 0) {
            ZStack {
                // Only the box that is seen is marked as the password, so iOS fills that one.
                SecureField("", text: $text)
                    .textContentType(isShown ? nil : content)
                    .focused(focus, equals: hidden)
                    .opacity(isShown ? 0 : 1)
                    .accessibilityHidden(isShown)
                // Empty until the eye is pressed, so the password is only ever readable when the person asks for it.
                TextField("", text: Binding(get: { isShown ? text : "" }, set: { if isShown { text = $0 } }))
                    .textContentType(isShown ? content : nil)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .focused(focus, equals: shown)
                    .opacity(isShown ? 1 : 0)
                    .accessibilityHidden(!isShown)
            }
            .accessibilityLabel("Password")
            Button(action: toggle) {
                Image(systemName: isShown ? "eye.slash" : "eye").frame(width: 44, height: 44)
                    // The largest size at which the symbol still fits its 44 pt slot, inside the box.
                    .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }
            .foregroundStyle(Color.mute)
            .accessibilityLabel(isShown ? "Hide password" : "Show password")
        }
    }

    /// Typing carries on in the other box; with the keyboard down it stays down.
    private func toggle() {
        let typing = focus.wrappedValue == hidden || focus.wrappedValue == shown
        isShown.toggle()
        if typing { focus.wrappedValue = isShown ? shown : hidden }
    }
}

/// The digits in a code field: 16 pt mono, and at the accessibility sizes as large as the text around them, so the
/// person can read the code they type.
struct CodeFieldFont: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize
    func body(content: Content) -> some View {
        content.font(typeSize.isAccessibilitySize ? .system(.body, design: .monospaced) : .system(size: 16, design: .monospaced))
    }
}

/// The crest and the name, as on the website's log-in page (Logo.tsx): 28 pt crest from public/brand/crest.svg and
/// the bold name. No Beta tag since 5 Dec (owner).
struct Logo: View {
    var body: some View {
        HStack(spacing: 8) {
            Image("Crest").resizable().frame(width: 28, height: 28).accessibilityHidden(true)
            Text("FloorTest").font(.headline.weight(.bold)).foregroundStyle(Color.bone)
        }
        // Never squeezed or wrapped ("Floor-Test" at 375 pt): narrow headers fall back around it instead.
        .lineLimit(1)
        .fixedSize()
        // The mark stops growing at xxLarge so it never pushes Log in or Back off a 375 pt screen.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("FloorTest")
    }
}

/// The app's on/off switch: on and off read apart at a glance in both themes (owner, 8 Dec; board #319). The stock
/// switch puts a white knob on a near-white track by night, so "on" and "off" looked alike. The whole row is one target.
struct FTSwitchStyle: ToggleStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        Button { UISelectionFeedbackGenerator().selectionChanged(); configuration.isOn.toggle() } label: {
            HStack(spacing: 12) {
                configuration.label.frame(maxWidth: .infinity, alignment: .leading)
                track(on: configuration.isOn)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(isEnabled ? 1 : 0.5)
        .animation(reduceMotion ? nil : .spring(response: 0.25, dampingFraction: 0.9), value: configuration.isOn)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }

    private func track(on: Bool) -> some View {
        Capsule()
            .fill(on ? Color.bannerFill : Color.switchOffTrack)
            .overlay(Capsule().stroke(on ? Color.clear : Color.switchOffEdge, lineWidth: 1))
            .frame(width: 51, height: 31)
            .overlay(alignment: on ? .trailing : .leading) {
                Circle()
                    .fill(on ? Color.switchOnKnob : Color.switchOffKnob)
                    .shadow(color: .black.opacity(0.15), radius: 1, y: 1)
                    .frame(width: 27, height: 27)
                    .padding(2)
            }
    }
}

/// A square tick, the whole row one 44 pt target (moved from TermsView for sign-up's ticks too).
struct TickStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Button { UISelectionFeedbackGenerator().selectionChanged(); configuration.isOn.toggle() } label: {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.title2)
                    .foregroundStyle(configuration.isOn ? Color.bone : Color.mute)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel(configuration.isOn ? "Ticked" : "Not ticked")
            configuration.label
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(configuration.isOn ? "Ticked" : "Not ticked")
    }
}

// MARK: Settings building blocks (settings-spec.md, PR 1 of 10)

/// The Settings switch. The system switch is green, which breaks the colour rule, so this one is neutral:
/// on = primary, off = boothRaised with a 1px boothField edge. 51×31 track, 27pt knob, 44×44 hit area.
struct SettingsSwitchStyle: ToggleStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        Button { UISelectionFeedbackGenerator().selectionChanged(); configuration.isOn.toggle() } label: {
            HStack(spacing: 12) {
                configuration.label
                Spacer(minLength: 8)
                ZStack(alignment: configuration.isOn ? .trailing : .leading) {
                    Capsule()
                        .fill(configuration.isOn ? Color.primary : Color.boothRaised)
                        .overlay(Capsule().strokeBorder(configuration.isOn ? Color.clear : Color.boothField, lineWidth: 1))
                        .frame(width: 51, height: 31)
                    Circle()
                        .fill(configuration.isOn ? Color.onPrimary : Color.bone)
                        .frame(width: 27, height: 27)
                        .padding(2)
                }
                .frame(width: 51, height: 44)
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: configuration.isOn)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .opacity(isEnabled ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }
}

/// A short message at the bottom of the screen: 3 s, or 5 s for errors. Announced to VoiceOver.
struct SettingsToast: Equatable {
    let text: String
    var isError = false
    var seconds: Double { isError ? 5 : 3 }
}

struct SettingsToastView: View {
    let toast: SettingsToast

    var body: some View {
        Text(toast.text)
            .font(.subheadline)
            .foregroundStyle(toast.isError ? Color.danger : Color.bone)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: 640, alignment: .leading)
            .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
            .onAppear { UIAccessibility.post(notification: .announcement, argument: toast.text) }
            .accessibilityAddTraits(.isStaticText)
    }
}

extension View {
    /// Shows `toast` at the bottom and clears it after its time.
    func settingsToast(_ toast: Binding<SettingsToast?>) -> some View {
        overlay(alignment: .bottom) {
            if let t = toast.wrappedValue {
                SettingsToastView(toast: t)
                    .transition(.opacity)
                    .task(id: t) {
                        try? await Task.sleep(nanoseconds: UInt64(t.seconds * 1_000_000_000))
                        if toast.wrappedValue == t { toast.wrappedValue = nil }
                    }
            }
        }
    }
}

/// A grey placeholder bar for loading screens. Pulses every 1.2 s; still under Reduce Motion.
struct SkeletonBar: View {
    var width: CGFloat? = nil
    var height: CGFloat = 12
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dim = false

    var body: some View {
        RoundedRectangle(cornerRadius: 4)
            .fill(Color.boothRaised)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
            .opacity(dim ? 0.5 : 1)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true)) { dim = true }
            }
            .accessibilityHidden(true)
    }
}

/// FloorTest's verified mark ("Cue Point"), the same artwork as the website's /icons/cue-point.svg (CuePoint.tsx).
/// Used instead of a checkmark, at 16, 20 or 24 pt; scales with Dynamic Type.
struct CuePointMark: View {
    @ScaledMetric private var side: CGFloat
    init(size: CGFloat = 16) { _side = ScaledMetric(wrappedValue: size) }
    var body: some View {
        Image("CuePoint").resizable().scaledToFit().frame(width: side, height: side)
    }
}
