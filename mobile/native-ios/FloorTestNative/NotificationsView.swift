import SwiftUI

/// How many notices are new, for the bell at the top right. The menu reads it as the app opens and comes to the front;
/// opening Notifications sets it to 0.
@MainActor
final class NoticeBadge: ObservableObject {
    @Published var unread = 0
}

/// Notifications (board #324, owner 8 Dec): the website bell's list for this person, kept for good and grouped by
/// time (Today, This week, This month, then months and years), live alerts on top. Older pages load as you scroll.
/// Opening it marks everything seen. There is no Clear: the ··· button opens Notify me, where you choose how each
/// kind reaches you. A row opens where it points: the Queue, a callout, Collections or the Floor.
struct NotificationsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var badge: NoticeBadge
    @Environment(\.switchTab) private var switchTab
    @Environment(\.openCollection) private var openCollection
    @Environment(\.dismiss) private var dismiss
    @State private var items: [AppNotice]?
    @State private var next: String?
    @State private var unread = 0
    @State private var problem: String?
    @State private var loadingMore = false
    @State private var moreProblem: String?

    var body: some View {
        List { content }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Color.boothBlack)
            .navigationTitle("Notifications")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { NotifyMeView() } label: {
                        Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel("Notify me")
                    .accessibilityHint("Choose how each kind of notification reaches you")
                }
            }
            .refreshable { await load() }
            .task {
                await load()
                await markSeen()
            }
    }

    @ViewBuilder private var content: some View {
        if let items {
            if items.isEmpty {
                Text("Nothing here yet. New tracks and changes to your callouts show up here.")
                    .foregroundStyle(Color.mute)
                    .padding(.vertical, 24)
                    .plainRow()
            } else {
                ForEach(NoticeSections.group(items, now: .now, calendar: .current)) { section in
                    Section {
                        ForEach(section.items) { notice in row(notice) }
                    } header: {
                        Text(section.title)
                            .font(.footnote.weight(.semibold))
                            .textCase(.uppercase)
                            .foregroundStyle(Color.mute)
                            .accessibilityAddTraits(.isHeader)
                    }
                }
                if next != nil { moreRow }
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

    private func row(_ notice: AppNotice) -> some View {
        let link = NoticeLink.destination(notice.href)
        return Group {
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

    /// The end of the loaded list: older notices load when it comes into view, or on Try again after a failure.
    @ViewBuilder private var moreRow: some View {
        Group {
            if let moreProblem {
                VStack(alignment: .leading, spacing: 8) {
                    Text(moreProblem).foregroundStyle(Color.mute)
                    Button("Try again") { Task { await loadMore() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .padding(.vertical, 12)
            } else {
                NoticeSkeleton().onAppear { Task { await loadMore() } }
            }
        }
        .plainRow()
    }

    private func load() async {
        do {
            let fresh = try await session.access { try await APIClient.shared.notices(token: $0) }
            items = fresh.items
            next = fresh.next
            unread = fresh.unread
            problem = nil
            moreProblem = nil
            badge.unread = fresh.unread
        } catch {
            // A list already showing stays; only an empty screen says what went wrong. A 429 says so in its own words.
            guard items == nil else { return }
            if case FloorTestError.message(let words) = error { problem = words } else {
                problem = "Notifications couldn't load. Check your connection and try again."
            }
        }
    }

    private func loadMore() async {
        guard let cursor = next, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let page = try await session.access { try await APIClient.shared.notices(before: cursor, token: $0) }
            let seen = Set(items?.map(\.id) ?? [])
            items = (items ?? []) + page.items.filter { !seen.contains($0.id) }
            next = page.next
            moreProblem = nil
        } catch {
            if case FloorTestError.message(let words) = error { moreProblem = words } else {
                moreProblem = "Older notifications couldn't load."
            }
        }
    }

    /// Opening the screen marks the list seen, so the bell's count goes to 0. The rows keep their marks until the
    /// next read.
    private func markSeen() async {
        guard unread > 0 else { return }
        if (try? await session.access { try await APIClient.shared.markNotices(token: $0) }) != nil {
            badge.unread = 0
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
