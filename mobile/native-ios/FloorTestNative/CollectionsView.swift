import SwiftUI
import UIKit

/// Your collections as a grid of sleeves: the square cover, then the status, name and one note under it. Tap a card
/// to open it, tap its play button to hear the newest track. Callouts and Projects sit behind the website's boxed
/// switch. A centred + Add appears once a tab has something in it and the app can make more (#366, #369).
struct CollectionsView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var player: PlayerStore
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var tab: CollectionsTab = .callouts
    @State private var sort: CollectionSort = .receivingFirst
    @State private var collections: [CollectionSummary]?
    @State private var failed = false
    /// The waiting tracks, only for the "3 new" counts; if they don't load, the cards show no count.
    @State private var queue: [FloorTrack]?
    /// The collection whose newest track the player started from here, and that track.
    @State private var started: (collection: Int, track: Int)?
    @State private var loadingPlay: Int?
    @State private var playError: String?
    @State private var projects: ProjectsPage?
    @State private var projectsFailed = false
    /// What the collections route says this person may make (nil until it answers, or from an older server).
    @State private var calloutsCanCreate: Bool?
    /// What else the route says this person may set on a callout (track cap, sharing) and the suggested genres.
    @State private var calloutAbilities = NewCalloutSheet.CalloutAbilities()
    /// The create sheet open from + Add or an empty tab.
    @State private var making: CollectionsAddItem?
    @State private var makingFolder = false
    /// How far the pages have moved (0 Callouts, 1 Projects). Only the switch watches it, so a swipe redraws the switch,
    /// never the grids.
    @State private var pages = CollectionsPageProgress()

    var body: some View {
        GeometryReader { geo in
            let grid = CollectionsGrid(width: geo.size.width, accessibilitySize: typeSize.isAccessibilitySize)
            VStack(alignment: .leading, spacing: 0) {
                controls
                    .padding(.horizontal, grid.gutter)
                    .padding(.top, 4)
                    .padding(.bottom, 8)
                // The two tabs are pages side by side (owner, 8 Dec: "swapping should be more fluid"): a sideways
                // swipe moves them with the finger and the system settles the page, so nothing snaps or jumps.
                // The system pager only takes a mostly sideways drag, so up-and-down scrolling stays the grid's.
                TabView(selection: $tab) {
                    page(grid) {
                        if let playError {
                            Text(playError).font(.footnote).foregroundStyle(Color.danger)
                        }
                        if collections?.isEmpty == false { sortMenu }
                        callouts(grid)
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minX } action: { x in
                        pages.calloutsX = x
                    }
                    .tag(CollectionsTab.callouts)
                    page(grid) { projectsTab(grid) }
                        .tag(CollectionsTab.projects)
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                    pages.frame = frame
                }
            }
            .overlay(alignment: .bottom) { addButton }
        }
        .background(Color.boothBlack)
        .navigationTitle("Collections")
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .navigationDestination(for: CollectionSummary.self) { CollectionDetailView(summary: $0, canEditCover: canCreateCallout) }
        .navigationDestination(for: ProjectSummary.self) {
            ProjectDetailView(project: $0, folders: projects?.folders ?? [], canOrganise: canOrganiseProjects,
                              onSaved: { Task { await load() } }, canEditCover: canCreateProject)
        }
        .navigationDestination(for: ProjectFolder.self) { folder in
            ProjectFolderView(folder: folder, projects: projects?.projects(in: folder) ?? [])
        }
        .sheet(isPresented: $makingFolder) {
            NewFolderSheet(existing: projects?.folders?.map(\.name) ?? []) {
                makingFolder = false
                tab = .projects
                Task { await load() }
            }
            .presentationDetents([.medium])
        }
        .sheet(item: $making) { item in
            if item == .callout {
                NewCalloutSheet(abilities: calloutAbilities) {
                    making = nil
                    tab = .callouts
                    Task { await load() }
                }
            } else {
                NewProjectSheet(existing: projects?.projects.map(\.name) ?? []) {
                    making = nil
                    tab = .projects
                    Task { await load() }
                }
                .presentationDetents([.medium])
            }
        }
        .task { if collections == nil { await load() } }
        // Coming back re-reads the counts, so a track played meanwhile stops being new.
        .onAppear { if collections != nil { Task { await load() } } }
    }

    // MARK: Switch and sort

    /// The switch stays put above the pages; the sort menu lives on the Callouts page, so changing tab moves nothing
    /// above the grid.
    private var controls: some View {
        CollectionSwitch(tab: $tab, pages: pages, counts: [.callouts: collections?.count])
            .frame(maxWidth: sizeClass == .regular ? 260 : .infinity)
    }

    /// One tab's page: its own scroll and pull to refresh, with room under the last row so + Add never covers it.
    private func page<Content: View>(_ grid: CollectionsGrid, @ViewBuilder _ content: () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) { content() }
                .padding(.horizontal, grid.gutter)
                .padding(.top, 4)
                .padding(.bottom, addItems.isEmpty ? 8 : 88)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        // Its own task: the pull's task can be cancelled part-way, which left Projects unrefreshed.
        .refreshable { await Task { await load() }.value }
    }

    /// Sort is a rare action, so it's a menu; its label always says the current order.
    private var sortMenu: some View {
        Menu {
            Picker("Sort", selection: $sort) {
                ForEach(CollectionSort.allCases) { Text($0.rawValue).tag($0) }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.arrow.down")
                Text(sort.rawValue)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.mute)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Sort, \(sort.rawValue)")
    }

    // MARK: Callouts

    @ViewBuilder private func callouts(_ grid: CollectionsGrid) -> some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: grid.gap, alignment: .top), count: grid.columns)
        let maxWidth = grid.columns == 1 ? CollectionsGrid.singleColumnMax : .infinity
        if let collections {
            if collections.isEmpty {
                CollectionsEmpty(
                    title: "Start your first callout",
                    message: "A callout gathers the tracks your link brings in, for a set time.",
                    action: ("Create a callout", canCreateCallout, { add(.callout) }),
                    footer: canCreateCallout ? nil : ("Make one on the website for now", openWebsite)
                )
            } else {
                LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap + 8) {
                    ForEach(sort.apply(collections)) { c in
                        SleeveCard(
                            collection: c,
                            new: FloorBanners.count(collection: c.name, queue: queue),
                            playing: isPlaying(c),
                            loading: loadingPlay == c.id,
                            onPlay: { Task { await play(c) } }
                        )
                    }
                }
                .frame(maxWidth: maxWidth, alignment: .leading)
            }
        } else if failed {
            VStack(alignment: .leading, spacing: 12) {
                Text("Your collections couldn't load. Check your connection and try again.")
                    .foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        } else {
            LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap + 8) {
                ForEach(0..<6, id: \.self) { _ in SleeveSkeleton() }
            }
            .frame(maxWidth: maxWidth, alignment: .leading)
        }
    }

    // MARK: Projects

    @ViewBuilder private func projectsTab(_ grid: CollectionsGrid) -> some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: grid.gap, alignment: .top), count: grid.columns)
        let maxWidth = grid.columns == 1 ? CollectionsGrid.singleColumnMax : .infinity
        if let projects {
            if projects.projects.isEmpty && (projects.folders ?? []).isEmpty {
                CollectionsEmpty(
                    title: "Start your first project",
                    message: "A playlist of your own tracks, for a set, a show or a mood.",
                    action: ("Create a project", canCreateProject, { add(.project) }),
                    footer: canCreateProject ? nil : ("Make one on the website for now", openWebsite)
                )
            } else {
                LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap + 8) {
                    // Folders first, oldest first as the server sends them, then the projects in no folder.
                    ForEach(projects.folders ?? []) { FolderCard(folder: $0) }
                    ForEach(projects.loose) { ProjectCard(project: $0) }
                }
                .frame(maxWidth: maxWidth, alignment: .leading)
            }
        } else if projectsFailed {
            VStack(alignment: .leading, spacing: 12) {
                Text("Your projects couldn't load. Check your connection and try again.")
                    .foregroundStyle(Color.mute)
                Button("Try again") { Task { await load() } }
                    .buttonStyle(FloorButtonStyle(prominent: false))
            }
        } else {
            LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap + 8) {
                ForEach(0..<4, id: \.self) { _ in SleeveSkeleton() }
            }
            .frame(maxWidth: maxWidth, alignment: .leading)
        }
    }

    // MARK: + Add

    private var canCreateCallout: Bool { calloutsCanCreate == true }
    private var canCreateProject: Bool { projects?.canCreate == true }
    /// Folders, renames and moves: the same people who may make projects, once the server sends folders (#375, #382).
    private var canOrganiseProjects: Bool { canCreateProject && projects?.folders != nil }

    private var addItems: [CollectionsAddItem] {
        // Only once the tab has something in it: an empty tab has its own create page.
        let filled = tab == .callouts
            ? collections?.isEmpty == false
            : projects?.projects.isEmpty == false || projects?.folders?.isEmpty == false
        guard filled else { return [] }
        return CollectionsAddItem.items(callouts: tab == .callouts, canCreateCallout: canCreateCallout,
                                        canCreateProject: canCreateProject, canImport: CollectionsAbilities.importAudio,
                                        canCreateFolder: canOrganiseProjects)
    }

    /// The centred pill (owner's reference, 6 Dec), opening a menu of what this tab can make.
    @ViewBuilder private var addButton: some View {
        if !addItems.isEmpty {
            Menu {
                ForEach(addItems) { item in
                    Button { add(item) } label: { Label(item.rawValue, systemImage: item.symbol) }
                        .accessibilityHint(item.line)
                }
            } label: {
                Label("Add", systemImage: "plus")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.onPrimary)
                    .padding(.horizontal, 28)
                    .frame(minHeight: 52)
                    .background(Capsule().fill(Color.primary))
                    .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
            }
            .padding(.bottom, 16)
            .accessibilityLabel("Add")
        }
    }

    /// Callout and Project open the app's own sheet; Import isn't offered until its route exists.
    private func add(_ item: CollectionsAddItem) {
        switch item {
        case .importAudio: openWebsite()
        case .folder: makingFolder = true
        default: making = item
        }
    }

    // MARK: Loading and playing

    private func load() async {
        do {
            let page = try await session.access { try await APIClient.shared.collectionsPage(token: $0) }
            collections = page.collections
            calloutsCanCreate = page.canCreate
            calloutAbilities = .init(canStopAt: page.canStopAt == true, canShare: page.canShare == true, genres: page.genres)
            failed = false
        } catch {
            if collections == nil { failed = true }
        }
        queue = (try? await session.access { try await APIClient.shared.queue(token: $0) }) ?? queue
        do {
            projects = try await session.access { try await APIClient.shared.projects(token: $0) }
            projectsFailed = false
        } catch {
            if projects == nil { projectsFailed = true }
        }
    }

    private func isPlaying(_ c: CollectionSummary) -> Bool {
        guard let started, started.collection == c.id else { return false }
        return player.trackID == started.track && player.playing
    }

    /// One tap: pause or resume what this cover started, otherwise play the collection's newest track.
    private func play(_ c: CollectionSummary) async {
        if let started, started.collection == c.id, player.trackID == started.track {
            player.playing ? player.pause() : player.resume()
            return
        }
        loadingPlay = c.id
        defer { loadingPlay = nil }
        do {
            let detail = try await session.access { try await APIClient.shared.collection(id: c.id, token: $0) }
            guard let newest = detail.tracks.first else {
                playError = "\(c.name) has no tracks yet."
                return
            }
            // Newest first, with the rest of the collection after it for Next.
            let items = detail.tracks.map { track in
                PlayerItem(track: track.floorTrack.showingCover(c.covers?.first)) {
                    try await session.access { try await APIClient.shared.audioURL(trackID: track.id, token: $0) }
                }
            }
            guard await player.play(items, at: 0, origin: .collection) else {
                playError = "\(c.name) couldn't play. Try again."
                return
            }
            started = (c.id, newest.id)
            playError = nil
        } catch {
            playError = "\(c.name) couldn't play. Try again."
        }
    }

    private func openWebsite() { openURL(CollectionsWebsite.url(host: APIClient.shared.host)) }
}

