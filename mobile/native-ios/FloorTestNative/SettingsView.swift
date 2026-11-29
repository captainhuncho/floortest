import SwiftUI

/// Settings, top right on every tab (settings-spec.md, PR 3 of 10): the profile card, the settings rows in the owner's
/// order, Privacy and Terms, and Sign out for this iPhone. Rows whose screens aren't built yet open the plain
/// "not in the app yet" page, never a dead button. Delete account joins the Account section with its own flow (PR 9).
struct SettingsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var askingToSignOut = false
    @State private var profile: SettingsProfile?
    @State private var loadFailed = false
    @State private var receiving: SettingsReceiving?
    @State private var pauseSheet = false
    @State private var toast: SettingsToast?

    /// Rows that open their own screen in later PRs; for now each opens the placeholder page.
    private enum Row: String, CaseIterable, Identifiable {
        case notifications, emails, receiving
        var id: Self { self }
        var title: String {
            switch self {
            case .notifications: "Notifications"
            case .emails: "Emails"
            case .receiving: "Receiving"
            }
        }
        var icon: String {
            switch self {
            case .notifications: "bell"
            case .emails: "envelope"
            case .receiving: "tray.and.arrow.down"
            }
        }
        var sub: String {
            switch self {
            case .notifications: "How and when we email you"
            case .emails: "Recent emails to you"
            case .receiving: "Blocked senders and desk rules"
            }
        }
    }

    var body: some View {
        List {
            Section { profileCard }
            Section {
                ForEach(Row.allCases) { row in
                    NavigationLink { destination(row) } label: {
                        rowLabel(row.title, icon: row.icon, sub: row.sub)
                    }
                    .listRowBackground(Color.boothCard)
                }
                if let receiving { pauseRow(receiving) }
            }
            Section {
                ForEach(SettingsItem.allCases.filter { !$0.hasNativeScreen }) { item in
                    NavigationLink { PlaceholderView(title: item.title, icon: item.icon) } label: {
                        rowLabel(item.title, icon: item.icon, sub: nil)
                    }
                    .listRowBackground(Color.boothCard)
                }
                webRow("Privacy Policy", icon: "hand.raised", url: APIClient.shared.websiteURL(.privacy))
                webRow("Terms", icon: "doc.text", url: APIClient.shared.websiteURL(.terms))
            }
            Section {
                Button { askingToSignOut = true } label: {
                    rowLabel(SettingsItem.signOut.title, icon: SettingsItem.signOut.icon, sub: nil)
                }
                .accessibilityHint("Asks first, then ends this FloorTest session on this iPhone")
                .listRowBackground(Color.boothCard)
                .confirmationDialog(confirm.title, isPresented: $askingToSignOut, titleVisibility: .visible) {
                    Button(confirm.action, role: .destructive) {
                        // The music stops first, so nothing keeps playing once signed out.
                        player.stop()
                        Task { await session.signOut() }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(confirm.message)
                }
            } header: {
                Eyebrow("Account")
            } footer: {
                Text("Signing out ends the session on this iPhone. Your tracks, sends and receipts stay on FloorTest.")
                    .foregroundStyle(Color.faint)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Settings")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .refreshable { await load() }
        .task { if profile == nil { await load() } }
        .settingsToast($toast)
        .sheet(isPresented: $pauseSheet) {
            if let receiving {
                PauseSheet(editing: receiving.paused, message: receiving.pauseMessage,
                           until: receiving.pauseUntil.map { Date(timeIntervalSince1970: $0 / 1000) }) { message, until in
                    await pause(message: message, until: until, editing: receiving.paused)
                }
            }
        }
    }

    @ViewBuilder private func destination(_ row: Row) -> some View {
        switch row {
        case .notifications: NotificationsView()
        default: PlaceholderView(title: row.title, icon: row.icon)
        }
    }

    // MARK: Pause your link (PR 4)

    private func pauseRow(_ r: SettingsReceiving) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Toggle(isOn: Binding(get: { r.paused }, set: { on in
                // Turning on asks for the message and date first; the switch flips only once it's saved.
                if on { pauseSheet = true } else { Task { await resume() } }
            })) {
                rowLabel("Pause your link", icon: "pause.circle", sub: Settings.pauseLine(r))
            }
            .toggleStyle(SettingsSwitchStyle())
            if r.paused {
                Button("Edit message or date") { pauseSheet = true }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.bone)
                    .frame(minHeight: 44)
                    .padding(.leading, 40)
            }
        }
        .listRowBackground(Color.boothCard)
    }

    /// Pause, or save new words or a new date while paused. Returns whether it saved, so the sheet knows to close.
    private func pause(message: String, until: Date?, editing: Bool) async -> Bool {
        do {
            receiving = try await session.access {
                try await APIClient.shared.pauseLink(message: message, until: until.map { Settings.day($0) }, token: $0)
            }
            toast = SettingsToast(text: editing ? "Saved. Your link shows your message." : "Link paused")
            return true
        } catch {
            toast = SettingsToast(text: Settings.linkDidntChange, isError: true)
            return false
        }
    }

    /// Resume flips at once and puts the switch back if the server says no.
    private func resume() async {
        guard let before = receiving else { return }
        var open = before
        open.paused = false
        open.pauseUntil = nil
        receiving = open
        do {
            receiving = try await session.access { try await APIClient.shared.resumeLink(token: $0) }
            toast = SettingsToast(text: "Link open again")
        } catch {
            receiving = before
            toast = SettingsToast(text: Settings.linkDidntChange, isError: true)
        }
    }

    private var confirm: Confirmation { SettingsItem.signOut.confirmation! }

    // MARK: Profile card

    /// Read-only until the Edit profile sheet (PR 8): no chevron and no "Edit", so nothing on it looks tappable.
    @ViewBuilder private var profileCard: some View {
        Group {
            if let profile {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                    : AnyLayout(HStackLayout(spacing: 14))
                layout {
                    Avatar(initials: profile.initials)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(profile.displayName).font(.headline).foregroundStyle(Color.bone)
                        Text("floortest.app/\(profile.handle)").font(.footnote).foregroundStyle(Color.mute)
                        if profile.verified {
                            Label("Verified", systemImage: "checkmark.seal").font(.footnote).foregroundStyle(Color.mute)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel([profile.displayName, profile.handle, profile.verified ? "verified" : nil]
                    .compactMap { $0 }.joined(separator: ", "))
            } else if loadFailed {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Couldn't load your settings.").font(.subheadline).foregroundStyle(Color.bone)
                    Button("Try again") { Task { await load() } }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.bone)
                        .frame(minHeight: 44)
                }
            } else {
                HStack(spacing: 14) {
                    Circle().fill(Color.boothRaised).frame(width: 56, height: 56)
                    VStack(alignment: .leading, spacing: 8) {
                        SkeletonBar(width: 140, height: 14)
                        SkeletonBar(width: 180, height: 10)
                    }
                }
                .accessibilityLabel("Loading your profile")
            }
        }
        .padding(.vertical, 10)
        .frame(minHeight: 76)
        .listRowBackground(Color.boothCard)
    }

    private struct Avatar: View {
        let initials: String
        @ScaledMetric private var size: CGFloat = 56
        var body: some View {
            Circle().fill(Color.boothRaised)
                .overlay(Text(initials).font(.headline).foregroundStyle(Color.bone))
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        }
    }

    // MARK: Rows

    private func rowLabel(_ title: String, icon: String, sub: String?) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).foregroundStyle(Color.bone).frame(width: 28, height: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body).foregroundStyle(Color.bone)
                if let sub { Text(sub).font(.footnote).foregroundStyle(Color.mute) }
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }

    /// Privacy and Terms open the website pages (decision 5a; the wording stays the owner's).
    private func webRow(_ title: String, icon: String, url: URL) -> some View {
        Button { openURL(url) } label: {
            HStack {
                rowLabel(title, icon: icon, sub: nil)
                Spacer()
                Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.mute).accessibilityHidden(true)
            }
        }
        .accessibilityHint("Opens on the FloorTest website")
        .listRowBackground(Color.boothCard)
    }

    private func load() async {
        async let p = try? session.access { try await APIClient.shared.settingsProfile(token: $0) }
        async let r = try? session.access { try await APIClient.shared.settingsReceiving(token: $0) }
        let (newProfile, newReceiving) = await (p, r)
        if let newProfile { profile = newProfile }
        if let newReceiving { receiving = newReceiving }
        loadFailed = profile == nil
    }
}

