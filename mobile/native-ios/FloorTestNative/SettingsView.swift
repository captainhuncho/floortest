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
    @State private var editingProfile = false
    @AppStorage(AppTheme.storageKey) private var theme = AppTheme.system.rawValue
    @State private var askingToDelete = false
    @State private var deleting = false
    @State private var switchingDesk = false
    /// Kept tracks still to mark; nil hides the Played out row (no tool on this desk, or not the owner or an admin).
    @State private var playedOutCount: Int?

    /// Rows that open their own screen. Emails was taken out (owner, 10 Dec).
    private enum Row: String, CaseIterable, Identifiable {
        case notifications, receiving
        var id: Self { self }
        var title: String {
            switch self {
            case .notifications: "Notifications"
            case .receiving: "Receiving"
            }
        }
        var icon: String {
            switch self {
            case .notifications: "bell"
            case .receiving: "tray.and.arrow.down"
            }
        }
        var sub: String {
            switch self {
            case .notifications: "In the app and by email"
            case .receiving: "Blocked senders and desk rules"
            }
        }
    }

    var body: some View {
        List {
            Section {
                profileCard
            }
            // Switch desk (board #472): only for people on a team; everyone else never sees it.
            if session.desks.count > 1 {
                Section {
                    Button { switchingDesk = true } label: {
                        rowLabel(DeskWords.switchDesk, icon: "arrow.left.arrow.right",
                                 sub: session.currentDesk.flatMap { session.onTeamDesk ? DeskWords.deskName($0.name) : nil } ?? DeskWords.ownDesk)
                    }
                    .listRowBackground(Color.boothCard)
                    .sheet(isPresented: $switchingDesk) {
                        SwitchDeskSheet { toast = SettingsToast(text: $0) }.environmentObject(session)
                    }
                }
            }
            Section {
                ForEach(Row.allCases) { row in
                    NavigationLink { destination(row) } label: {
                        rowLabel(row.title, icon: row.icon, sub: row.sub)
                    }
                    .listRowBackground(Color.boothCard)
                }
                if let playedOutCount {
                    NavigationLink { PlayedOutView { self.playedOutCount = $0 } } label: {
                        rowLabel(PlayedOut.row, icon: "music.note.list", sub: PlayedOut.rowSub(playedOutCount))
                    }
                    .listRowBackground(Color.boothCard)
                }
                if let receiving { pauseRow(receiving) }
                themeRow
            }
            Section {
                webRow("Contact us", icon: "envelope", url: APIClient.shared.websiteURL(.contact))
                webRow("Trust & security", icon: "shield", url: APIClient.shared.websiteURL(.trust))
                linkRow("Instagram", icon: "camera", sub: nil, url: Instagram.url,
                        hint: "Opens FloorTest on Instagram")
            } header: { Eyebrow("Help") }
            Section {
                webRow("Terms", icon: "doc.text", url: APIClient.shared.websiteURL(.terms))
                webRow("Privacy Policy", icon: "hand.raised", url: APIClient.shared.websiteURL(.privacy))
            } header: { Eyebrow("Legal") }
            Section {
                NavigationLink { SignInSecurityView() } label: {
                    rowLabel(SecurityScreen.title, icon: "lock", sub: SecurityScreen.rowSub)
                }
                .listRowBackground(Color.boothCard)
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

    /// Tapping the card opens Edit profile; its third line says so (owner, 9 Dec: Edit profile in place of the Verified line).
    @ViewBuilder private var profileCard: some View {
        Group {
            if let profile {
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
                    : AnyLayout(HStackLayout(spacing: 14))
                Button { editingProfile = true } label: {
                    layout {
                        ProfilePictureView(url: APIClient.shared.profilePictureURL(profile.imageUrl), initials: profile.initials)
                        VStack(alignment: .leading, spacing: 3) {
                            // The mark sits beside the name, as on the website's link page (owner, 9 Dec).
                            HStack(spacing: 6) {
                                Text(profile.displayName).font(.headline).foregroundStyle(Color.bone)
                                if profile.verified { CuePointMark(size: 16) }
                            }
                            Text("floortest.app/\(profile.handle)").font(.footnote).foregroundStyle(Color.mute)
                            Text("Edit profile").font(.footnote.weight(.semibold)).foregroundStyle(Color.bone)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
                            .foregroundStyle(Color.mute).accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel([profile.displayName, profile.handle, profile.verified ? "verified" : nil]
                    .compactMap { $0 }.joined(separator: ", "))
                .accessibilityHint("Edit profile")
                .accessibilityAddTraits(.isButton)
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
        linkRow(title, icon: icon, sub: nil, url: url, hint: "Opens on the FloorTest website")
    }

    private func linkRow(_ title: String, icon: String, sub: String?, url: URL, hint: String) -> some View {
        Button { openURL(url) } label: {
            HStack {
                rowLabel(title, icon: icon, sub: sub)
                Spacer()
                Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Color.mute).accessibilityHidden(true)
            }
        }
        .accessibilityHint(hint)
        .listRowBackground(Color.boothCard)
    }

    /// Theme (owner, 10 Dec, as on the website): Night, Day or System, kept on this iPhone.
    /// On a narrow phone or with large text the three choices move under the word, full width, so "Theme" never breaks.
    private var themeRow: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                themeLabel
                Spacer(minLength: 12)
                themePicker.fixedSize()
            }
            VStack(alignment: .leading, spacing: 8) {
                themeLabel
                themePicker
            }
            .padding(.vertical, 6)
        }
        .frame(minHeight: 44)
        .listRowBackground(Color.boothCard)
    }

    private var themeLabel: some View {
        HStack(spacing: 12) {
            Image(systemName: "moon").frame(width: 28, height: 28).foregroundStyle(Color.bone).accessibilityHidden(true)
            Text("Theme").font(.body).foregroundStyle(Color.bone).lineLimit(1).fixedSize()
        }
    }

    /// A small three-way switch, as on the website: the chosen one in lime on a raised pill. Small type so it sits on
    /// the Theme line even on a small phone.
    private var themePicker: some View {
        HStack(spacing: 2) {
            ForEach(AppTheme.allCases) { choice in
                let on = AppTheme.from(theme) == choice
                Button { if !on { UISelectionFeedbackGenerator().selectionChanged() }; theme = choice.rawValue } label: {
                    Text(choice.title)
                        .font(.footnote.weight(on ? .semibold : .regular))
                        .foregroundStyle(on ? Color.cueLimeText : Color.mute)
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .frame(minHeight: 44) // the tap is 44 pt tall; the pill drawn inside it is 36
                        .background {
                            RoundedRectangle(cornerRadius: 8).fill(on ? Color.boothRaised : Color.clear).padding(.vertical, 4)
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(choice.title)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
        }
        .padding(.horizontal, 4)
        .background(RoundedRectangle(cornerRadius: 12).stroke(Color.boothLine))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Theme")
    }

    private func load() async {
        async let p = try? session.access { try await APIClient.shared.settingsProfile(token: $0) }
        async let r = try? session.access { try await APIClient.shared.settingsReceiving(token: $0) }
        async let o = try? session.access { try await APIClient.shared.playedOutList(token: $0) }
        let (newProfile, newReceiving, playedOut) = await (p, r, o)
        if let newProfile { profile = newProfile }
        if let newReceiving { receiving = newReceiving }
        if let playedOut { playedOutCount = playedOut.tracks.count }
        loadFailed = profile == nil
    }
}