/// Where the Callouts and Projects pages sit, read from their frames as they move. Held outside the view's state and
/// watched only by the switch, so a swipe redraws the switch alone.
final class CollectionsPageProgress: ObservableObject {
    @Published var calloutsX: CGFloat = 0
    @Published var frame: CGRect = .zero

    /// 0 on Callouts, 1 on Projects, in between while a swipe or a tap moves the pages.
    var progress: CGFloat {
        guard frame.width > 0 else { return 0 }
        return min(max((frame.minX - calloutsX) / frame.width, 0), 1)
    }
}

/// The website's boxed Callouts / Projects switch: the selected segment a neutral raised fill, never green. Slim on
/// screen (owner, 8 Dec: "a bit thin") but each half still takes a 44 pt tap. The fill follows the pages as they move,
/// so it glides with a swipe; a tap springs the pages over without overshoot, or moves at once under Reduce Motion.
private struct CollectionSwitch: View {
    @Binding var tab: CollectionsTab
    @ObservedObject var pages: CollectionsPageProgress
    let counts: [CollectionsTab: Int?]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The drawn box; it grows with larger text so the words always fit.
    @ScaledMetric(relativeTo: .subheadline) private var barHeight: CGFloat = 36
    private let inset: CGFloat = 2

    var body: some View {
        HStack(spacing: 0) {
            ForEach(CollectionsTab.allCases, id: \.self) { item in
                let selected = item == tab
                Button {
                    guard !selected else { return }
                    withAnimation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 1)) { tab = item }
                    let count = (counts[item] ?? nil).map { ", \($0)" } ?? ""
                    UIAccessibility.post(notification: .announcement, argument: "\(item.rawValue)\(count)")
                } label: {
                    Text(item.rawValue)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selected ? Color.bone : Color.mute)
                        .frame(maxWidth: .infinity, minHeight: max(44, barHeight))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityHint(selected ? "" : "Shows your \(item.rawValue.lowercased())")
            }
        }
        .background {
            GeometryReader { g in
                let segment = max(0, (g.size.width - inset * 2) / 2)
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: Radius.control, style: .continuous).stroke(Color.boothLine, lineWidth: 1)
                    RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Color.boothRaised)
                        .frame(width: segment, height: barHeight - inset * 2)
                        .offset(x: inset + segment * pages.progress)
                }
                .frame(height: barHeight)
                .frame(maxHeight: .infinity)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Collections")
    }
}

