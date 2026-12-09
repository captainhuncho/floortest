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
