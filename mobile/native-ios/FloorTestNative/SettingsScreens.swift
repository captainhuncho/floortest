import SwiftUI
import PhotosUI
import UIKit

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

/// Emails (settings-spec.md, PR 7): the last 20 emails FloorTest sent this person as a receiver, as on the website's
/// "Recent emails to you". Each opens as it went out, plain selectable text only: never HTML or a web view. Sign-in
/// codes and private links arrive already replaced by HIDDEN from the server.
struct EmailsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var emails: [SettingsEmail]?
    @State private var loadFailed = false

    var body: some View {
        List {
            if let emails {
                Section {
                    if emails.isEmpty {
                        Text("None yet. When a track arrives or your storage fills up, the email shows here too.")
                            .font(.subheadline).foregroundStyle(Color.mute).frame(minHeight: 44, alignment: .leading)
                    } else {
                        ForEach(emails) { m in
                            NavigationLink { EmailDetailView(email: m) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: m.subject).font(.body).foregroundStyle(Color.bone).lineLimit(2)
                                    Text(EmailDetailView.when(m.sentAt)).font(.footnote).foregroundStyle(Color.mute).monospacedDigit()
                                }
                                .frame(minHeight: 44, alignment: .leading)
                            }
                        }
                    }
                } footer: {
                    Text("The last 20 we sent. Open one to read it as it went out.").foregroundStyle(Color.faint)
                }
                .listRowBackground(Color.boothCard)
            } else if loadFailed {
                Section {
                    Text("Couldn't load your emails.").foregroundStyle(Color.bone)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                }
                .listRowBackground(Color.boothCard)
            } else {
                Section {
                    ForEach(0..<5, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) }
                }
                .listRowBackground(Color.boothCard)
                .accessibilityLabel("Loading your emails")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Recent emails to you")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { if emails == nil { await load() } }
    }

    private func load() async {
        do {
            emails = try await session.access { try await APIClient.shared.settingsEmails(token: $0) }
            loadFailed = false
        } catch {
            if emails == nil { loadFailed = true }
        }
    }
}

/// One email as it went out. The body is plain text (Text(verbatim:)), selectable, with no tappable links.
struct EmailDetailView: View {
    let email: SettingsEmail
    @EnvironmentObject var session: SessionStore
    @State private var detail: SettingsEmailDetail?
    @State private var failed = false

    /// The day and time it went out, in the person's own locale (the server sends milliseconds).
    static func when(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .shortened)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(verbatim: email.subject).font(.title3.weight(.semibold)).foregroundStyle(Color.bone)
                Text(Self.when(email.sentAt)).font(.footnote).foregroundStyle(Color.mute).monospacedDigit()
                Divider().overlay(Color.boothField)
                if let detail {
                    Text(verbatim: detail.body)
                        .font(.body).foregroundStyle(Color.mute)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else if failed {
                    Text("Couldn't open this email.").foregroundStyle(Color.bone)
                    Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                } else {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(0..<6, id: \.self) { _ in SkeletonBar(height: 12) }
                    }
                    .accessibilityLabel("Loading the email")
                }
            }
            .padding(16)
        }
        .background(Color.boothBlack)
        .navigationTitle("Email")
        .navigationBarTitleDisplayMode(.inline)
        .task { if detail == nil { await load() } }
    }

    private func load() async {
        do {
            detail = try await session.access { try await APIClient.shared.settingsEmail(id: email.id, token: $0) }
            failed = false
        } catch {
            failed = true
        }
    }
}

/// Edit profile (settings-spec.md, PR 8): first name, surname and professional name, as on the website. The profile
/// picture comes in PR 10; the link is changed on the website only. Changing the professional name takes the Verified
/// mark away until it's checked again, so a verified person is asked first. Leaving with changes asks too.
struct EditProfileSheet: View {
    let profile: SettingsProfile
    let saved: (SettingsProfile) -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var first: String
    @State private var last: String
    @State private var name: String
    @State private var saving = false
    @State private var error: String?
    @State private var askingVerified = false
    @State private var askingDiscard = false
    @FocusState private var field: Field?
    @State private var imageUrl: String?
    @State private var pick: PhotosPickerItem?
    @State private var picturing = false
    @State private var askingRemove = false

    private enum Field { case first, last, name }

    init(profile: SettingsProfile, saved: @escaping (SettingsProfile) -> Void) {
        self.profile = profile
        self.saved = saved
        _first = State(initialValue: profile.firstName)
        _last = State(initialValue: profile.lastName)
        _name = State(initialValue: profile.name)
        _imageUrl = State(initialValue: profile.imageUrl)
    }