/// One collection: a square sleeve, then the words under it. The sleeve shows the callout's cover when there is one,
/// else how many tracks wait, else its initials. The play button sits at the sleeve's bottom right.
private struct SleeveCard: View {
    let collection: CollectionSummary
    let new: Int
    let playing: Bool
    let loading: Bool
    let onPlay: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationLink(value: collection) {
            VStack(alignment: .leading, spacing: 10) {
                sleeve
                words
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            // Laid over the link (not inside it), so tapping play doesn't also open the collection.
            if collection.tracks > 0 {
                Color.clear.aspectRatio(1, contentMode: .fit)
                    .overlay(alignment: .bottomTrailing) { playButton }
                    .allowsHitTesting(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(collection.spokenLabel(new: new, day: ReceiptDate.day))
        .accessibilityHint("Opens its tracks")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: playing ? "Pause" : "Play") { if collection.tracks > 0 { onPlay() } }
    }

    private var sleeve: some View {
        Color.boothRaised
            .aspectRatio(1, contentMode: .fit)
            .overlay { SleeveFace(collection: collection) }
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                    .strokeBorder(playing ? Color.bone : Color.boothLine, lineWidth: playing ? 2 : 1)
            )
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                if collection.status == .receiving {
                    Circle().fill(Color.cueLimeText).frame(width: 7, height: 7)
                }
                Text(collection.status.label)
                    .font(.readout(.caption2)).tracking(0.8)
                    .foregroundStyle(collection.status == .closed ? Color.faint : Color.mute)
            }
            Text(collection.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.bone)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            // The "3 new" chip sits beside the note when it fits, else on its own line, so the note never wraps for it.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) { note.lineLimit(1); newChip }
                VStack(alignment: .leading, spacing: 6) { note; newChip }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var note: some View {
        Text(collection.cardNote(day: ReceiptDate.day))
            .font(.readout(.caption))
            .foregroundStyle(Color.faint)
    }

    @ViewBuilder private var newChip: some View {
        if new > 0 { NewCountChip(text: "\(new) new") }
    }

    /// 32 pt to the eye, 44 pt to the finger.
    private var playButton: some View {
        Button(action: onPlay) {
            ZStack {
                Circle().fill(Color.primary).frame(width: 32, height: 32)
                if loading {
                    ProgressView().tint(Color.onPrimary).scaleEffect(0.7)
                } else {
                    // Fixed size: the badge stays inside the circle at every text size.
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Color.onPrimary)
                }
            }
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(loading)
        .padding(2)
        .accessibilityLabel("\(playing ? "Pause" : "Play") \(collection.name)")
    }
}

/// What's printed on a sleeve: the cover picture, or the waiting count, or the initials. The cover loads with the
/// person's sign-in (the art route needs it); until it arrives, or if it can't, the sleeve shows the count or initials.
private struct SleeveFace: View {
    let collection: CollectionSummary
    @EnvironmentObject var session: SessionStore
    @Environment(\.displayScale) private var displayScale
    @State private var cover: UIImage?

