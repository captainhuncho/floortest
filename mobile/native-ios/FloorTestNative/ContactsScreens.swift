import SwiftUI
import UIKit

// Contacts and Activity screens (board #506 / #560, spec v2, owner approved). iPhone layout; the iPad two-column
// layout comes later. Messages show as plain text (Safety): Text(verbatim:), no Markdown, no remote images.

// MARK: - Contacts list

struct ContactsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var pane: ContactsPane = .people
    @State private var filter: ContactsFilter = .everyone
    @State private var messagesFilter: MessagesFilter = .all
    @State private var search = ""
    @State private var people: ContactsList?
    /// What `people` was loaded for: an empty list's line stays right while the next one loads.
    @State private var shownSearch = ""
    @State private var shownFilter: ContactsFilter = .everyone
    @State private var messages: ContactMessages?
    @State private var failed = false
    @State private var offlineAt: Date?
    @State private var loadingMore = false
    @State private var copied = false
    /// Bumped by every load: an answer for an older load (another filter, search, view or desk) is dropped.
    @State private var gen = 0

    var body: some View {
        List {
            Section {
                Picker("View", selection: $pane) {
                    ForEach(ContactsPane.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                // The control is about 32 points high: a tap just above or below it counts too.
                .background {
                    GeometryReader { geo in
                        Color.clear.contentShape(Rectangle())
                            .onTapGesture { at in pane = at.x < geo.size.width / 2 ? .people : .messages }
                    }
                    .padding(.vertical, -8)
                    .accessibilityHidden(true)
                }
                .listRowBackground(Color.boothBlack)
                .listRowSeparator(.hidden)
            } header: {
                header
            }
            if pane == .people { peopleRows } else { messageRows }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(ContactsWords.title)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { filterMenu } }
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: ContactsWords.search)
        .onSubmit(of: .search) { Task { await load() } }
        .onChange(of: search) { if $0.isEmpty { Task { await load() } } }
        .onChange(of: filter) { _ in Task { await load() } }
        .onChange(of: messagesFilter) { _ in Task { await load() } }
        .onChange(of: pane) { _ in Task { await load() } }
        .refreshable { await load() }
        .task(id: session.deskEpoch) { await load() }
        .copiedToast($copied)
    }

    @ViewBuilder private var header: some View {
        if let offlineAt {
            Text(ContactsWords.offline(ContactDates.clock(offlineAt.timeIntervalSince1970 * 1000)))
                .font(.footnote).foregroundStyle(Color.mute).textCase(nil)
        } else if pane == .people, let people, people.readout.people > 0 {
            Text(ContactsWords.readout(people.readout)).font(.footnote).foregroundStyle(Color.mute).textCase(nil)
        }
    }

    private var filterMenu: some View {
        Menu {
            if pane == .people {
                Picker("Show", selection: $filter) { ForEach(ContactsFilter.allCases) { Text($0.title).tag($0) } }
            } else {
                Picker("Show", selection: $messagesFilter) { ForEach(MessagesFilter.allCases) { Text($0.title).tag($0) } }
            }
        } label: {
            Label(pane == .people ? filter.title : messagesFilter.title, systemImage: "line.3.horizontal.decrease.circle")
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
    }

    @ViewBuilder private var peopleRows: some View {
        if let people {
            if people.people.isEmpty {
                EmptyLine(text: emptyPeopleLine, action: emptyPeopleAction)
            } else {
                ForEach(people.people) { p in
                    NavigationLink { ContactDetailView(id: p.id, name: p.name) } label: { PersonRow(person: p) }
                        .listRowBackground(Color.boothCard)
                        .contextMenu { emailMenu(name: p.name, email: p.email) }
                }
                if people.more {
                    Button(ContactsWords.showMore) { Task { await loadMore() } }
                        .disabled(loadingMore || offlineAt != nil)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .listRowBackground(Color.boothBlack)
                }
            }
        } else if failed {
            LoadFailed(text: ContactsWords.loadFailed) { Task { await load() } }
        } else {
            ForEach(0..<6, id: \.self) { _ in ContactSkeleton().listRowBackground(Color.boothCard) }
        }
    }

    @ViewBuilder private var messageRows: some View {
        if let messages {
            if messages.messages.isEmpty {
                EmptyLine(text: ContactsWords.noMessages, action: nil)
            } else {
                ForEach(messages.messages) { m in
                    NavigationLink { ContactDetailView(id: m.contactId, name: m.name) } label: { MessageRow(message: m) }
                        .listRowBackground(Color.boothCard)
                }
            }
        } else if failed {
            LoadFailed(text: ContactsWords.loadFailed) { Task { await load() } }
        } else {
            ForEach(0..<6, id: \.self) { _ in ContactSkeleton().listRowBackground(Color.boothCard) }
        }
    }

    private var trimmedSearch: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var emptyPeopleLine: String {
        if !shownSearch.isEmpty { return ContactsWords.noMatch(shownSearch) }
        return shownFilter.emptyLine ?? ContactsWords.noContacts
    }

    private var emptyPeopleAction: (title: String, run: () -> Void)? {
        if !shownSearch.isEmpty { return (ContactsWords.clearSearch, { search = "" }) }
        if shownFilter != .everyone { return (ContactsWords.showEveryone, { filter = .everyone }) }
        return nil
    }

    @ViewBuilder private func emailMenu(name: String, email: String) -> some View {
        if let url = ContactsWords.mailto(email) {
            Link(destination: url) { Label(ContactsWords.emailName(name), systemImage: "envelope") }
        }
        Button { Clipboard.copyEmail(email); copied = true } label: { Label(email, systemImage: "doc.on.doc") }
    }

    private func load() async {
        gen += 1
        let mine = gen
        let ticket = DeskCache.shared.ticket()
        let p = pane, f = filter, mf = messagesFilter, q = trimmedSearch
        let key = p == .people ? DeskCacheKey.people(f) : DeskCacheKey.messages(mf)
        do {
            switch p {
            case .people:
                let list = try await session.access { try await APIClient.shared.contacts(filter: f, search: q, offset: 0, token: $0) }
                guard mine == gen else { return }
                people = list; shownSearch = q; shownFilter = f
                if q.isEmpty { DeskCache.shared.save(list, key: key, ticket: ticket) }
            case .messages:
                let list = try await session.access { try await APIClient.shared.contactMessages(filter: mf, token: $0) }
                guard mine == gen else { return }
                messages = list
                DeskCache.shared.save(list, key: key, ticket: ticket)
            }
            failed = false
            offlineAt = nil
        } catch {
            guard mine == gen else { return }
            switch LoadFailure.of(error) {
            case .cancelled:
                return
            case .offline:
                if p == .people, q.isEmpty, let saved = DeskCache.shared.load(ContactsList.self, key: key, ticket: ticket) {
                    people = saved.value; shownSearch = q; shownFilter = f; offlineAt = saved.at; failed = false; return
                }
                if p == .messages, let saved = DeskCache.shared.load(ContactMessages.self, key: key, ticket: ticket) {
                    messages = saved.value; offlineAt = saved.at; failed = false; return
                }
            case .refused:
                DeskCache.shared.remove(key: key, desk: ticket.desk)
            case .failed:
                break
            }
            if p == .people { people = nil } else { messages = nil }
            offlineAt = nil
            failed = true
        }
    }

    private func loadMore() async {
        guard let current = people, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        let mine = gen, f = filter, q = trimmedSearch, offset = current.people.count, desk = DeskChoice.shared.current
        guard let next = try? await session.access({ try await APIClient.shared.contacts(filter: f, search: q, offset: offset, token: $0) }) else { return }
        guard mine == gen, pane == .people, f == filter, q == trimmedSearch, desk == DeskChoice.shared.current else { return }
        people = ContactsList(readout: next.readout, people: current.people + next.people, more: next.more)
    }
}

private struct PersonRow: View {
    let person: ContactsList.Person
    var body: some View {
        HStack(spacing: 12) {
            Initials(name: person.name)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(verbatim: ContactsWords.display(person.name)).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(2)
                    if person.verified { Text(ContactsWords.verified).font(.footnote).foregroundStyle(Color.faint) }
                    if person.blocked { Text(ContactsWords.blocked).font(.footnote).foregroundStyle(Color.danger) }
                }
                Text(ContactsWords.personLine(person)).font(.subheadline).foregroundStyle(Color.mute)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ContactsWords.personSpoken(person))
    }
}