    private func clean(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var changed: Bool {
        clean(first) != profile.firstName || clean(last) != profile.lastName || clean(name) != profile.name
    }
    private var nameChanged: Bool { clean(name) != profile.name }

    var body: some View {
        NavigationStack {
            Form {
                pictureSection
                Section {
                    nameField("First name", text: $first, max: 60, focus: .first, next: .last)
                    nameField("Surname", text: $last, max: 60, focus: .last, next: .name)
                } footer: {
                    if let error { Text(verbatim: error).foregroundStyle(Color.danger) }
                }
                .listRowBackground(Color.boothCard)
                Section {
                    nameField("Professional name", text: $name, max: 80, focus: .name, next: nil)
                } footer: {
                    if profile.verified {
                        Text("Changing your name removes your Verified mark until we check it again.").foregroundStyle(Color.faint)
                    }
                }
                .listRowBackground(Color.boothCard)
                Section {
                    LabeledContent("Link") {
                        Text(verbatim: "floortest.app/\(profile.handle)").foregroundStyle(Color.mute)
                    }
                    .frame(minHeight: 44)
                } footer: {
                    Text("Your link can only be changed on the website.").foregroundStyle(Color.faint)
                }
                .listRowBackground(Color.boothCard)
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Color.boothBlack)
            .navigationTitle("Edit profile")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if changed { askingDiscard = true } else { dismiss() } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { trySave() }.disabled(!changed || saving)
                }
            }
            .confirmationDialog("Discard your changes?", isPresented: $askingDiscard, titleVisibility: .visible) {
                Button("Discard changes", role: .destructive) { dismiss() }
                Button("Keep editing", role: .cancel) {}
            }
            .alert("Remove your Verified mark?", isPresented: $askingVerified) {
                Button("Save") { Task { await save() } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Changing your name removes your Verified mark until we check it again.")
            }
        }
        .interactiveDismissDisabled(changed || saving)
    }

    // MARK: Profile picture (PR 10)

    /// The picture, Choose profile picture and Remove profile picture. A new one uploads as soon as it's picked; the
    /// old one stays until the server has the new one.
    private var pictureSection: some View {
        Section {
            HStack(spacing: 16) {
                ProfilePictureView(url: APIClient.shared.profilePictureURL(imageUrl), initials: profile.initials, size: 72)
                    .overlay { if picturing { ProgressView().tint(Color.bone) } }
                VStack(alignment: .leading, spacing: 4) {
                    PhotosPicker(selection: $pick, matching: .images, photoLibrary: .shared()) {
                        Text("Choose profile picture").font(.body.weight(.semibold)).foregroundStyle(Color.bone)
                            .frame(minHeight: 44, alignment: .leading)
                    }
                    .disabled(picturing)
                    if imageUrl != nil {
                        Button("Remove profile picture", role: .destructive) { askingRemove = true }
                            .foregroundStyle(Color.danger)
                            .frame(minHeight: 44, alignment: .leading)
                            .buttonStyle(.borderless)
                            .disabled(picturing)
                    }
                }
            }
            .padding(.vertical, 4)
        } footer: {
            Text("Shown on your link. JPG, PNG or WebP, under 8 MB.").foregroundStyle(Color.faint)
        }
        .listRowBackground(Color.boothCard)
        .onChange(of: pick) { item in
            guard let item else { return }
            Task { await upload(item) }
        }
        .confirmationDialog("Remove your profile picture?", isPresented: $askingRemove, titleVisibility: .visible) {
            Button("Remove profile picture", role: .destructive) { Task { await removePicture() } }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func upload(_ item: PhotosPickerItem) async {
        picturing = true
        defer { picturing = false; pick = nil }
        error = nil
        guard let data = try? await item.loadTransferable(type: Data.self), let jpeg = ProfilePictureImage.jpeg(from: data) else {
            error = ProfilePicture.unreadable
            return
        }
        guard jpeg.count < ProfilePicture.maxBytes else { error = ProfilePicture.tooBig; return }
        do {
            let url = try await session.access { try await APIClient.shared.uploadProfilePicture(jpeg: jpeg, token: $0) }
            imageUrl = url
            saved(profile.withImage(url))
        } catch {
            self.error = Settings.failureMessage(error)
        }
    }

    private func removePicture() async {
        picturing = true
        defer { picturing = false }
        error = nil
        do {
            try await session.access { try await APIClient.shared.removeProfilePicture(token: $0) }
            imageUrl = nil
            saved(profile.withImage(nil))
        } catch {
            self.error = Settings.failureMessage(error)
        }
    }

    private func nameField(_ title: String, text: Binding<String>, max: Int, focus: Field, next: Field?) -> some View {
        TextField(title, text: text)
            .font(.system(size: 17))
            .textContentType(focus == .first ? .givenName : focus == .last ? .familyName : .nickname)
            .autocorrectionDisabled()
            .submitLabel(next == nil ? .done : .next)
            .focused($field, equals: focus)
            .onSubmit { if let next { field = next } else { trySave() } }
            .onChange(of: text.wrappedValue) { v in if v.count > max { text.wrappedValue = String(v.prefix(max)) } }
            .frame(minHeight: 44)
            .accessibilityLabel(title)
    }

    private func trySave() {
        guard changed, !saving else { return }
        if clean(first).isEmpty || clean(last).isEmpty {
            error = "Add your first name and surname."
            field = clean(first).isEmpty ? .first : .last
            return
        }
        error = nil
        if profile.verified && nameChanged { askingVerified = true } else { Task { await save() } }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            let result = try await session.access {
                try await APIClient.shared.saveProfileNames(firstName: clean(first), lastName: clean(last), name: clean(name), token: $0)
            }
            saved(result.withImage(imageUrl))
            dismiss()
        } catch {
            self.error = Settings.failureMessage(error)
        }
    }
}

/// The second step of Delete account (settings-spec.md, PR 9): the person types DELETE FLOORTEST themselves (never
/// filled in), and the danger button works only once it matches. The two-step code field shows only after the server
/// asks for it. Any failure says nothing has been deleted.
struct DeleteAccountSheet: View {
    let deleted: () async -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""
    @State private var code = ""
    @State private var needsCode = false
    @State private var working = false
    @State private var error: String?
    @FocusState private var focus: Field?

