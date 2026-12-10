import Foundation

/// The app's menu, as the website's phone menu (owner, 27 Nov): Floor, Collections, Queue, Prepare and Send at the
/// bottom (Prepare and Send as their own tabs, owner 29 Nov; Send only while the send switch is on); Search,
/// Notifications and Settings at the top right; Settings holds everything else.
enum AppTab: String, CaseIterable, Identifiable, Sendable {
    case floor, collections, queue, prepare, send

    var id: Self { self }

    /// The tabs shown: Send only while the website's `send_music` switch is on for you.
    static func shown(sendOn: Bool) -> [AppTab] { allCases.filter { $0 != .send || sendOn } }

    /// The tab under a finger sliding along the menu (owner, 10 Dec): the button whose centre is nearest across.
    /// A name that isn't a tab is skipped; no buttons, no tab.
    static func nearest(to x: Double, buttons: [(title: String, midX: Double)]) -> AppTab? {
        buttons
            .compactMap { button in allCases.first { $0.title == button.title }.map { ($0, abs(button.midX - x)) } }
            .min { $0.1 < $1.1 }?.0
    }

    var title: String {
        switch self {
        case .floor: "Floor"
        case .collections: "Collections"
        case .queue: "Queue"
        case .prepare: "Prepare"
        case .send: "Send"
        }
    }

    /// SF Symbols closest to the website's icons.
    var icon: String {
        switch self {
        case .floor: "square.grid.2x2"
        case .collections: "books.vertical"
        case .queue: "arrow.down.circle"
        case .prepare: "checklist"
        case .send: "paperplane"
        }
    }
}

/// What Settings lists, in order. Sign out comes last, in its own Account section. Contacts, Activity and How it works
/// moved to the Floor, below Your link (owner, 9 Dec).
enum SettingsItem: String, CaseIterable, Identifiable, Sendable {
    case notifications, signOut

    var id: Self { self }

    var title: String {
        switch self {
        case .notifications: "Notifications"
        case .signOut: "Sign out"
        }
    }

    var icon: String {
        switch self {
        case .notifications: "bell"
        case .signOut: "rectangle.portrait.and.arrow.right"
        }
    }

    /// Screens the app doesn't have yet open a plain "not in the app yet" page, never a dead button. Notifications
    /// opens Notify me, the same page as ··· on the bell (owner, 9 Dec: one page, two ways in).
    var hasNativeScreen: Bool { self == .signOut || self == .notifications }

    /// Sign out asks first (owner, 29 Nov: "Are you sure?"), in the website's words, so a stray tap never ends the
    /// session. Nothing else in Settings needs a question.
    var confirmation: Confirmation? {
        switch self {
        case .signOut:
            Confirmation(title: "Are you sure?", action: "Sign out",
                         message: "This ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
        default: nil
        }
    }
}

/// The words of a "do you really want to" question: its title, the button that goes ahead, and one line on what happens.
struct Confirmation: Equatable, Sendable {
    let title: String
    let action: String
    let message: String
}

/// Settings → Theme (owner, 10 Dec, as on the website): Night, Day or System. Kept on this iPhone only.
enum AppTheme: String, CaseIterable, Identifiable, Sendable {
    case night, day, system
    var id: Self { self }
    var title: String {
        switch self {
        case .night: "Night"
        case .day: "Day"
        case .system: "System"
        }
    }
    /// The key the choice is kept under on this iPhone.
    static let storageKey = "theme"
    /// The stored choice, or System when nothing (or something unknown) is stored: the app followed the phone until now.
    static func from(_ raw: String?) -> AppTheme { raw.flatMap(AppTheme.init(rawValue:)) ?? .system }
}

/// Settings → Help → Instagram (owner, 10 Dec: "so they can follow us @floortest.app"). A fixed address.
enum Instagram {
    static let url = URL(string: "https://www.instagram.com/floortest.app/")!
}
