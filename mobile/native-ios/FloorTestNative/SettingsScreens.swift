import SwiftUI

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
