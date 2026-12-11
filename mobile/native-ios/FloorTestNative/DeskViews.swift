import SwiftUI

/// Switch desk (board #472, spec v3, owner "Words ok" 10 Dec): the switcher sheet, the desk line shown while on a team
/// desk, and the message left when a team desk was lost. People on no team see none of it.

/// The sheet: your own desk first, then team desks by name, each with your role; a checkmark on the open one.
struct SwitchDeskSheet: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var loading = false
    @State private var failed = false
    @State private var offline = false
    @State private var switching: Int?
    @State private var error: String?
    /// Told after a switch, so the screen that opened the sheet can show the toast.
    var switched: (String) -> Void = { _ in }

    var body: some View {
        NavigationStack {
            List {
                if session.desks.isEmpty && (loading || !failed) {
                    Section { ForEach(0..<3, id: \.self) { _ in SkeletonBar(height: 14).frame(minHeight: 44) } }
                        .listRowBackground(Color.boothCard)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(DeskWords.loading)
                } else if session.desks.isEmpty {
                    Section {
                        Text(DeskWords.loadFailed).foregroundStyle(Color.bone).frame(minHeight: 44, alignment: .leading)
                        Button("Try again") { Task { await load() } }.foregroundStyle(Color.bone).frame(minHeight: 44)
                    }
                    .listRowBackground(Color.boothCard)
                } else {
                    Section {
                        ForEach(session.desks) { desk in row(desk) }
                    } footer: {
                        if let error {
                            Text(error).foregroundStyle(Color.danger)
                        } else if offline {
                            Text(DeskWords.offline).foregroundStyle(Color.mute)
                        }
                    }
                    .listRowBackground(Color.boothCard)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle(DeskWords.switchDesk)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task { await load() }
        }
        .presentationDetents([.medium, .large])
    }

    private func isCurrent(_ desk: Desk) -> Bool {
        desk.role == "owner" ? DeskChoice.shared.current == nil : DeskChoice.shared.current == desk.id
    }

    private func row(_ desk: Desk) -> some View {
        let current = isCurrent(desk)
        return Button { Task { await pick(desk) } } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { name(desk); Spacer(minLength: 8); trailing(desk, current: current) }
                VStack(alignment: .leading, spacing: 4) { name(desk); trailing(desk, current: current) }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(switching != nil || offline)
        .accessibilityLabel(desk.role == "owner" ? DeskWords.yours(desk.name) : desk.name)
        .accessibilityValue(current ? "\(desk.roleLabel), current desk" : desk.roleLabel)
        .accessibilityHint(current ? "" : "Switches to this desk")
    }

    private func name(_ desk: Desk) -> some View {
        Text(verbatim: desk.role == "owner" ? DeskWords.yours(desk.name) : desk.name)
            .font(.body).foregroundStyle(Color.bone).lineLimit(2)
    }

    @ViewBuilder private func trailing(_ desk: Desk, current: Bool) -> some View {
        HStack(spacing: 8) {
            Text(desk.roleLabel).font(.subheadline).foregroundStyle(Color.mute)
            if switching == desk.id {
                ProgressView()
            } else if current {
                Image(systemName: "checkmark").foregroundStyle(Color.bone).accessibilityHidden(true)
            }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            try await session.refreshDesks()
            failed = false
            offline = false
        } catch is URLError {
            offline = !session.desks.isEmpty
            failed = session.desks.isEmpty
        } catch {
            failed = session.desks.isEmpty
        }
    }

    /// The desk you're on: the sheet just closes. Another one: it's checked first, then everything reloads for it.
    private func pick(_ desk: Desk) async {
        guard !isCurrent(desk) else { dismiss(); return }
        switching = desk.id
        error = nil
        defer { switching = nil }
        let currentName = session.currentDesk.map { DeskWords.deskName($0.name) } ?? DeskWords.ownDesk.lowercased()
        do {
            try await session.refreshDesks()
            guard let fresh = session.desks.first(where: { $0.id == desk.id }) else {
                error = DeskWords.cantOpen(current: currentName)
                return
            }
            session.switchDesk(to: fresh)
            switched(fresh.role == "owner" ? DeskWords.backHome : DeskWords.nowOn(fresh.name))
            dismiss()
        } catch {
            self.error = DeskWords.cantOpen(current: currentName)
        }
    }
}

/// The plain line under a screen's title while on a team desk: "On {name}'s desk as a member", with Switch. Nothing
/// on your own desk. Tapping anywhere on it opens the switcher.
struct DeskLine: View {
    @EnvironmentObject var session: SessionStore
    @State private var switching = false
    @State private var toast: SettingsToast?

    var body: some View {
        if let desk = session.currentDesk, session.onTeamDesk {
            Button { switching = true } label: {
                HStack(spacing: 8) {
                    Text(verbatim: DeskWords.line(desk)).font(.subheadline).foregroundStyle(Color.mute)
                        .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                    Text(DeskWords.switchButton).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(DeskWords.line(desk)). \(DeskWords.switchDesk)")
            .accessibilityAddTraits(.isButton)
            .sheet(isPresented: $switching) {
                SwitchDeskSheet { toast = SettingsToast(text: $0) }.environmentObject(session)
            }
            .settingsToast($toast)
        }
    }
}

/// "You're no longer on {name}'s desk. You're back on your own desk." It stays until dismissed, so it isn't missed.
struct LostDeskNotice: View {
    @EnvironmentObject var session: SessionStore

    var body: some View {
        if let message = session.lostDesk {
            HStack(alignment: .top, spacing: 12) {
                Text(verbatim: message).font(.subheadline).foregroundStyle(Color.bone)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button { session.lostDesk = nil } label: {
                    Image(systemName: "xmark").font(.subheadline.weight(.semibold)).foregroundStyle(Color.mute)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Dismiss")
            }
            .padding(.leading, 16)
            .background(Color.boothCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .onAppear { UIAccessibility.post(notification: .announcement, argument: message) }
        }
    }
}