/// The Pause your link sheet: the message senders see and an optional "Back on" day (settings-spec.md).
struct PauseSheet: View {
    let editing: Bool
    @State var message: String
    @State var until: Date?
    let save: (String, Date?) async -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @FocusState private var typing: Bool

    init(editing: Bool, message: String, until: Date?, save: @escaping (String, Date?) async -> Bool) {
        self.editing = editing
        _message = State(initialValue: message)
        _until = State(initialValue: until)
        self.save = save
    }

    private var tomorrow: Date {
        Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: Date())) ?? Date()
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Senders see you're away and can't send until you're back.")
                        .font(.subheadline).foregroundStyle(Color.mute)
                        .listRowBackground(Color.clear)
                }
                Section {
                    TextField("On tour until mid-October. Send the new stuff then.", text: $message, axis: .vertical)
                        .lineLimit(3...6)
                        .font(.system(size: 17))
                        .focused($typing)
                        .onChange(of: message) { new in
                            if new.count > Settings.pauseMessageMax { message = String(new.prefix(Settings.pauseMessageMax)) }
                        }
                } header: {
                    Text("Message on your link")
                } footer: {
                    Text("\(message.count) / \(Settings.pauseMessageMax)").monospacedDigit()
                }
                .listRowBackground(Color.boothCard)
                Section {
                    Toggle("No end date", isOn: Binding(get: { until == nil }, set: { until = $0 ? nil : tomorrow }))
                        .toggleStyle(SettingsSwitchStyle())
                    if let day = until {
                        DatePicker("Back on", selection: Binding(get: { day }, set: { until = $0 }),
                                   in: tomorrow..., displayedComponents: .date)
                            .frame(minHeight: 44)
                    }
                } header: {
                    Text("Back on (optional)")
                }
                .listRowBackground(Color.boothCard)
                Section {
                    Button {
                        saving = true
                        Task {
                            let ok = await save(message.trimmingCharacters(in: .whitespacesAndNewlines), until)
                            saving = false
                            if ok { dismiss() }
                        }
                    } label: {
                        Text(editing ? "Save" : "Pause link").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(saving)
                    .listRowBackground(Color.clear)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(editing ? "Your pause" : "Pause your link?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(saving)
    }
}

/// Notifications (settings-spec.md, PR 5): how and when FloorTest emails you. Every change saves at once and shows
/// straight away; if the server says no, it goes back and a toast says so. Only the changed key is sent.
struct NotificationsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var alerts: SettingsAlerts?
    @State private var loadFailed = false
    @State private var toast: SettingsToast?
    /// Last tap wins: an older answer arriving late doesn't overwrite a newer change.
    @State private var latest = 0

    private static let modes: [(key: String, title: String, sub: String)] = [
        ("instant", "Every new track", "An email as tracks arrive, one per send (held during quiet hours)."),
        ("digest", "Daily digest", "One email a day listing new tracks."),
        ("off", "No track emails", "No emails about new tracks. Check the bell instead."),
    ]

    var body: some View {
        List {
            if let a = alerts {
                Section {
                    ForEach(Self.modes, id: \.key) { m in
                        Button { change(.mode(m.key)) } label: {
                            HStack(alignment: .top, spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.title).font(.body).foregroundStyle(Color.bone)
                                    Text(m.sub).font(.footnote).foregroundStyle(Color.mute)
                                }
                                Spacer(minLength: 8)
                                if a.mode == m.key {
                                    Image(systemName: "checkmark").foregroundStyle(Color.bone).accessibilityHidden(true)
                                }
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(a.mode == m.key ? [.isButton, .isSelected] : .isButton)
                    }
                    hourPicker("Send at", hour: a.digestHour, enabled: a.mode == "digest", reason: "Works with Daily digest") {
                        change(.digestHour($0))
                    }
                } header: { Eyebrow("New tracks") }
                .listRowBackground(Color.boothCard)

                Section {
                    let instant = a.mode == "instant"
                    Toggle(isOn: Binding(get: { a.quiet }, set: { change(.quiet($0)) })) {
                        Text("Hold new-track emails overnight or during sets").foregroundStyle(Color.bone)
                    }
                    .toggleStyle(SettingsSwitchStyle())
                    .disabled(!instant)
                    if a.quiet {
                        hourPicker("From", hour: a.quietStart ?? 23, enabled: instant, reason: nil) {
                            change(.quietHours(start: $0, end: a.quietEnd ?? 9))
                        }
                        hourPicker("Until", hour: a.quietEnd ?? 9, enabled: instant, reason: nil) {
                            change(.quietHours(start: a.quietStart ?? 23, end: $0))
                        }
                    }
                    if !instant {
                        Text("Works with Every new track").font(.footnote).foregroundStyle(Color.mute)
                    }
                } header: { Eyebrow("Quiet hours") } footer: {
                    Text("Anything that arrives is sent as one email when quiet hours end.").foregroundStyle(Color.faint)
                }
                .listRowBackground(Color.boothCard)

                Section {
                    flag("Storage warning", "At 80% full, when your link pauses, and a week before tracks are auto-deleted",
                         a.alerts) { change(.alerts($0)) }
                    flag("Newsletter", "Product news and tips. No more than once a month", a.product) { change(.product($0)) }
                    flag("Offers and promotions", "Discounts, plan offers and partner events from FloorTest", a.marketing) {
                        change(.marketing($0))
                    }
                } header: { Eyebrow("Alerts and news") }
                .listRowBackground(Color.boothCard)
            } else if loadFailed {
                Section {
                    Text("Couldn't load your settings.").foregroundStyle(Color.bone)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                }
                .listRowBackground(Color.boothCard)
            } else {
                Section {
                    ForEach(0..<5, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                }
                .listRowBackground(Color.boothCard)
                .accessibilityLabel("Loading your notification settings")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Notifications")
        .refreshable { await load() }
        .task { if alerts == nil { await load() } }
        .settingsToast($toast)
    }

    private func flag(_ title: String, _ sub: String, _ on: Bool, set: @escaping (Bool) -> Void) -> some View {
        Toggle(isOn: Binding(get: { on }, set: set)) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body).foregroundStyle(Color.bone)
                Text(sub).font(.footnote).foregroundStyle(Color.mute)
            }
        }
        .toggleStyle(SettingsSwitchStyle())
    }

    /// An hour picker (00:00 to 23:00). When it doesn't apply it stays visible, greyed, with the reason.
    private func hourPicker(_ title: String, hour: Int, enabled: Bool, reason: String?, set: @escaping (Int) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Picker(title, selection: Binding(get: { hour }, set: set)) {
                ForEach(0..<24, id: \.self) { h in Text(String(format: "%02d:00", h)).tag(h) }
            }
            .foregroundStyle(Color.bone)
            .tint(Color.bone)
            .frame(minHeight: 44)
            .disabled(!enabled)
            if !enabled, let reason { Text(reason).font(.footnote).foregroundStyle(Color.mute) }
        }
    }

    private func change(_ c: AlertsChange) {
        guard let before = alerts else { return }
        latest += 1
        let mine = latest
        alerts = before.applying(c)
        Task {
            do {
                let saved = try await session.access { try await APIClient.shared.saveAlerts(c, token: $0) }
                if mine == latest { alerts = saved }
            } catch {
                if mine == latest { alerts = before }
                toast = SettingsToast(text: Settings.failureMessage(error), isError: true)
            }
        }
    }

    private func load() async {
        do {
            alerts = try await session.access { try await APIClient.shared.settingsAlerts(token: $0) }
            loadFailed = false
        } catch {
            if alerts == nil { loadFailed = true }
        }
    }
}
