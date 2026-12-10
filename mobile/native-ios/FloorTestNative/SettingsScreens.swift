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

/// Receiving (settings-spec.md, PR 6): what happens when a callout closes, and the blocked senders. Words match the
/// website's Receiving page. Unblock shows at once and comes back if the server says no; a sender that's already gone
/// (404) simply leaves the list. Blocking stays where the sender is in view, on the website for now.
struct ReceivingView: View {
    @EnvironmentObject var session: SessionStore
    @State private var receiving: SettingsReceiving?
    @State private var loadFailed = false
    @State private var toast: SettingsToast?
    @State private var latest = 0

    var body: some View {
        List {
            if let r = receiving {
                Section {
                    Toggle(isOn: Binding(get: { r.rerouteClosed }, set: { setReroute($0) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Move my link to the next open collection").font(.body).foregroundStyle(Color.bone)
                            Text(r.rerouteClosed
                                 ? "When the collection your link sends to passes its closing date, your link moves to your newest open collection overnight. We email you when it does."
                                 : "When the collection your link sends to passes its closing date, your link stops taking music until you choose another collection.")
                                .font(.footnote).foregroundStyle(Color.mute)
                        }
                    }
                    .toggleStyle(SettingsSwitchStyle())
                } header: { Eyebrow("When a callout closes") }
                .listRowBackground(Color.boothCard)

                Section {
                    if r.blocked.isEmpty {
                        Text("Nobody is blocked. Blocking is on the website for now.")
                            .font(.subheadline).foregroundStyle(Color.mute).frame(minHeight: 44, alignment: .leading)
                    } else {
                        ForEach(r.blocked) { s in blockedRow(s) }
                    }
                } header: { Eyebrow("Blocked senders") } footer: {
                    if !r.blocked.isEmpty {
                        Text("They can't send to your link. Unblock to let them back in.").foregroundStyle(Color.faint)
                    }
                }
                .listRowBackground(Color.boothCard)
            } else if loadFailed {
                Section {
                    Text("Couldn't load your settings.").foregroundStyle(Color.bone)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                }
                .listRowBackground(Color.boothCard)
            } else {
                Section {
                    ForEach(0..<3, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                }
                .listRowBackground(Color.boothCard)
                .accessibilityLabel("Loading your receiving settings")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Receiving")
        .refreshable { await load() }
        .task { if receiving == nil { await load() } }
        .settingsToast($toast)
    }

    private func blockedRow(_ s: BlockedSender) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.name).font(.body).foregroundStyle(Color.bone).lineLimit(1)
                Text("Blocked \(Date(timeIntervalSince1970: s.blockedAt / 1000).formatted(date: .abbreviated, time: .omitted))")
                    .font(.footnote).foregroundStyle(Color.mute)
            }
            Spacer(minLength: 8)
            Button("Unblock") { unblock(s) }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.bone)
                .frame(minWidth: 44, minHeight: 44)
                .buttonStyle(.borderless)
                .accessibilityLabel("Unblock \(s.name)")
        }
    }

    private func setReroute(_ on: Bool) {
        guard let before = receiving else { return }
        latest += 1
        let mine = latest
        receiving?.rerouteClosed = on
        Task {
            do {
                let saved = try await session.access { try await APIClient.shared.saveRerouteClosed(on, token: $0) }
                if mine == latest { receiving = saved }
            } catch {
                if mine == latest { receiving?.rerouteClosed = before.rerouteClosed }
                toast = SettingsToast(text: Settings.failureMessage(error), isError: true)
            }
        }
    }

    private func unblock(_ s: BlockedSender) {
        guard let index = receiving?.blocked.firstIndex(of: s) else { return }
        receiving?.blocked.remove(at: index)
        Task {
            do {
                try await session.access { try await APIClient.shared.unblock(senderID: s.id, token: $0) }
                toast = SettingsToast(text: "Unblocked \(s.name)")
            } catch FloorTestError.message("Not found.") {
                // Already gone on the server: it stays off the list.
            } catch {
                if var r = receiving, !r.blocked.contains(s) {
                    r.blocked.insert(s, at: min(index, r.blocked.count))
                    receiving = r
                }
                toast = SettingsToast(text: Settings.failureMessage(error), isError: true)
            }
        }
    }

    private func load() async {
        do {
            receiving = try await session.access { try await APIClient.shared.settingsReceiving(token: $0) }
            loadFailed = false
        } catch {
            if receiving == nil { loadFailed = true }
        }
    }
}

// MARK: Sign-in and security, Phase A (board #470): devices and sign-in alerts

