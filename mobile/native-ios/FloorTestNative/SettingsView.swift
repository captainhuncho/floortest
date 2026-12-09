import SwiftUI

/// Settings, top right on every tab (settings-spec.md, PR 3 of 10): the profile card, the settings rows in the owner's
/// order, Privacy and Terms, and Sign out for this iPhone. Rows whose screens aren't built yet open the plain
/// "not in the app yet" page, never a dead button. Delete account joins the Account section with its own flow (PR 9).
struct SettingsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Picture width (56, scaled) plus its 14 pt gap, so "Edit profile" starts under the name.
    @ScaledMetric private var editIndent: CGFloat = 70
    @State private var askingToSignOut = false
    @State private var profile: SettingsProfile?
    @State private var loadFailed = false
    @State private var receiving: SettingsReceiving?
    @State private var pauseSheet = false
    @State private var toast: SettingsToast?
    @State private var editingProfile = false
    @State private var askingToDelete = false
    @State private var deleting = false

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
            case .notifications: "In the app and by email"
            case .emails: "Recent emails to you"
            case .receiving: "Blocked senders and desk rules"
            }
        }
    }

    var body: some View {
        List {
            Section {
                profileCard
                if profile != nil {
                    // Lines up under the name and reads like the other rows (owner, 9 Dec: it looked misplaced).
                    Button { editingProfile = true } label: {
                        HStack {
                            Text("Edit profile").font(.body).foregroundStyle(Color.bone)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
                                .foregroundStyle(Color.mute).accessibilityHidden(true)
                        }
                        .frame(minHeight: 44)
                        .padding(.leading, typeSize.isAccessibilitySize ? 0 : editIndent)
                    }
                    .listRowBackground(Color.boothCard)
                }
            }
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
                // Delete account, its own danger row just above Sign out (owner, "apply all").
                Button(role: .destructive) { askingToDelete = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "trash").frame(width: 28, height: 28)
                        Text("Delete account").font(.body)
                    }
                    .foregroundStyle(Color.danger)
                    .frame(minHeight: 44)
                }
                .accessibilityHint("Asks twice before anything is deleted")
                .listRowBackground(Color.boothCard)
                .confirmationDialog(DeleteAccount.firstTitle, isPresented: $askingToDelete, titleVisibility: .visible) {
                    Button("Continue", role: .destructive) { deleting = true }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(DeleteAccount.firstMessage)
                }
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
        .sheet(isPresented: $deleting) {
            DeleteAccountSheet {
                // The music stops first, then the sign-in is forgotten here; the server already ended it everywhere.
                player.stop()
                await session.accountDeleted()
            }
        }
        .sheet(isPresented: $editingProfile) {
            if let profile {
                EditProfileSheet(profile: profile) { saved in
                    self.profile = saved
                    toast = SettingsToast(text: "Profile saved")
                }
            }
        }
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
        case .notifications: NotifyMeView()
        case .receiving: ReceivingView()
        case .emails: EmailsView()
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

    /// The card itself only shows; "Edit profile" below it opens the sheet.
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
                            // A plain row, not Label: inside a List, Label spaces its icon like a row icon.
                            HStack(spacing: 4) {
                                CuePointMark(size: 16).accessibilityHidden(true)
                                Text("Verified")
                            }
                            .font(.footnote).foregroundStyle(Color.mute)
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
        .padding(.top, 10)
        .frame(minHeight: 66)
        // The card and Edit profile read as one block: no divider between them.
        .listRowSeparator(.hidden, edges: .bottom)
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