    private var coverURL: URL? { APIClient.shared.artURL(collection.covers?.first, size: .large) }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let cover {
                    Image(uiImage: cover).resizable().scaledToFill()
                        .frame(width: geo.size.width, height: geo.size.height).clipped()
                        .overlay(alignment: .topLeading) {
                            if collection.waiting > 0 { NewCountChip(text: "\(collection.waiting) waiting").padding(8) }
                        }
                } else if collection.waiting > 0 {
                    VStack(spacing: 2) {
                        Text("\(collection.waiting)").font(.readout(.largeTitle)).foregroundStyle(Color.bone)
                        Text("waiting").font(.footnote).foregroundStyle(Color.mute)
                    }
                    .minimumScaleFactor(0.6)
                } else {
                    Text(collection.initials)
                        .font(.system(size: 34, weight: .semibold))
                        .foregroundStyle(Color.faint)
                        .minimumScaleFactor(0.5)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .task(id: coverURL) { await load(side: geo.size.width) }
        }
    }

    private func load(side: CGFloat) async {
        guard let url = coverURL else { cover = nil; return }
        guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
              !Task.isCancelled
        else { return }
        cover = QueueArtLoader.image(data, side: side, scale: displayScale)
    }
}

/// One project: its cover or initials on the sleeve, then the name and "14 tracks · 1 h 32 min". Tap it to open the
/// project's tracks.
struct ProjectCard: View {
    let project: ProjectSummary
    @EnvironmentObject var session: SessionStore
    @Environment(\.displayScale) private var displayScale
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var cover: UIImage?

