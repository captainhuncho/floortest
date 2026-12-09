import SwiftUI

/// Notify me (owner, 8 and 9 Dec; DESIGN spec, hub #458): opened by ··· on Notifications, and later by the
/// Notifications row in Settings. Part 1 is one choice per kind of notification, offering only what the server allows
/// for that kind (security is fixed: always by email). Part 2 is the website's email choices: new track emails, the
/// digest hour, quiet hours with the time zone, and the alert and news emails. No Save button: each change shows at
/// once, saves only its own field and redraws from the server's answer; if the server says no, it steps back and says why.
struct NotifyMeView: View {
    @EnvironmentObject var session: SessionStore
    @State private var settings: NotifySettings?
    @State private var problem: String?
    @State private var saveProblem: String?
    /// After a 429 the controls stay off until Retry-After has passed.
    @State private var lockedUntil: Date?
    /// Saves run one after another, so a quick second change can't land before the first.
    @State private var saving: Task<Void, Never>?

    /// Quiet hours when they're first turned on: the website's defaults.
    private static let quietDefault = (start: 23, end: 9)
    /// How long a 429 holds the controls: Retry-After when it's a sane number, else a minute; never over 15 minutes.
    static func holdSeconds(_ retryAfter: Int?) -> Int {
        guard let retryAfter, retryAfter > 0 else { return 60 }
        return min(retryAfter, 900)
    }
    private static let refusedWords = "That choice can't be saved. Pull down to refresh, then try again."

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

    private var locked: Bool { (lockedUntil ?? .distantPast) > .now }

