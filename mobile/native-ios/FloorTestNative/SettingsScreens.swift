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