private struct MessageRow: View {
    let message: ContactMessages.Message
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(verbatim: ContactsWords.display(message.name)).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(2)
                Spacer(minLength: 8)
                Text(ContactDates.ago(message.at)).font(.footnote).foregroundStyle(Color.faint)
            }
            if message.mine { Text(ContactsWords.byEmail).font(.footnote).foregroundStyle(Color.faint) }
            Text(verbatim: ContactsWords.display(message.text)).font(.subheadline).foregroundStyle(Color.mute).lineLimit(2)
            if let t = message.track { Text(verbatim: ContactsWords.display(t.title)).font(.footnote).foregroundStyle(Color.faint).lineLimit(1) }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

private struct Initials: View {
    let name: String
    var body: some View {
        let letters = ContactsWords.display(name).split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
        Text(verbatim: letters.isEmpty ? "?" : letters)
            .font(.footnote.weight(.semibold)).foregroundStyle(Color.bone)
            // The circle keeps its size, so the initials stop growing where they still fit it.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .frame(width: 40, height: 40)
            .background(Circle().fill(Color.boothRaised))
            .accessibilityHidden(true)
    }
}

// MARK: - A contact

struct ContactDetailView: View {
    let id: Int
    let name: String
    @EnvironmentObject var session: SessionStore
    @State private var page: ContactPage?
    @State private var failed = false
    @State private var offlineAt: Date?
    @State private var copied = false
    @State private var sheet: TextSheetKind?
    @State private var asking: Bool?
    @State private var working = false
    @State private var notice: String?
    @State private var gen = 0