    var body: some View {
        NavigationLink(value: project) { card }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(project.name), \(project.note)")
            .accessibilityHint("Opens the project")
            .accessibilityAddTraits(.isButton)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 10) {
            Color.boothRaised
                .aspectRatio(1, contentMode: .fit)
                .overlay {
                    GeometryReader { geo in
                        ZStack {
                            if let cover {
                                Image(uiImage: cover).resizable().scaledToFill()
                                    .frame(width: geo.size.width, height: geo.size.height).clipped()
                            } else {
                                Text(project.initials)
                                    .font(.system(size: 34, weight: .semibold))
                                    .foregroundStyle(Color.faint)
                                    .minimumScaleFactor(0.5)
                            }
                        }
                        .frame(width: geo.size.width, height: geo.size.height)
                        .task(id: project.art) { await load(side: geo.size.width) }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
            VStack(alignment: .leading, spacing: 3) {
                Text(project.name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.bone)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(project.note).font(.readout(.caption)).foregroundStyle(Color.faint)
            }
        }
        .contentShape(Rectangle())
    }

    private func load(side: CGFloat) async {
        guard let url = APIClient.shared.artURL(project.art, size: .large) else { cover = nil; return }
        guard let data = try? await session.access({ try await QueueArtLoader.data(from: url, token: $0) }),
              !Task.isCancelled
        else { return }
        cover = QueueArtLoader.image(data, side: side, scale: displayScale)
    }
}

/// An empty tab: a plain sleeve, a title, one line, one button and, when there is one, a quiet link under it.
private struct CollectionsEmpty: View {
    let title: String
    let message: String
    let action: (label: String, enabled: Bool, run: () -> Void)
    var footer: (label: String, run: () -> Void)?

