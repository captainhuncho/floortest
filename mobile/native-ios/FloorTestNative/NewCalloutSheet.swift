import SwiftUI

/// The owner's New callout sheet (mock S1-create, board #366): the name and where new tracks go, when it stops, the
/// brief senders read, the genres they can pick and private sharing. Create makes the callout, then saves the rest as
/// the website's settings form does. Stop at and sharing show only when the server says this person may use them.
struct NewCalloutSheet: View {
    let abilities: CalloutAbilities
    let onMade: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var draft = CalloutDraft(name: "")
    @State private var saving = false
    @State private var problem: String?
    /// Set once the callout exists but its settings didn't save, so a retry only saves them.
    @State private var madeID: Int?
    /// The optional cover, as a JPEG; uploaded after the settings save.
    @State private var cover: Data?
    /// Set once the settings saved, so a retry after a failed cover upload only uploads the cover.
    @State private var settingsSaved = false
    /// The field being typed in, so Done can sit in the top bar while the keyboard is up.
    private enum Field: Hashable { case name, stopAt, wanted, bpmMin, bpmMax, vibe }
    @FocusState private var field: Field?

    struct CalloutAbilities: Equatable {
        var canStopAt = false
        var canShare = false
        var genres: GenreChoice?
    }

    /// Chip width grows with the person's text size, so large type gets fewer, wider chips instead of cut-off names.
    @ScaledMetric(relativeTo: .subheadline) private var chipMinWidth: CGFloat = 104

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name, e.g. Villagers callout", text: $draft.name)
                        .font(.body)
                        .focused($field, equals: .name)
                        .submitLabel(.next)
                        .onChange(of: draft.name) { new in
                            if new.count > NewCollectionName.maxLength { draft.name = String(new.prefix(NewCollectionName.maxLength)) }
                        }
                        .accessibilityLabel("Callout name")
                    Toggle("Send new tracks here now", isOn: $draft.receiving).toggleStyle(FTSwitchStyle())
                }

                Section {
                    closesRow
                    if abilities.canStopAt {
                        numberRow("Stop at", placeholder: "No limit", text: $draft.stopAt, label: "Stop at, number of tracks", focus: .stopAt)
                    }
                } header: {
                    Text("When it stops")
                } footer: {
                    Text(abilities.canStopAt ? "Leave both empty to keep it open." : "Leave it empty to keep it open.")
                }

                Section("Brief for senders") {
                    textRow("Wanted line", placeholder: "Defaults to your genres", text: $draft.wanted, max: CalloutDraft.wantedMax, focus: .wanted)
                    HStack {
                        Text("BPM")
                        Spacer()
                        bpmField("120", text: $draft.bpmMin, label: "Lowest BPM", focus: .bpmMin)
                        Text("–").foregroundStyle(Color.mute)
                        bpmField("128", text: $draft.bpmMax, label: "Highest BPM", focus: .bpmMax)
                    }
                    textRow("Vibe note", placeholder: "Optional", text: $draft.vibe, max: CalloutDraft.vibeMax, focus: .vibe)
                }

                if let choice = abilities.genres, !choice.suggested.isEmpty {
                    Section {
                        genreChips(choice)
                    } header: {
                        Text("Genres senders can choose")
                    } footer: {
                        Text("Up to \(choice.max).")
                    }
                }

                Section("Cover") {
                    CoverPickRow(jpeg: $cover)
                }

                if abilities.canShare {
                    Section {
                        Toggle("Let me share tracks privately", isOn: $draft.sharePrivately).toggleStyle(FTSwitchStyle())
                    }
                }

                Section {
                    if let problem {
                        Text(problem).foregroundStyle(Color.danger)
                    }
                    Button { Task { await save() } } label: {
                        HStack {
                            Spacer()
                            if saving { ProgressView() } else { Text(madeID == nil ? "Create callout" : settingsSaved ? "Upload cover" : "Save settings").fontWeight(.semibold) }
                            Spacer()
                        }
                        .frame(minHeight: 44)
                    }
                    .buttonStyle(FloorButtonStyle(prominent: true))
                    .disabled(saving || NewCollectionName.valid(draft.name) == nil)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            // Scrolling down puts the keyboard away, and so does Done in the top bar (the number pads have no return
            // key). Done sits up there, not above the keyboard, so it never covers a field.
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("New callout")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(madeID == nil ? "Cancel" : "Done") { madeID == nil ? dismiss() : onMade() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if field != nil { Button("Done") { field = nil }.fontWeight(.semibold) }
                }
            }
        }
        .onAppear { field = .name }
    }

    // MARK: Rows

    /// No closing day until one is picked; then a date picker and a way back to "Never".
    @ViewBuilder private var closesRow: some View {
        if let day = draft.closesOn {
            DatePicker("Closes after", selection: Binding(get: { day }, set: { draft.closesOn = $0 }),
                       in: Calendar.current.startOfDay(for: .now)..., displayedComponents: .date)
            Button("Keep it open, no closing day", role: .destructive) { draft.closesOn = nil }
                .frame(minHeight: 44)
        } else {
            Button {
                draft.closesOn = Calendar.current.date(byAdding: .day, value: 7, to: .now)
            } label: {
                HStack {
                    Text("Closes after").foregroundStyle(Color.bone)
                    Spacer()
                    Text("Never").foregroundStyle(Color.mute)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Closes after, never")
            .accessibilityHint("Adds a closing day")
        }
    }

    private func textRow(_ title: String, placeholder: String, text: Binding<String>, max: Int, focus: Field) -> some View {
        HStack {
            Text(title)
            TextField(placeholder, text: text)
                .focused($field, equals: focus)
                .font(.body)
                .multilineTextAlignment(.trailing)
                .onChange(of: text.wrappedValue) { new in
                    if new.count > max { text.wrappedValue = String(new.prefix(max)) }
                }
                .accessibilityLabel(title)
        }
        .frame(minHeight: 44)
    }

    private func numberRow(_ title: String, placeholder: String, text: Binding<String>, label: String, focus: Field) -> some View {
        HStack {
            Text(title)
            TextField(placeholder, text: text)
                .focused($field, equals: focus)
                .font(.body)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.trailing)
                .accessibilityLabel(label)
        }
        .frame(minHeight: 44)
    }

    private func bpmField(_ placeholder: String, text: Binding<String>, label: String, focus: Field) -> some View {
        TextField(placeholder, text: text)
                .focused($field, equals: focus)
            .font(.body)
            .keyboardType(.numberPad)
            .multilineTextAlignment(.center)
            .frame(width: 56, height: 44)
            .accessibilityLabel(label)
    }

    private func genreChips(_ choice: GenreChoice) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: chipMinWidth), spacing: 8)], alignment: .leading, spacing: 8) {
            ForEach(choice.suggested, id: \.self) { genre in
                let on = draft.genres.contains(genre)
                Button { draft.toggle(genre: genre, max: choice.max) } label: {
                    // Long names wrap to a second line rather than being cut off; the Field edge keeps an unpicked
                    // chip visible against the row at night.
                    Text(genre)
                        .font(.subheadline)
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .foregroundStyle(on ? Color.onPrimary : Color.bone)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(on ? Color.primary : Color.clear))
                        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Color.boothField, lineWidth: on ? 0 : 1))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.vertical, 4)
    }

    // MARK: Save

    private func save() async {
        guard !saving else { return }
        if let p = draft.problem { problem = p; return }
        saving = true
        defer { saving = false }
        let tz = CalloutDraft.browserOffset(.current)
        do {
            let id: Int
            if let madeID { id = madeID } else {
                id = try await session.access {
                    try await APIClient.shared.createCallout(name: NewCollectionName.valid(draft.name) ?? "", receiving: draft.receiving, token: $0)
                }.id
                madeID = id
            }
            if !settingsSaved {
                let settings = draft.settings(tzOffsetMinutes: tz)
                _ = try await session.access { try await APIClient.shared.updateCallout(id: id, settings: settings, token: $0) }
                settingsSaved = true
            }
            if let cover {
                _ = try await session.access { try await APIClient.shared.setCover(.callout, id: id, jpeg: cover, token: $0) }
            }
            onMade()
        } catch {
            problem = madeID == nil
                ? error.localizedDescription
                : settingsSaved
                    ? "The callout is made, but its cover didn't upload: \(error.localizedDescription)"
                    : "The callout is made, but its settings didn't save: \(error.localizedDescription)"
        }
    }
}