/// Settings → Account → Sign-in and security. Phase A shows only Devices and the Sign-in alerts switch; email,
/// password, two-step and passkeys come in Phase B. The words are spec v3's, approved by the owner.
struct SignInSecurityView: View {
    @EnvironmentObject var session: SessionStore
    @State private var overview: SecurityOverview?
    @State private var loadError: String?
    @State private var offline = false
    @State private var showAll = false
    @State private var toast: SettingsToast?
    @State private var askingDevice: SecurityDevice?
    @State private var askingOthers = false
    @State private var confirming: Confirm?
    @State private var working = false
    @State private var alertsOn = false

    private enum Confirm: Identifiable {
        case signOutOthers, alertsOff
        var id: Self { self }
    }

    var body: some View {
        List {
            if offline {
                Text(SecurityScreen.offline).font(.footnote).foregroundStyle(Color.mute)
                    .listRowBackground(Color.clear)
            }
            if let overview {
                devicesSection(overview)
                alertsSection
            } else if let loadError {
                Section {
                    Text(loadError).foregroundStyle(Color.bone).frame(minHeight: 44, alignment: .leading)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                }
                .listRowBackground(Color.boothCard)
            } else {
                Section {
                    ForEach(0..<3, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                }
                .listRowBackground(Color.boothCard)
                Section { SkeletonBar(height: 14).frame(minHeight: 44) }.listRowBackground(Color.boothCard)
                    .accessibilityLabel("Loading sign-in and security")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(SecurityScreen.title)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { if overview == nil { await load() } }
        .settingsToast($toast)
        .confirmationDialog(askingDevice.map { "Sign out \($0.device)" } ?? "", isPresented: Binding(
            get: { askingDevice != nil }, set: { if !$0 { askingDevice = nil } }), titleVisibility: .hidden) {
            if let d = askingDevice {
                Button("Sign out \(d.device)", role: .destructive) { Task { await signOut(d) } }
            }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog(SecurityScreen.signOutOthersTitle, isPresented: $askingOthers, titleVisibility: .visible) {
            Button(SecurityScreen.signOutOthers, role: .destructive) { confirming = .signOutOthers }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(SecurityScreen.signOutOthersMessage)
        }
        .sheet(item: $confirming, onDismiss: { alertsOn = overview?.signinAlerts ?? alertsOn }) { which in
            ConfirmItsYouSheet(
                title: which == .alertsOff ? SecurityScreen.alertsOffTitle : SecurityScreen.confirmTitle,
                button: which == .alertsOff ? SecurityScreen.alertsOffButton : "Continue",
                twoStep: overview?.twoFactor ?? false
            ) { password, code in
                which == .alertsOff ? await alertsOff(password: password, code: code)
                                    : await signOutOthers(password: password, code: code)
            }
        }
    }

    // MARK: Sections

    private func devicesSection(_ o: SecurityOverview) -> some View {
        let devices = SecurityScreen.ordered(o.devices)
        let shown = showAll ? devices : Array(devices.prefix(SecurityScreen.shownDevices))
        let others = devices.contains { !$0.current }
        return Section {
            ForEach(shown) { d in deviceRow(d) }
            if !showAll && devices.count > SecurityScreen.shownDevices {
                Button("Show all \(devices.count)") { showAll = true }
                    .foregroundStyle(Color.bone).frame(minHeight: 44)
                    .listRowBackground(Color.boothCard)
            }
            if others {
                Button(SecurityScreen.signOutOthers, role: .destructive) { askingOthers = true }
                    .foregroundStyle(Color.danger).frame(minHeight: 44)
                    .disabled(working || offline)
                    .listRowBackground(Color.boothCard)
            }
        } header: {
            Text("Devices")
        } footer: {
            if !others { Text(SecurityScreen.onlyHere).foregroundStyle(Color.faint) }
        }
    }

    @ViewBuilder private func deviceRow(_ d: SecurityDevice) -> some View {
        let label = HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: d.device).font(.body).foregroundStyle(Color.bone).lineLimit(1).truncationMode(.middle)
                Text(SecurityScreen.detail(d)).font(.footnote).foregroundStyle(Color.mute)
            }
            Spacer(minLength: 8)
            if d.current { Text("This iPhone").font(.footnote).foregroundStyle(Color.mute) }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)

        if d.current {
            label.listRowBackground(Color.boothCard)
        } else {
            Button { askingDevice = d } label: { label.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .disabled(working || offline)
                .accessibilityHint("Offers to sign out this device")
                .swipeActions(edge: .trailing) {
                    Button("Sign out", role: .destructive) { Task { await signOut(d) } }
                }
                .listRowBackground(Color.boothCard)
        }
    }

    private var alertsSection: some View {
        Section {
            Toggle(isOn: Binding(get: { alertsOn }, set: { on in
                alertsOn = on
                if on { Task { await alertsOnNow() } } else { confirming = .alertsOff }
            })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(SecurityScreen.alertsTitle).font(.body).foregroundStyle(Color.bone)
                    Text(SecurityScreen.alertsSub).font(.footnote).foregroundStyle(Color.mute)
                }
            }
            .toggleStyle(FTSwitchStyle())
            .disabled(working || offline)
            .frame(minHeight: 44)
        }
        .listRowBackground(Color.boothCard)
    }

    // MARK: Actions

    private func load() async {
        do {
            let o = try await session.access { try await APIClient.shared.securityOverview(token: $0) }
            overview = o
            alertsOn = o.signinAlerts
            loadError = nil
            offline = false
        } catch is URLError {
            offline = overview != nil
            if overview == nil { loadError = SecurityScreen.loadFailed }
        } catch FloorTestError.message(let m) {
            if overview == nil { loadError = m }
        } catch {
            if overview == nil { loadError = SecurityScreen.loadFailed }
        }
    }

    private func signOut(_ d: SecurityDevice) async {
        working = true
        defer { working = false }
        do {
            try await session.access { try await APIClient.shared.signOutDevice(id: d.id, token: $0) }
            toast = SettingsToast(text: SecurityScreen.signedOutOne(d.device))
        } catch {
            toast = SettingsToast(text: failure(error, twoStep: false), isError: true)
        }
        await load() // after any sign-out, and on a 404, the list is read again
    }

    /// The sheet's work: nil closes it, a message stays in it.
    private func signOutOthers(password: String, code: String?) async -> String? {
        working = true
        defer { working = false }
        do {
            let n = try await session.signOutOtherDevices(password: password, code: code)
            toast = SettingsToast(text: SecurityScreen.signedOutOthers(n))
            await load()
            return nil
        } catch {
            return failure(error, twoStep: overview?.twoFactor ?? false, stepUp: true)
        }
    }

    private func alertsOff(password: String, code: String?) async -> String? {
        working = true
        defer { working = false }
        do {
            try await session.access { try await APIClient.shared.setSigninAlerts(false, password: password, code: code, token: $0) }
            toast = SettingsToast(text: "Sign-in alerts off")
            await load()
            return nil
        } catch {
            return failure(error, twoStep: overview?.twoFactor ?? false, stepUp: true)
        }
    }

    private func alertsOnNow() async {
        working = true
        defer { working = false }
        do {
            try await session.access { try await APIClient.shared.setSigninAlerts(true, password: nil, code: nil, token: $0) }
            toast = SettingsToast(text: "Sign-in alerts on")
        } catch {
            toast = SettingsToast(text: failure(error, twoStep: false), isError: true)
        }
        await load()
    }

    private func failure(_ error: Error, twoStep: Bool, stepUp: Bool = false) -> String {
        switch error {
        case FloorTestError.refused(status: 429, _, let wait): return SecurityScreen.tooMany(retryAfter: wait)
        case FloorTestError.refused(_, let m, _): return m
        case FloorTestError.message(let m): return stepUp ? SecurityScreen.confirmFailure(m, twoStep: twoStep) : m
        case is URLError: offline = true; return SecurityScreen.offline
        default: return error.localizedDescription
        }
    }
}

/// "First, confirm it's you.": the password, and the two-step code when two-step is on. The work answers nil to close
/// the sheet or the words to show in it; the button is off while it works, so it can't be sent twice.
private struct ConfirmItsYouSheet: View {
    let title: String
    let button: String
    let twoStep: Bool
    let submit: (String, String?) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var code = ""
    @State private var working = false
    @State private var error: String?
    @FocusState private var field: Int?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Password", text: $password)
                        .textContentType(.password)
                        .submitLabel(twoStep ? .next : .done)
                        .focused($field, equals: 0)
                        .onSubmit { if twoStep { field = 1 } else { go() } }
                        .frame(minHeight: 44)
                    if twoStep {
                        TextField("Two-step code", text: $code)
                            .textContentType(.oneTimeCode)
                            .keyboardType(.numberPad)
                            .focused($field, equals: 1)
                            .frame(minHeight: 44)
                    }
                } footer: {
                    if let error {
                        Text(verbatim: error).foregroundStyle(Color.danger)
                            .onAppear { UIAccessibility.post(notification: .announcement, argument: error) }
                    }
                }
                .listRowBackground(Color.boothCard)
                Section {
                    Button(working ? "Checking…" : button) { go() }
                        .foregroundStyle(Color.bone)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .disabled(working || password.isEmpty || (twoStep && code.isEmpty))
                }
                .listRowBackground(Color.boothCard)
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working) }
            }
            .onAppear { field = 0 }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(working)
    }

    private func go() {
        guard !working, !password.isEmpty, !twoStep || !code.isEmpty else { return }
        working = true
        Task {
            let problem = await submit(password, twoStep ? code : nil)
            working = false
            if let problem { error = problem; code = "" } else { dismiss() }
        }
    }
}