    private enum Field { case phrase, code }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(DeleteAccount.firstMessage).font(.subheadline).foregroundStyle(Color.mute)
                        .listRowBackground(Color.clear)
                }
                Section {
                    TextField(DeleteAccount.phrase, text: $typed)
                        .font(.system(size: 17, design: .monospaced))
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .focused($focus, equals: .phrase)
                        .submitLabel(.done)
                        .frame(minHeight: 44)
                        .accessibilityLabel("Type DELETE FLOORTEST")
                } header: {
                    Text(DeleteAccount.secondMessage)
                }
                .listRowBackground(Color.boothCard)
                if needsCode {
                    Section {
                        TextField("Two-step code", text: $code)
                            .font(.system(size: 17))
                            .keyboardType(.numberPad)
                            .textContentType(.oneTimeCode)
                            .focused($focus, equals: .code)
                            .frame(minHeight: 44)
                    } header: {
                        Text("Two-step code")
                    }
                    .listRowBackground(Color.boothCard)
                }
                Section {
                    if let error {
                        Text(verbatim: error).font(.footnote).foregroundStyle(Color.danger)
                            .listRowBackground(Color.clear)
                    }
                    Button(role: .destructive) { Task { await delete() } } label: {
                        Text(working ? "Deleting…" : DeleteAccount.button)
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .foregroundStyle(canDelete ? Color.danger : Color.faint)
                    .disabled(!canDelete)
                    .listRowBackground(Color.boothCard)
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Color.boothBlack)
            .navigationTitle(DeleteAccount.secondTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working) }
            }
        }
        .interactiveDismissDisabled(working)
    }

    private var canDelete: Bool {
        DeleteAccount.matches(typed) && !working && (!needsCode || !code.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private func delete() async {
        guard canDelete else { return }
        working = true
        error = nil
        let sentCode = needsCode ? code.trimmingCharacters(in: .whitespaces) : nil
        let phrase = typed
        do {
            try await session.access {
                try await APIClient.shared.deleteAccount(confirm: phrase, code: sentCode, token: $0)
            }
            working = false
            dismiss()
            await deleted()
        } catch FloorTestError.needsCode(let m) {
            working = false
            // The first ask carries no code, so the server's "didn't work" would mislead: show the plain prompt.
            error = sentCode == nil ? DeleteAccount.codePrompt : DeleteAccount.failureMessage(FloorTestError.needsCode(m))
            needsCode = true
            focus = .code
        } catch {
            working = false
            self.error = DeleteAccount.failureMessage(error)
        }
    }
}


/// The round profile picture, or the initials until there is one (or while it loads, or if it can't).
struct ProfilePictureView: View {
    let url: URL?
    let initials: String
    var size: CGFloat = 56
    /// Grows with the person's text size, as the initials circle did.
    @ScaledMetric private var scale: CGFloat = 1

    var body: some View {
        Circle().fill(Color.boothRaised)
            .overlay {
                if let url {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { letters }
                    }
                } else { letters }
            }
            .clipShape(Circle())
            .frame(width: size * scale, height: size * scale)
            .accessibilityHidden(true)
    }

    private var letters: some View { Text(initials).font(.headline).foregroundStyle(Color.bone) }
}

/// Turns a picked photo into the JPEG the server takes: centred square, at most 1600 px, quality 0.85, upright.
enum ProfilePictureImage {
    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let size = image.size
        let crop = ProfilePicture.squareCrop(width: size.width, height: size.height)
        let side = ProfilePicture.outputSide(for: crop.side)
        let scale = side / crop.side
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let square = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            // Drawing the UIImage (not its CGImage) keeps the photo the right way up.
            image.draw(in: CGRect(x: -crop.x * scale, y: -crop.y * scale, width: size.width * scale, height: size.height * scale))
        }
        return square.jpegData(compressionQuality: ProfilePicture.quality)
    }
}

extension SettingsProfile {
    /// The same profile with a new picture path.
    func withImage(_ url: String?) -> SettingsProfile {
        SettingsProfile(firstName: firstName, lastName: lastName, name: name, handle: handle, verified: verified, imageUrl: url)
    }
}