    var body: some View {
        VStack(spacing: 0) {
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                .fill(Color.boothRaised)
                .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
                .frame(width: 180, height: 180)
                .accessibilityHidden(true)
            Text(title).font(.title2.weight(.bold)).foregroundStyle(Color.bone)
                .padding(.top, 32)
            Text(message).font(.subheadline).foregroundStyle(Color.mute)
                .padding(.top, 8)
            Button(action.label, action: action.run)
                .buttonStyle(FloorButtonStyle(prominent: true))
                .disabled(!action.enabled)
                .frame(maxWidth: 280)
                .padding(.top, 24)
                .accessibilityHint(action.enabled ? "" : "Coming soon to the app")
            if let footer {
                Button(footer.label, action: footer.run)
                    .font(.subheadline)
                    .foregroundStyle(Color.mute)
                    .frame(minHeight: 44)
                    .padding(.top, 12)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 48)
        .padding(.horizontal, 16)
    }
}

/// A still grey square and two lines while the grid loads (no shimmer, so nothing moves under Reduce Motion).
private struct SleeveSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                .fill(Color.boothRaised)
                .aspectRatio(1, contentMode: .fit)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 70, height: 10)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 120, height: 14)
        }
        .accessibilityHidden(true)
    }
}

struct CollectionSkeletonRow: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 180, height: 14)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 130, height: 12)
        }
        .padding(.vertical, 6)
        .accessibilityHidden(true)
    }
}

/// A new project, as the website makes it. The name can be left blank: the project then takes the next
/// "FloorTest Project NN" and can be renamed later. The server's own words show if it says no.
private struct NewProjectSheet: View {
    let existing: [String]
    let onMade: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var saving = false
    @State private var problem: String?
    @FocusState private var focused: Bool
    /// The optional cover, as a JPEG; uploaded once the project exists.
    @State private var cover: Data?
    /// Set once the project exists but its cover didn't upload, so a retry only uploads the cover.
    @State private var madeID: Int?

    private var fallback: String { NewCollectionName.defaultProject(existing: existing) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(fallback, text: $name)
                        .font(.body)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit { Task { await save() } }
                        .onChange(of: name) { new in
                            if new.count > NewCollectionName.maxLength { name = String(new.prefix(NewCollectionName.maxLength)) }
                        }
                } footer: {
                    Text("Leave it blank to call it \(fallback). You can rename it later.")
                }
                Section {
                    CoverPickRow(jpeg: $cover)
                }
                if let problem {
                    Text(problem).foregroundStyle(Color.danger)
                }
            }
            .navigationTitle("New project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(madeID == nil ? "Cancel" : "Done") { madeID == nil ? dismiss() : onMade() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button(madeID == nil ? "Create" : "Try again") { Task { await save() } }
                    }
                }
            }
        }
        .onAppear { focused = true }
    }

    private func save() async {
        guard !saving else { return }
        let clean = NewCollectionName.valid(name) ?? fallback
        saving = true
        defer { saving = false }
        do {
            let id: Int
            if let madeID { id = madeID } else {
                id = try await session.access { try await APIClient.shared.createProject(name: clean, token: $0) }.id
                madeID = id
            }
            if let cover {
                _ = try await session.access { try await APIClient.shared.setCover(.project, id: id, jpeg: cover, token: $0) }
            }
            onMade()
        } catch {
            problem = madeID == nil
                ? error.localizedDescription
                : "The project is made, but its cover didn't upload: \(error.localizedDescription)"
        }
    }
}

