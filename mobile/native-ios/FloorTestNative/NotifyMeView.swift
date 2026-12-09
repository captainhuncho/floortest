import SwiftUI

/// Notify me (owner, 8 and 9 Dec): opened by ··· on Notifications, and later by the Notifications row in Settings.
/// One choice per kind of notification (only what the server allows for that kind; security is always email), then
/// email timing, quiet hours and the three email types. Each change shows at once and saves on its own; if the server
/// says no, the choice steps back and the page says why.
struct NotifyMeView: View {
    @EnvironmentObject var session: SessionStore
    @State private var settings: NotifySettings?
    @State private var problem: String?
    @State private var saveProblem: String?
    /// Saves run one after another, so a quick second change can't land before the first.
    @State private var saving: Task<Void, Never>?

    /// Quiet hours when they're first turned on: no emails overnight.
    private static let quietDefault = (start: 22, end: 7)

    var body: some View {
        Form { content }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle("Notify me")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            .refreshable { await load() }
            .task { if settings == nil { await load() } }
    }

    @ViewBuilder private var content: some View {
        if let settings {
            if let saveProblem {
                Section {
                    Text(saveProblem).foregroundStyle(Color.danger)
                        .accessibilityLabel("Not saved. \(saveProblem)")
                }
                .listRowBackground(Color.boothCard)
            }
            kindSections(settings)
            emailSections(settings)
        } else if let problem {
            Section {
                Text(problem).foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }
            }
            .listRowBackground(Color.boothCard)
        } else {
            Section {
                ForEach(0..<6, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 200, height: 14)
                        .padding(.vertical, 10)
                }
            }
            .listRowBackground(Color.boothCard)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private func kindSections(_ s: NotifySettings) -> some View {
        ForEach(NotifyCatalog.groups(for: s.kindChoices)) { group in
            Section {
                ForEach(group.kinds, id: \.key) { kind in kindRow(kind, s) }
            } header: { Text(group.title) }
            .listRowBackground(Color.boothCard)
        }
    }

    @ViewBuilder private func kindRow(_ kind: NotifyCatalog.Kind, _ s: NotifySettings) -> some View {
        let options = s.kindChoices[kind.key] ?? []
        let current = s.kinds[kind.key] ?? options.first ?? ""
        if options.count > 1 {
            Picker(selection: Binding(get: { current }, set: { save(NotifyChange(kinds: [kind.key: $0])) })) {
                ForEach(options, id: \.self) { Text(NotifyCatalog.label($0, kind: kind.key)).tag($0) }
            } label: { kindLabel(kind) }
            .pickerStyle(.menu)
            .tint(Color.mute)
        } else {
            LabeledContent { Text(NotifyCatalog.label(current, kind: kind.key)).foregroundStyle(Color.mute) } label: { kindLabel(kind) }
        }
    }

    private func kindLabel(_ kind: NotifyCatalog.Kind) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(kind.title).foregroundStyle(Color.bone)
            if !kind.detail.isEmpty { Text(kind.detail).font(.footnote).foregroundStyle(Color.mute) }
        }
    }

    @ViewBuilder private func emailSections(_ s: NotifySettings) -> some View {
        Section {
            Picker("Email timing", selection: Binding(get: { s.mode }, set: { save(NotifyChange(mode: $0, tz: localZone(s))) })) {
                ForEach(["instant", "digest", "off"], id: \.self) { Text(NotifyCatalog.modeLabel($0)).tag($0) }
            }
            .pickerStyle(.segmented)
            .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
            if s.mode == "digest" {
                Picker("Send it at", selection: Binding(get: { s.digestHour }, set: { save(NotifyChange(digestHour: $0, tz: localZone(s))) })) {
                    ForEach(0..<24, id: \.self) { Text(NotifyCatalog.hourLabel($0)).tag($0) }
                }
                .pickerStyle(.menu)
                .tint(Color.mute)
            }
            Toggle(isOn: Binding(get: { s.quietOn }, set: { on in
                save(on ? NotifyChange(quiet: true, quietStart: Self.quietDefault.start, quietEnd: Self.quietDefault.end, tz: localZone(s))
                        : NotifyChange(quiet: false))
            })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Quiet hours").foregroundStyle(Color.bone)
                    if let a = s.quietStart, let b = s.quietEnd {
                        Text("No emails \(NotifyCatalog.hourLabel(a)) to \(NotifyCatalog.hourLabel(b))").font(.footnote).foregroundStyle(Color.mute)
                    }
                }
            }
            .toggleStyle(FTSwitchStyle())
        } header: { Text("Email timing") } footer: {
            Text(s.mode == "off" ? "No emails about new tracks. Sign-in and security emails still come." : "Times are in \(s.tz).")
        }
        .listRowBackground(Color.boothCard)

        Section {
            emailToggle("Storage warning", detail: "When your plan is nearly full", on: s.alerts) { NotifyChange(alerts: $0) }
            emailToggle("Newsletter", detail: nil, on: s.product) { NotifyChange(product: $0) }
            emailToggle("Offers", detail: nil, on: s.marketing) { NotifyChange(marketing: $0) }
        } header: { Text("Other emails") } footer: { Text("Changes save as you make them.") }
        .listRowBackground(Color.boothCard)
    }

    private func emailToggle(_ title: String, detail: String?, on: Bool, change: @escaping (Bool) -> NotifyChange) -> some View {
        Toggle(isOn: Binding(get: { on }, set: { save(change($0)) })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(Color.bone)
                if let detail { Text(detail).font(.footnote).foregroundStyle(Color.mute) }
            }
        }
        .toggleStyle(FTSwitchStyle())
    }

    /// The phone's time zone, sent with timing changes only when it differs from the one saved.
    private func localZone(_ s: NotifySettings) -> String? {
        let here = TimeZone.current.identifier
        return here == s.tz ? nil : here
    }

    private func load() async {
        do {
            settings = try await session.access { try await APIClient.shared.notifySettings(token: $0) }
            problem = nil
        } catch {
            guard settings == nil else { return }
            if case FloorTestError.message(let words) = error { problem = words } else {
                problem = "Your choices couldn't load. Check your connection and try again."
            }
        }
    }

    /// Shows the change at once, then saves it. On failure the page goes back to the last saved choices and says why.
    private func save(_ change: NotifyChange) {
        guard let before = settings else { return }
        settings = change.applied(to: before)
        saveProblem = nil
        let previous = saving
        saving = Task {
            await previous?.value
            do {
                let saved = try await session.access { try await APIClient.shared.saveNotifySettings(change, token: $0) }
                settings = saved
            } catch {
                settings = before
                if case FloorTestError.message(let words) = error { saveProblem = words } else {
                    saveProblem = "That didn't save. Check your connection and try again."
                }
            }
        }
    }
}
