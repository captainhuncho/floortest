import SwiftUI
import UIKit

/// FloorTest's colours and type from DESIGN.md ("The Booth at 2am"), night and day. Every colour comes from here so
/// both themes work (The Token Only Rule); Cue Lime marks the one main action in an area (The One Light Rule).
extension Color {
    private static func token(night: UInt32, day: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .light ? UIColor(hex: day) : UIColor(hex: night) })
    }

    /// The page.
    static let boothBlack = token(night: 0x10110F, day: 0xFAFAF6)
    /// Floating surfaces: sheets, menus.
    static let boothPanel = token(night: 0x171815, day: 0xF1F3E8)
    /// Sections, cards, rows and inputs.
    static let boothCard = token(night: 0x1E1F1B, day: 0xFFFFFF)
    /// Raised and active items.
    static let boothRaised = token(night: 0x2A2E24, day: 0xE6E9DA)
    /// 1px borders and dividers.
    static let boothLine = token(night: 0x2C2E29, day: 0xE3E6D8)
    /// Text field edges.
    static let boothField = token(night: 0x6B6E64, day: 0x8D9184)
    /// Main text: the theme's ink.
    static let bone = token(night: 0xF1F1EB, day: 0x0D0E0B)
    /// Secondary text and section eyebrows.
    static let mute = token(night: 0xA3A69B, day: 0x4C4F45)
    /// Meta, help text and labels.
    static let faint = token(night: 0x94978E, day: 0x66695E)
    /// The one light: fills stay lime in both themes.
    static let cueLime = Color(UIColor(hex: 0xD5FF48))
    /// Lime used as text or lines: olive by day so it stays readable.
    static let cueLimeText = token(night: 0xD5FF48, day: 0x4A6400)
    /// Text on a lime fill.
    static let onLime = Color(UIColor(hex: 0x10110F))
    /// Destructive actions and errors only.
    static let danger = token(night: 0xFF6B5A, day: 0xC4321F)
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
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 48)
            .padding(.horizontal, 12)
            .foregroundStyle(prominent ? Color.onLime : Color.bone)
            .background(prominent ? Color.cueLime : Color.boothCard)
            .overlay {
                if !prominent {
                    RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothLine, lineWidth: 1)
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

/// The crest, the name and the Beta tag, as on the website's log-in page (Logo.tsx): 28 pt crest from
/// public/brand/crest.svg, bold name, lime-edged mono "BETA".
struct Logo: View {
    var body: some View {
        HStack(spacing: 8) {
            Image("Crest").resizable().frame(width: 28, height: 28).accessibilityHidden(true)
            Text("FloorTest").font(.headline.weight(.bold)).foregroundStyle(Color.bone)
            Text("BETA")
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .tracking(1.2)
                .foregroundStyle(Color.cueLimeText)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(Color.cueLime.opacity(0.4), lineWidth: 1))
        }
        // Never squeezed or wrapped ("Floor-Test" at 375 pt): narrow headers fall back around it instead.
        .lineLimit(1)
        .fixedSize()
        // The mark stops growing at xxLarge so it never pushes Log in or Back off a 375 pt screen.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("FloorTest, beta")
    }
}

/// A square tick, the whole row one 44 pt target (moved from TermsView for sign-up's ticks too).
struct TickStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Button { configuration.isOn.toggle() } label: {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.title2)
                    .foregroundStyle(configuration.isOn ? Color.cueLimeText : Color.mute)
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