    var body: some View {
        List {
            if let page { content(page) } else if failed {
                LoadFailed(text: ContactsWords.loadFailed) { Task { await load() } }
            } else {
                ForEach(0..<5, id: \.self) { _ in ContactSkeleton().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(Text(verbatim: ContactsWords.display(page?.contact.name ?? name)))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task(id: session.deskEpoch) { await load() }
        .copiedToast($copied)
        .sheet(item: $sheet) { kind in
            ContactTextSheet(kind: kind, name: page?.contact.name ?? name) { text in await submit(kind, text) }
        }
        .confirmationDialog(confirmTitle, isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible) {
            if let block = asking {
                Button(block ? ContactsWords.block : ContactsWords.unblock, role: block ? .destructive : nil) { Task { await setBlocked(block) } }
            }
        }
    }

    private var confirmTitle: String {
        let n = page?.contact.name ?? name
        return asking == true ? ContactsWords.blockAsk(n) : ContactsWords.unblockAsk(n)
    }

    @ViewBuilder private func content(_ page: ContactPage) -> some View {
        let c = page.contact
        let offline = offlineAt != nil
        Section {
            Button { Clipboard.copyEmail(c.email); copied = true } label: {
                Text(verbatim: c.email).font(.body).foregroundStyle(Color.bone)
            }
            .accessibilityHint("Copies the email")
            if let url = ContactsWords.mailto(c.email) {
                Link(ContactsWords.emailName(c.name), destination: url)
            }
            HStack(spacing: 8) {
                Text(c.verified ? ContactsWords.verifiedEmail : ContactsWords.unverifiedEmail).foregroundStyle(Color.mute)
                if c.blocked { Text(ContactsWords.blocked).foregroundStyle(Color.danger) }
            }
            .font(.footnote)
        } header: {
            Text(offlineAt.map { ContactsWords.offline(ContactDates.clock($0.timeIntervalSince1970 * 1000)) } ?? ContactsWords.contactReadout(page))
                .font(.footnote).foregroundStyle(Color.mute).textCase(nil)
        }
        .listRowBackground(Color.boothCard)

        Section {
            if let since = c.since { InfoRow(label: ContactsWords.contactSince, value: ContactDates.short(since)) }
            if let first = c.firstSent, page.readout.sent > 1 { InfoRow(label: ContactsWords.firstSent, value: ContactDates.short(first)) }
            if let last = c.lastSent { InfoRow(label: ContactsWords.lastSent, value: ContactDates.short(last)) }
        }
        .listRowBackground(Color.boothCard)

        Section {
            if page.conversation.isEmpty {
                Text(ContactsWords.noConversation(c.name)).foregroundStyle(Color.mute)
            } else {
                ForEach(page.conversation.sorted { $0.at < $1.at }) { line in ConversationLine(line: line, name: c.name) }
            }
            HStack(spacing: 12) {
                Button(ContactsWords.reply) { sheet = .reply }.buttonStyle(FloorButtonStyle(prominent: true))
                Button(ContactsWords.addNote) { sheet = .note }.buttonStyle(FloorButtonStyle(prominent: false))
            }
            .disabled(offline || working)
            .opacity(offline ? 0.5 : 1)
            if let notice { Text(verbatim: notice).font(.footnote).foregroundStyle(Color.mute) }
        } header: {
            Text(ContactsWords.conversation).textCase(nil)
        }
        .listRowBackground(Color.boothCard)

        if !page.tracks.isEmpty {
            Section {
                ForEach(page.tracks) { t in TrackRow(track: t) }
                if page.moreTracks {
                    Button(ContactsWords.showMore) { Task { await loadMoreTracks() } }
                        .disabled(offline || working).frame(maxWidth: .infinity, minHeight: 44)
                }
            } header: {
                Text(ContactsWords.tracks).textCase(nil)
            }
            .listRowBackground(Color.boothCard)
        }

        if page.canBlock {
            Section {
                Button(c.blocked ? ContactsWords.unblock : ContactsWords.block) { asking = !c.blocked }
                    .foregroundStyle(c.blocked ? Color.bone : Color.danger)
                    .disabled(offline || working)
                    .opacity(offline ? 0.5 : 1)
                    .frame(minHeight: 44)
            } footer: {
                Text(c.blocked ? ContactsWords.blockedLine(c.blockedAt.map { ContactDates.short($0) } ?? "", c.email) : ContactsWords.blockLine(c.email))
                    .foregroundStyle(Color.mute)
            }
            .listRowBackground(Color.boothCard)
        }
    }

    private func load() async {
        gen += 1
        let mine = gen
        let ticket = DeskCache.shared.ticket()
        let id = id, key = DeskCacheKey.contact(id)
        do {
            let fresh = try await session.access { try await APIClient.shared.contact(id, token: $0) }
            guard mine == gen else { return }
            page = fresh
            failed = false
            offlineAt = nil
            DeskCache.shared.save(fresh, key: key, ticket: ticket)
        } catch {
            guard mine == gen else { return }
            switch LoadFailure.of(error) {
            case .cancelled:
                return
            case .offline:
                if let saved = DeskCache.shared.load(ContactPage.self, key: key, ticket: ticket) {
                    page = saved.value; offlineAt = saved.at; return
                }
                if page != nil { return }
            case .refused:
                // Gone, or no longer this person's to see: nothing of it stays on screen or on the phone.
                DeskCache.shared.remove(key: key, desk: ticket.desk)
                page = nil
            case .failed:
                if page != nil { return }
            }
            failed = true
        }
    }

    private func loadMoreTracks() async {
        guard let current = page else { return }
        let id = id, offset = current.tracks.count, mine = gen, desk = DeskChoice.shared.current
        working = true
        defer { working = false }
        guard let next = try? await session.access({ try await APIClient.shared.contact(id, tracksOffset: offset, token: $0) }) else { return }
        guard mine == gen, desk == DeskChoice.shared.current else { return }
        page = ContactPage(contact: next.contact, readout: next.readout, conversation: next.conversation,
                           tracks: current.tracks + next.tracks, moreTracks: next.moreTracks, canBlock: next.canBlock)
    }

    private func setBlocked(_ blocked: Bool) async {
        let id = id
        // Taken before asking, as in every load: after a desk change or a sign-out the answer isn't kept.
        let ticket = DeskCache.shared.ticket()
        working = true
        defer { working = false }
        do {
            let isBlocked = try await session.access { try await APIClient.shared.setBlocked(id, blocked, token: $0) }
            // Shown at once and kept, so a reload that fails offline can't bring back the old state.
            if let p = page {
                let c = p.contact
                let updated = ContactPage(
                    contact: .init(id: c.id, name: c.name, email: c.email, verified: c.verified, blocked: isBlocked,
                                   blockedAt: isBlocked ? Date().timeIntervalSince1970 * 1000 : nil, since: c.since,
                                   firstSent: c.firstSent, lastSent: c.lastSent),
                    readout: p.readout, conversation: p.conversation, tracks: p.tracks, moreTracks: p.moreTracks, canBlock: p.canBlock)
                page = updated
                offlineAt = nil
                DeskCache.shared.save(updated, key: DeskCacheKey.contact(id), ticket: ticket)
            }
            notice = nil
            await load()
        } catch FloorTestError.message(let m) {
            notice = m
        } catch {
            notice = TrackMenu.failed
        }
    }

    /// Sends a reply or saves a note; the sheet shows the server's words when it refuses.
    private func submit(_ kind: TextSheetKind, _ text: String) async -> String? {
        let id = id
        do {
            switch kind {
            case .reply:
                let r = try await session.access { try await APIClient.shared.replyToContact(id, body: text, token: $0) }
                if r.status == "refused" { return r.message }
                notice = r.message
            case .note:
                _ = try await session.access { try await APIClient.shared.addContactNote(id, body: text, token: $0) }
            }
            await load()
            return nil
        } catch FloorTestError.message(let m) {
            return m
        } catch {
            return TrackMenu.failed
        }
    }
}

private struct InfoRow: View {
    let label: String
    let value: String
    var body: some View {
        HStack {
            Text(label).foregroundStyle(Color.mute)
            Spacer()
            Text(value).foregroundStyle(Color.bone)
        }
        .font(.subheadline)
        .accessibilityElement(children: .combine)
    }
}

private struct ConversationLine: View {
    let line: ContactPage.Line
    let name: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(verbatim: ContactsWords.display(author)).font(.footnote.weight(.semibold)).foregroundStyle(line.kind == "them" ? Color.bone : Color.faint)
                Spacer()
                Text(ContactDates.ago(line.at)).font(.footnote).foregroundStyle(Color.faint)
            }
            PlainMessage(text: line.text)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var author: String {
        switch line.kind {
        case "you": ContactsWords.byEmail
        case "note": ContactsWords.privateNote
        default: name
        }
    }
}

/// A message as plain text. Only https: and mailto: addresses in it can be tapped (Safety); nothing is loaded from it.
struct PlainMessage: View {
    let text: String
    var body: some View {
        Text(Self.attributed(text)).font(.subheadline).foregroundStyle(Color.bone).tint(Color.bone)
    }

    /// Links are underlined so they read as links in the bone tint.
    static func attributed(_ text: String) -> AttributedString {
        var out = ContactsWords.linked(text)
        for run in out.runs where run.link != nil { out[run.range].underlineStyle = .single }
        return out
    }
}

private struct TrackRow: View {
    let track: ContactPage.Track
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(verbatim: ContactsWords.display(track.title)).font(.body).foregroundStyle(track.deleted ? Color.faint : Color.bone).lineLimit(2)
                Spacer(minLength: 8)
                Text(track.deleted ? ContactsWords.deleted : ContactsWords.decision(track.decision))
                    .font(.footnote).foregroundStyle(Color.mute)
            }
            Text(ContactsWords.trackLine(track)).font(.footnote).foregroundStyle(Color.faint).lineLimit(2)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

enum TextSheetKind: String, Identifiable {
    case reply, note
    var id: String { rawValue }
}

/// Reply by email, or the desk's private note, with no track.
private struct ContactTextSheet: View {
    let kind: TextSheetKind
    let name: String
    let submit: (String) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var working = false
    @State private var refused: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextEditor(text: Binding(get: { text }, set: { text = String($0.prefix(kind == .reply ? 4000 : TrackMenu.noteLimit)) }))
                    .focused($focused)
                    .font(.body)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(minHeight: 160)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.boothCard))
                    .accessibilityLabel(kind == .reply ? "Message to \(ContactsWords.display(name))" : TrackMenu.noteLabel)
                Text(kind == .reply ? "Sent by email." : "Only your desk sees this.").font(.footnote).foregroundStyle(Color.mute)
                if let refused { Text(verbatim: refused).font(.footnote).foregroundStyle(Color.danger) }
                Spacer()
            }
            .padding(16)
            .background(Color.boothBlack)
            .navigationTitle(kind == .reply ? "Reply to \(ContactsWords.display(name))" : ContactsWords.addNote)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(working ? (kind == .reply ? "Sending…" : TrackMenu.savingNote) : (kind == .reply ? "Send reply" : TrackMenu.saveNote)) {
                        working = true
                        Task {
                            refused = await submit(text.trimmingCharacters(in: .whitespacesAndNewlines))
                            working = false
                            if refused == nil { dismiss() }
                        }
                    }
                    .disabled(working || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(working)
    }
}