    @ViewBuilder private var content: some View {
        if let settings {
            kindSections(settings)
            emailSections(settings)
                .disabled(locked)
            if let saveProblem {
                Section {
                    Text(verbatim: saveProblem).foregroundStyle(Color.danger)
                        .accessibilityLabel("Not saved. \(saveProblem)")
                }
                .listRowBackground(Color.boothCard)
            }
        } else if problem != nil {
            Section {
                Text("Can't load your notification choices.").foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }
            }
            .listRowBackground(Color.boothCard)
        } else {
            ForEach(0..<6, id: \.self) { _ in
                Section {
                    ForEach(0..<2, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 200, height: 14)
                            .padding(.vertical, 12)
                    }
                }
                .listRowBackground(Color.boothCard)
            }
            .accessibilityHidden(true)
        }
    }

    // MARK: Part 1, a choice per kind

    @ViewBuilder private func kindSections(_ s: NotifySettings) -> some View {
        ForEach(NotifyCatalog.groups(for: s.kindChoices)) { group in
            Section {
                ForEach(group.kinds, id: \.key) { kind in kindRow(kind, s) }
            } header: { Text(group.title) } footer: {
                if group.title == "Tracks" { Text(NotifyCatalog.tracksFooter) }
                if group.kinds.contains(where: { $0.key == "security" }) {
                    Text(verbatim: s.email.map { "Security emails are always on. They go to \($0)." } ?? "Security emails are always on.")
                }
            }
            .listRowBackground(Color.boothCard)
        }
    }

    @ViewBuilder private func kindRow(_ kind: NotifyCatalog.Kind, _ s: NotifySettings) -> some View {
        let options = s.kindChoices[kind.key] ?? []
        let current = s.kinds[kind.key] ?? options.first ?? ""
        if options.count > 1 {
            Picker(selection: Binding(get: { current }, set: { save(NotifyChange(kinds: [kind.key: $0])) })) {
                ForEach(options, id: \.self) { Text(NotifyCatalog.label($0)).tag($0) }
            } label: { twoLines(kind.title, kind.detail) }
            .pickerStyle(.menu)
            .tint(Color.mute)
            .disabled(locked)
        } else {
            LabeledContent {
                Label("Always by email", systemImage: "lock.fill")
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline)
                    .foregroundStyle(Color.faint)
            } label: { twoLines(kind.title, kind.detail) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(kind.title). Always by email. Can't be changed.")
        }
    }

    // MARK: Part 2, email

    @ViewBuilder private func emailSections(_ s: NotifySettings) -> some View {
        Section {
            ForEach(NotifyCatalog.modes, id: \.value) { mode in
                Button { if s.mode != mode.value { save(NotifyChange(mode: mode.value)) } } label: {
                    HStack {
                        twoLines(mode.title, mode.detail)
                        Spacer()
                        if s.mode == mode.value { Image(systemName: "checkmark").foregroundStyle(Color.bone) }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(s.mode == mode.value ? .isSelected : [])
            }
            if NotifyCatalog.showsSendAt(s) {
                hourPicker("Send at", hour: s.digestHour) { NotifyChange(digestHour: $0) }
            }
        } header: { Text("New track emails") } footer: {
            Text("Plays and downloads by email also arrive in this daily email, at this hour, even with No track emails.")
        }
        .listRowBackground(Color.boothCard)

        Section {
            Toggle("Quiet hours", isOn: Binding(get: { s.quietOn }, set: { on in
                save(on ? NotifyChange(quiet: true, quietStart: Self.quietDefault.start, quietEnd: Self.quietDefault.end)
                        : NotifyChange(quiet: false))
            }))
            .toggleStyle(FTSwitchStyle())
            if let start = s.quietStart, let end = s.quietEnd {
                hourPicker("From", hour: start) { NotifyChange(quiet: true, quietStart: $0, quietEnd: end) }
                hourPicker("Until", hour: end) { NotifyChange(quiet: true, quietStart: start, quietEnd: $0) }
            }
            LabeledContent("Time zone") { Text(verbatim: s.tz).foregroundStyle(Color.mute) }
            let here = TimeZone.current.identifier
            if here != s.tz {
                Button("Use this iPhone's time zone (\(here))") { save(NotifyChange(tz: here)) }
            }
        } header: { Text("Quiet hours") } footer: {
            Text("Anything that arrives is sent as one email when quiet hours end.")
        }
        .listRowBackground(Color.boothCard)

        Section {
            emailToggle("Storage warning", detail: "At 80% full, when your link pauses, and a week before tracks are auto-deleted", on: s.alerts) { NotifyChange(alerts: $0) }
            emailToggle("Newsletter", detail: "Product news and tips. No more than once a month", on: s.product) { NotifyChange(product: $0) }
            emailToggle("Offers and promotions", detail: "Discounts, plan offers and partner events from FloorTest", on: s.marketing) { NotifyChange(marketing: $0) }
        } header: { Text("Alerts and news") } footer: {
            if let email = s.email { Text(verbatim: "Emails go to \(email).") }
        }
        .listRowBackground(Color.boothCard)
    }

    private func twoLines(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).foregroundStyle(Color.bone)
            if !detail.isEmpty { Text(detail).font(.footnote).foregroundStyle(Color.mute) }
        }
    }

    /// A menu of whole hours: one pick is one save.
    private func hourPicker(_ title: String, hour: Int, change: @escaping (Int) -> NotifyChange) -> some View {
        Picker(title, selection: Binding(get: { hour }, set: { save(change($0)) })) {
            ForEach(0..<24, id: \.self) { Text(NotifyCatalog.hourLabel($0)).tag($0) }
        }
        .pickerStyle(.menu)
        .tint(Color.mute)
    }

    private func emailToggle(_ title: String, detail: String, on: Bool, change: @escaping (Bool) -> NotifyChange) -> some View {
        Toggle(isOn: Binding(get: { on }, set: { save(change($0)) })) { twoLines(title, detail) }
            .toggleStyle(FTSwitchStyle())
    }

    // MARK: Loading and saving

    private func load() async {
        do {
            settings = try await session.access { try await APIClient.shared.notifySettings(token: $0) }
            problem = nil
        } catch {
            // Choices already showing stay; only an empty screen shows the load failure. No guessed values.
            guard settings == nil else { return }
            problem = error.localizedDescription
        }
    }

    /// Shows the change at once, then saves it and redraws from the answer. On failure the page goes back to the last
    /// saved choices and says why; a refused value reloads from the server, a 429 holds the controls until it may retry.
    private func save(_ change: NotifyChange) {
        guard let before = settings, !locked else { return }
        settings = change.applied(to: before)
        saveProblem = nil
        let previous = saving
        saving = Task {
            await previous?.value
            do {
                settings = try await session.access { try await APIClient.shared.saveNotifySettings(change, token: $0) }
            } catch FloorTestError.refused(let status, let words, let retryAfter) {
                settings = before
                if status == 429 {
                    saveProblem = words
                    let hold = Self.holdSeconds(retryAfter)
                    lockedUntil = Date.now.addingTimeInterval(TimeInterval(hold))
                    // Nothing else redraws the page when the hold ends, so clear it then and the controls come back.
                    Task {
                        try? await Task.sleep(for: .seconds(hold))
                        lockedUntil = nil
                        saveProblem = nil
                    }
                } else {
                    saveProblem = Self.refusedWords
                    await load()
                }
            } catch {
                settings = before
                if case FloorTestError.message(let words) = error { saveProblem = words } else {
                    saveProblem = "That didn't save. Check your connection and try again."
                }
            }
        }
    }
}
