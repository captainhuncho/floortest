import Foundation

/// The app's menu, as the website's phone menu (owner, 27 Nov): four places at the bottom; Search, Notifications
/// and Settings at the top right; Settings holds everything else.
enum AppTab: String, CaseIterable, Identifiable, Sendable {
    case floor, collections, queue, prepare

    var id: Self { self }

    var title: String {
        switch self {
        case .floor: "Floor"
        case .collections: "Collections"
        case .queue: "Queue"
        case .prepare: "Prepare & send"
        }
    }

    /// SF Symbols closest to the website's icons.
    var icon: String {
        switch self {
        case .floor: "square.grid.2x2"
        case .collections: "books.vertical"
        case .queue: "arrow.down.circle"
        case .prepare: "checklist"
        }
    }
}

/// What Settings lists, in order. Sign out comes last, in its own Account section.
enum SettingsItem: String, CaseIterable, Identifiable, Sendable {
    case contacts, activity, howItWorks, signOut

    var id: Self { self }

    var title: String {
        switch self {
        case .contacts: "Contacts"
        case .activity: "Activity"
        case .howItWorks: "How it works"
        case .signOut: "Sign out"
        }
    }

    var icon: String {
        switch self {
        case .contacts: "person.2"
        case .activity: "waveform.path.ecg"
        case .howItWorks: "questionmark.circle"
        case .signOut: "rectangle.portrait.and.arrow.right"
        }
    }

    /// Screens the app doesn't have yet open a plain "not in the app yet" page, never a dead button.
    var hasNativeScreen: Bool { self == .signOut }
}
