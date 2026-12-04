import SwiftUI
import UIKit

/// Your collections as a grid of sleeves (collections-spec, Direction 1 "Sleeve"): the cover is the card, with the
/// status, name and one note printed on it, and a play button on every cover. Tap the card to open it, tap play to
/// hear its newest track. Callouts and Projects sit behind the website's boxed switch; Projects aren't in the app yet.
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
    @State private var offline = false
    @State private var opened: CollectionSummary?
    @State private var addOpen = false
    /// The collection whose newest track the player started from here, and that track.
    @State private var started: (collection: Int, track: Int)?
    @State private var loadingPlay: Int?
    @State private var playError: String?

    var body: some View {
        GeometryReader { geo in
            let grid = CollectionsGrid(width: geo.size.width, accessibilitySize: typeSize.isAccessibilitySize)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    controls
                    if offline {
                        Text("You're offline. Showing what was saved.")
                            .font(.footnote).foregroundStyle(Color.mute)
                    }
                    if let playError {
                        Text(playError).font(.footnote).foregroundStyle(Color.danger)
                    }
                    switch tab {
                    case .callouts: callouts(grid)
                    case .projects:
                        EmptyCollections(title: "Projects aren't in the app yet", message: "Open them on the website for now.",
                                         onWebsite: openWebsite)
                    }
                }
                .padding(.horizontal, grid.gutter)
                .padding(.vertical, 8)
            }
        }
        .background(Color.boothBlack)
        .navigationTitle("Collections")
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .navigationDestination(isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } })) {
            if let opened { CollectionDetailView(summary: opened) }
        }
        .sheet(isPresented: $addOpen) { NewCalloutSheet(onWebsite: openWebsite) }
        .refreshable { await load() }
        .task { if collections == nil { await load() } }
    }

    // MARK: Switch, sort and Add

    @ViewBuilder private var controls: some View {
        let isPad = sizeClass == .regular
        let layout = isPad && !typeSize.isAccessibilitySize
            ? AnyLayout(HStackLayout(alignment: .center, spacing: 12)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        layout {
            CollectionSwitch(tab: $tab, counts: [.callouts: collections?.count])
                .frame(maxWidth: isPad ? 260 : .infinity)
            HStack(spacing: 12) {
                if tab == .callouts, collections?.isEmpty == false {
                    sortMenu
                }
                Spacer(minLength: 0)
                if CollectionsAdd.visible {
                    Button { addOpen = true } label: {
                        Label("Add", systemImage: "plus").font(.body.weight(.semibold))
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .foregroundStyle(Color.onPrimary)
                            .background(Color.primary, in: Capsule())
                    }
                    .accessibilityLabel("Add a callout")
                }
            }
        }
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
            .foregroundStyle(Color.bone)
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
                EmptyCollections(title: "No callouts yet", message: "A callout is a collection your link sends tracks into.",
                                 showsCrest: true, onWebsite: openWebsite)
            } else {
                LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap) {
                    ForEach(sort.apply(collections)) { c in
                        SleeveCard(
                            collection: c,
                            playing: isPlaying(c),
                            loading: loadingPlay == c.id,
                            canPlay: !offline,
                            onOpen: { opened = c },
                            onPlay: { Task { await play(c) } }
                        )
                    }
                    if CollectionsAdd.visible { GhostTile { addOpen = true } }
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
            LazyVGrid(columns: columns, alignment: .leading, spacing: grid.gap) {
                ForEach(0..<6, id: \.self) { _ in SleeveSkeleton() }
            }
            .frame(maxWidth: maxWidth, alignment: .leading)
        }
    }

    // MARK: Loading and playing

    private func load() async {
        do {
            collections = try await session.access { try await APIClient.shared.collections(token: $0) }
            failed = false
            offline = false
        } catch {
            if collections == nil { failed = true } else { offline = error is URLError }
        }
    }

    private func isPlaying(_ c: CollectionSummary) -> Bool {
        guard let started, started.collection == c.id else { return false }
        return player.trackID == started.track && player.playing
    }

    /// One tap: pause or resume what this cover started, otherwise play the collection's newest track (the app has
    /// no play queue yet, collections-spec decision 9a).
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
            let url = try await session.access { try await APIClient.shared.audioURL(trackID: newest.id, token: $0) }
            player.toggle(newest.floorTrack, url: url)
            started = (c.id, newest.id)
            playError = nil
        } catch {
            playError = "\(c.name) couldn't play. Try again."
        }
    }

    private func openWebsite() { openURL(CollectionsWebsite.url(host: APIClient.shared.host)) }
}

enum CollectionsTab: String, CaseIterable, Hashable {
    case callouts = "Callouts"
    case projects = "Projects"
}

/// The website's boxed Callouts / Projects switch (CollectionsTabs.tsx): 52 pt, the selected segment a neutral
/// raised fill, never green. Tap only; it slides in 0.2 s, or at once under Reduce Motion.
private struct CollectionSwitch: View {
    @Binding var tab: CollectionsTab
    let counts: [CollectionsTab: Int?]
    @Namespace private var selection
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 4) {
            ForEach(CollectionsTab.allCases, id: \.self) { item in
                let selected = item == tab
                Button {
                    guard !selected else { return }
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { tab = item }
                    let count = (counts[item] ?? nil).map { ", \($0)" } ?? ""
                    UIAccessibility.post(notification: .announcement, argument: "\(item.rawValue)\(count)")
                } label: {
                    Text(item.rawValue)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selected ? Color.bone : Color.mute)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background {
                            if selected {
                                RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.boothRaised)
                                    .matchedGeometryEffect(id: "segment", in: selection)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityHint(selected ? "" : "Shows your \(item.rawValue.lowercased())")
            }
        }
        .padding(4)
        .frame(minHeight: 52)
        .background(Color.boothCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Collections")
    }
}