// MARK: - Activity

struct ActivityView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.switchTab) private var switchTab
    @Environment(\.dismiss) private var dismiss
    @State private var choice: ActivityChoice = .mine
    @State private var log: ActivityLog?
    @State private var failed = false
    @State private var offlineAt: Date?
    @State private var loadingMore = false
    @State private var gen = 0

    var body: some View {
        List {
            Section {} header: { header }
            if let log {
                if log.entries.isEmpty {
                    EmptyLine(text: choice.emptyLine, action: (choice.emptyAction.title, emptyAction))
                } else {
                    ForEach(Array(ActivityWords.days(log.entries).enumerated()), id: \.offset) { _, day in
                        Section {
                            ForEach(Array(day.entries.enumerated()), id: \.offset) { _, e in entryRow(e) }
                        } header: {
                            Text(day.day).textCase(nil)
                        }
                        .listRowBackground(Color.boothCard)
                    }
                    if log.more {
                        Button(ContactsWords.showMore) { Task { await loadMore() } }
                            .disabled(loadingMore || offlineAt != nil)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .listRowBackground(Color.boothBlack)
                    }
                }
            } else if failed {
                LoadFailed(text: ActivityWords.loadFailed) { Task { await load() } }
            } else {
                ForEach(0..<6, id: \.self) { _ in ContactSkeleton().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle(ActivityWords.title)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Picker("View", selection: $choice) { ForEach(ActivityChoice.allCases) { Text($0.title).tag($0) } }
                } label: {
                    Label(choice.title, systemImage: "line.3.horizontal.decrease.circle")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
            }
        }
        .onChange(of: choice) { _ in Task { await load() } }
        .refreshable { await load() }
        .task(id: session.deskEpoch) { await load() }
    }

    @ViewBuilder private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(choice.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
            if let offlineAt {
                Text(ContactsWords.offline(ContactDates.clock(offlineAt.timeIntervalSince1970 * 1000)))
            } else if choice != .sent {
                // "Everything done on your desk" isn't true of what was sent to senders.
                Text(log?.teammate == true ? ActivityWords.teammateSubtitle : ActivityWords.subtitle)
            }
        }
        .font(.footnote).foregroundStyle(Color.mute).textCase(nil)
    }

    @ViewBuilder private func entryRow(_ e: ActivityLog.Entry) -> some View {
        let label = VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: ContactsWords.display(ActivityWords.firstLine(e))).font(.body).foregroundStyle(e.deleted ? Color.faint : Color.bone).lineLimit(2)
            Text(verbatim: ContactsWords.display(ActivityWords.secondLine(e))).font(.footnote).foregroundStyle(Color.faint)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        if let contact = e.contactId, offlineAt == nil {
            NavigationLink { ContactDetailView(id: contact, name: "") } label: { label }
        } else {
            label
        }
    }

    private func emptyAction() {
        switch choice.emptyAction {
        case .startReviewing: switchTab(.queue)
        // The Your link card, with Copy and Share, is on the Floor this page was opened from.
        case .shareLink: dismiss()
        }
    }

    private func load() async {
        gen += 1
        let mine = gen
        let ticket = DeskCache.shared.ticket()
        let c = choice, key = DeskCacheKey.activity(c)
        do {
            let fresh = try await session.access { try await APIClient.shared.activity(c, offset: 0, token: $0) }
            guard mine == gen else { return }
            log = fresh
            failed = false
            offlineAt = nil
            DeskCache.shared.save(fresh, key: key, ticket: ticket)
        } catch {
            guard mine == gen else { return }
            switch LoadFailure.of(error) {
            case .cancelled:
                return
            case .offline:
                if let saved = DeskCache.shared.load(ActivityLog.self, key: key, ticket: ticket) {
                    log = saved.value; offlineAt = saved.at; failed = false; return
                }
            case .refused:
                DeskCache.shared.remove(key: key, desk: ticket.desk)
            case .failed:
                break
            }
            log = nil
            offlineAt = nil
            failed = true
        }
    }

    private func loadMore() async {
        guard let current = log, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        let mine = gen, c = choice, offset = current.entries.count, desk = DeskChoice.shared.current
        guard let next = try? await session.access({ try await APIClient.shared.activity(c, offset: offset, token: $0) }) else { return }
        guard mine == gen, c == choice, desk == DeskChoice.shared.current else { return }
        log = ActivityLog(entries: current.entries + next.entries, more: next.more, teammate: next.teammate)
    }
}

