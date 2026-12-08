import SwiftUI

/// How many notices are new, for the bell at the top right. The menu reads it as the app opens and comes to the front;
/// opening Notifications sets it to 0.
@MainActor
final class NoticeBadge: ObservableObject {
    @Published var unread = 0
}

/// Notifications (board #324, owner 8 Dec: "App list now"): the website bell's list for this person, newest first with
/// live alerts on top. Opening it marks everything seen. Clear empties the list (it asks first; live alerts stay). A
/// row opens where it points: the Queue, a callout, Collections or the Floor.
struct NotificationsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var badge: NoticeBadge
    @Environment(\.switchTab) private var switchTab
    @Environment(\.openCollection) private var openCollection
    @Environment(\.dismiss) private var dismiss
    @State private var page: NoticesPage?
    @State private var problem: String?
    @State private var actionProblem: String?
    @State private var askClear = false
    @State private var clearing = false

    var body: some View {
        List { content }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle("Notifications")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            .toolbar {
                if page?.items.isEmpty == false {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Clear") { actionProblem = nil; askClear = true }.disabled(clearing)
                    }
                }
            }
            .ftDialog(isPresented: $askClear) {
                FTDialogCard(title: "Clear notifications?", message: "Live alerts stay until they're sorted.",
                             primaryTitle: "Clear", destructive: true, busy: clearing, problem: actionProblem,
                             onPrimary: { Task { await clear() } },
                             onCancel: { withoutSlide { askClear = false } }) { EmptyView() }
            }
            .refreshable { await load() }
            .task {
                await load()
                await markSeen()
            }
    }

    @ViewBuilder private var content: some View {
        if let page {
            if page.items.isEmpty {
                Text("Nothing here yet. New tracks and changes to your callouts show up here.")
                    .foregroundStyle(Color.mute)
                    .padding(.vertical, 24)
                    .plainRow()
            } else {
                ForEach(page.items) { notice in
                    let link = NoticeLink.destination(notice.href)
                    Group {
                        if link == .none {
                            NoticeRow(notice: notice)
                        } else {
                            Button { open(link) } label: { NoticeRow(notice: notice) }
                                .buttonStyle(.plain)
                                .accessibilityHint("Opens it")
                        }
                    }
                    .listRowBackground(Color.boothBlack)
                    .listRowSeparatorTint(Color.boothLine)
                }
            }
        } else if let problem {
            VStack(alignment: .leading, spacing: 12) {
                Text(problem).foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
            .padding(.vertical, 24)
            .plainRow()
        } else {
            ForEach(0..<5, id: \.self) { _ in NoticeSkeleton().plainRow() }
        }
    }

    private func load() async {
        do {
            let fresh = try await session.access { try await APIClient.shared.notices(token: $0) }
            page = fresh
            problem = nil
            badge.unread = fresh.unread
        } catch {
            // A list already showing stays; only an empty screen says what went wrong. A 429 says so in its own words.
            guard page == nil else { return }
            if case FloorTestError.message(let words) = error { problem = words } else {
                problem = "Notifications couldn't load. Check your connection and try again."
            }
        }
    }

    /// Opening the screen marks the list seen, so the bell's count goes to 0. The rows keep their marks until the
    /// next read.
    private func markSeen() async {
        guard (page?.unread ?? 0) > 0 else { return }
        if (try? await session.access { try await APIClient.shared.markNotices(clear: false, token: $0) }) != nil {
            badge.unread = 0
        }
    }

    private func clear() async {
        clearing = true
        defer { clearing = false }
        do {
            try await session.access { try await APIClient.shared.markNotices(clear: true, token: $0) }
            withoutSlide { askClear = false }
            badge.unread = 0
            await load()
        } catch {
            if case FloorTestError.message(let words) = error { actionProblem = words } else {
                actionProblem = "That didn't clear. Check your connection and try again."
            }
        }
    }

    private func open(_ link: NoticeLink) {
        switch link {
        case .queue: leave(to: .queue)
        case .floor: leave(to: .floor)
        case .collections: leave(to: .collections)
        case .collection(let id): Task { await openCallout(id) }
        case .none: break
        }
    }

    private func leave(to tab: AppTab) {
        dismiss()
        switchTab(tab)
    }

    /// Opens the callout over the Collections list; if it's gone or the list won't load, the list itself.
    private func openCallout(_ id: Int) async {
        let list = try? await session.access { try await APIClient.shared.collections(token: $0) }
        dismiss()
        if let callout = list?.first(where: { $0.id == id }) { openCollection(callout) } else { switchTab(.collections) }
    }
}

/// One notice: a mark when it's new (danger red for a live alert, never green), the title, the detail and when.
private struct NoticeRow: View {
    let notice: AppNotice

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(notice.unread ? (notice.isAlert ? Color.danger : Color.bone) : Color.clear)
                .frame(width: 8, height: 8)
                .padding(.top, 7)
            VStack(alignment: .leading, spacing: 4) {
                Text(notice.title)
                    .font(.body.weight(notice.unread ? .semibold : .regular))
                    .foregroundStyle(notice.isAlert ? Color.danger : Color.bone)
                if !notice.detail.isEmpty {
                    Text(notice.detail).font(.subheadline).foregroundStyle(Color.mute)
                }
                Text(Self.when(notice.at)).font(.footnote).foregroundStyle(Color.mute)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(notice.unread ? "New" : "")
    }

    private static func when(_ ms: Double) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        return formatter.localizedString(for: Date(timeIntervalSince1970: ms / 1000), relativeTo: .now)
    }
}

/// The list's layout while it loads: a mark, a title line and a detail line.
private struct NoticeSkeleton: View {
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle().fill(Color.boothRaised).frame(width: 8, height: 8).padding(.top, 7)
            VStack(alignment: .leading, spacing: 8) {
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 180, height: 14)
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 240, height: 12)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 10)
        .accessibilityHidden(true)
    }
}

private extension View {
    func plainRow() -> some View {
        listRowBackground(Color.boothBlack).listRowSeparator(.hidden)
    }
}

/// The bell at the top right: a dot on it while something is new.
struct NotificationsButton: View {
    @EnvironmentObject var badge: NoticeBadge

    var body: some View {
        NavigationLink { NotificationsView() } label: {
            Label("Notifications", systemImage: badge.unread > 0 ? "bell.badge" : "bell")
        }
        .accessibilityValue(badge.unread > 0 ? "\(badge.unread) new" : "")
    }
}