/// One collection as a sleeve. With no cover art (all of them until the server sends covers) it's the card fill
/// with three drawn rings that echo the crest dial; the words sit at the bottom in the theme's ink.
private struct SleeveCard: View {
    let collection: CollectionSummary
    let playing: Bool
    let loading: Bool
    let canPlay: Bool
    let onOpen: () -> Void
    let onPlay: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            ZStack(alignment: .bottomLeading) {
                // Square at every size; grows taller only when large text needs the room.
                Color.clear.aspectRatio(1, contentMode: .fit)
                words.padding(10).padding(.top, 52)
            }
            .frame(maxWidth: .infinity)
            .background(NoArtRings())
            .background(Color.boothCard)
            .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                    .strokeBorder(playing ? Color.bone : Color.boothLine, lineWidth: playing ? 2 : 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            if collection.tracks > 0 { playButton.padding(8) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(collection.spokenLabel(closesDay: collection.closesAt.map(ReceiptDate.day)))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onOpen() }
        .accessibilityAction(named: playing ? "Pause" : "Play") { if canPlay, collection.tracks > 0 { onPlay() } }
        .accessibilityAction(named: "Open") { onOpen() }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(collection.status.label)
                .font(.readout(.caption2)).tracking(0.8)
                .foregroundStyle(Color.mute)
            Text(collection.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.bone)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if let note = collection.cardNote() {
                Text(noteText(note))
                    .font(.readout(.caption2))
                    .foregroundStyle(Color.mute)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func noteText(_ note: CollectionSummary.CardNote) -> String {
        switch note {
        case .waiting(let n): "\(n) waiting"
        case .closes(let ms): "Closes \(ReceiptDate.day(ms))"
        }
    }

    private var playButton: some View {
        Button(action: onPlay) {
            ZStack {
                Circle().fill(Color.primary)
                if loading {
                    ProgressView().tint(Color.onPrimary)
                } else {
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color.onPrimary)
                }
            }
            .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .disabled(!canPlay || loading)
        .opacity(canPlay ? 1 : 0.5)
        .accessibilityLabel("\(playing ? "Pause" : "Play") \(collection.name)")
    }
}

/// Three concentric rings (70, 46 and 22 % of the side) and an 8 pt dot, in the field grey at 40 %. Drawn, so they
/// follow both themes. No gradient, no scrim.
private struct NoArtRings: View {
    var body: some View {
        GeometryReader { geo in
            let side = geo.size.width
            ZStack {
                ForEach([0.70, 0.46, 0.22], id: \.self) { share in
                    Circle().stroke(Color.boothField.opacity(0.4), lineWidth: 2)
                        .frame(width: side * share, height: side * share)
                }
                Circle().fill(Color.boothField.opacity(0.4)).frame(width: 8, height: 8)
            }
            .frame(width: side, height: side)
        }
        .accessibilityHidden(true)
    }
}

/// The dashed "New callout" tile at the end of the grid. Hidden with Add until the create routes exist.
private struct GhostTile: View {
    let onAdd: () -> Void
    var body: some View {
        Button(action: onAdd) {
            VStack(spacing: 8) {
                Image(systemName: "plus").font(.title2.weight(.semibold))
                Text("New callout").font(.subheadline.weight(.semibold))
            }
            .foregroundStyle(Color.mute)
            .frame(maxWidth: .infinity)
            .aspectRatio(1, contentMode: .fit)
            .overlay(
                RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
                    .strokeBorder(Color.boothField, style: StrokeStyle(lineWidth: 1.5, dash: [6, 4]))
            )
            .contentShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("New callout")
    }
}

/// The only thing the Callouts tab can add is a callout, so Add opens this straight away, with no one-item menu.
/// The app can't make one yet, so it hands over to the website.
private struct NewCalloutSheet: View {
    let onWebsite: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("New callout").font(.headline28).foregroundStyle(Color.bone)
            Text("Callouts are made on the website for now. It opens on your Collections page.")
                .foregroundStyle(Color.mute)
            Button("Open the website") { dismiss(); onWebsite() }
                .buttonStyle(FloorButtonStyle(prominent: true))
            Button("Not now") { dismiss() }
                .buttonStyle(FloorButtonStyle(prominent: false))
        }
        .padding(24)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color.boothPanel)
        .presentationDetents([.medium, .large])
    }
}

private struct EmptyCollections: View {
    let title: String
    let message: String
    var showsCrest = false
    let onWebsite: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            if showsCrest {
                Image("Crest").resizable().frame(width: 64, height: 64).accessibilityHidden(true)
            }
            Text(title).font(.headline).foregroundStyle(Color.bone)
            Text(message).font(.subheadline).foregroundStyle(Color.mute)
            Button("Open the website", action: onWebsite)
                .buttonStyle(FloorButtonStyle(prominent: false))
                .frame(maxWidth: 320)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
    }
}

/// A still grey square while the grid loads (no shimmer, so nothing moves under Reduce Motion either).
private struct SleeveSkeleton: View {
    var body: some View {
        RoundedRectangle(cornerRadius: Radius.card, style: .continuous)
            .fill(Color.boothRaised)
            .aspectRatio(1, contentMode: .fit)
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