// MARK: - Shared parts

private struct EmptyLine: View {
    let text: String
    let action: (title: String, run: () -> Void)?
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: text).foregroundStyle(Color.mute)
            if let action {
                Button(action.title, action: action.run).buttonStyle(FloorButtonStyle(prominent: false))
            }
        }
        .padding(.vertical, 8)
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }
}

private struct LoadFailed: View {
    let text: String
    let retry: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(text).foregroundStyle(Color.mute)
            Button(ContactsWords.tryAgain, action: retry).buttonStyle(FloorButtonStyle(prominent: false))
        }
        .padding(.vertical, 8)
        .listRowBackground(Color.boothBlack)
        .listRowSeparator(.hidden)
    }
}

private struct ContactSkeleton: View {
    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Color.boothRaised).frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 8) {
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 160, height: 14)
                RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 110, height: 12)
            }
        }
        .padding(.vertical, 4)
        .accessibilityHidden(true)
    }
}

/// An email copied on this phone only, gone after two minutes, never logged (Safety).
enum Clipboard {
    static func copyEmail(_ email: String) {
        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: email]],
                                      options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
    }
}

/// "Copied": a rounded box near the bottom edge for 2 seconds, read out by VoiceOver; not a pill (owner, 11 Dec).
private struct CopiedToast: ViewModifier {
    @Binding var shown: Bool
    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if shown {
                Text(ContactsWords.copied)
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                    .padding(.horizontal, 18).padding(.vertical, 12)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.boothRaised))
                    .padding(.bottom, 24)
                    .transition(.opacity)
                    .task {
                        UIAccessibility.post(notification: .announcement, argument: ContactsWords.copied)
                        try? await Task.sleep(nanoseconds: 2_000_000_000)
                        shown = false
                    }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: shown)
    }
}

private extension View {
    func copiedToast(_ shown: Binding<Bool>) -> some View { modifier(CopiedToast(shown: shown)) }
}