/// One project folder on the Projects tab: a folder on the sleeve (or its cover), then the name and "3 projects".
private struct FolderCard: View {
    let folder: ProjectFolder
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationLink(value: folder) {
            VStack(alignment: .leading, spacing: 10) {
                Color.boothRaised
                    .aspectRatio(1, contentMode: .fit)
                    .overlay {
                        Image(systemName: "folder.fill")
                            .font(.system(size: 44, weight: .regular))
                            .foregroundStyle(Color.faint)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).strokeBorder(Color.boothLine, lineWidth: 1))
                VStack(alignment: .leading, spacing: 3) {
                    Text(folder.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.bone)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(folder.note).font(.readout(.caption)).foregroundStyle(Color.faint)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Folder \(folder.name), \(folder.note)")
        .accessibilityHint("Opens the folder")
        .accessibilityAddTraits(.isButton)
    }
}

/// One folder's projects, as the same sleeves. Projects go in from their own page (Move to folder).
struct ProjectFolderView: View {
    let folder: ProjectFolder
    let projects: [ProjectSummary]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        GeometryReader { geo in
            let grid = CollectionsGrid(width: geo.size.width, accessibilitySize: typeSize.isAccessibilitySize)
            let columns = Array(repeating: GridItem(.flexible(), spacing: grid.gap, alignment: .top), count: grid.columns)
            ScrollView {
                if projects.isEmpty {
                    Text("Nothing in this folder yet. Open a project and choose Move to folder.")
                        .foregroundStyle(Color.mute)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 16)
                } else {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap + 8) {
                        ForEach(projects) { ProjectCard(project: $0) }
                    }
                    .frame(maxWidth: grid.columns == 1 ? CollectionsGrid.singleColumnMax : .infinity, alignment: .leading)
                    .padding(.top, 8)
                }
            }
            .padding(.horizontal, grid.gutter)
        }
        .background(Color.boothBlack)
        .navigationTitle(folder.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }
}

/// A new project folder, made the way a project is (owner, 8 Dec): the name can be left blank, and the folder then
/// takes the next "FloorTest Folder NN" and can be renamed later. The server's own words show if it says no.
private struct NewFolderSheet: View {
    let existing: [String]
    let onMade: () -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var saving = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    private var fallback: String { NewCollectionName.defaultFolder(existing: existing) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(fallback, text: $name)
                        .font(.body)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit { Task { await save() } }
                        .onChange(of: name) { new in
                            if new.count > NewCollectionName.maxLength { name = String(new.prefix(NewCollectionName.maxLength)) }
                        }
                } footer: {
                    Text("Leave it blank to call it \(fallback). You can rename it later. Move projects in from each project's page.")
                }
                if let problem {
                    Text(problem).foregroundStyle(Color.danger)
                }
            }
            .navigationTitle("New folder")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        Button("Create") { Task { await save() } }
                    }
                }
            }
        }
        .onAppear { focused = true }
    }

    private func save() async {
        guard !saving else { return }
        let clean = NewCollectionName.valid(name) ?? fallback
        saving = true
        defer { saving = false }
        do {
            _ = try await session.access { try await APIClient.shared.createProjectFolder(name: clean, token: $0) }
            onMade()
        } catch {
            problem = error.localizedDescription
        }
    }
}

