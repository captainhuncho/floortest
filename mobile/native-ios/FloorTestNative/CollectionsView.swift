import SwiftUI

/// Your collections, as on the website: name, how many tracks, how many wait and how many you kept. Read-only:
/// collections are made, closed and downloaded on the website for now.
struct CollectionsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var collections: [CollectionSummary]?
    @State private var failed = false
    /// The waiting tracks, only for the "3 new" counts; if they don't load, the rows show no count.
    @State private var queue: [FloorTrack]?
    /// Bumped each time the list shows, so counts cleared by opening a collection are re-read.
    @State private var marksRead = 0

    var body: some View {
        List {
            if let collections {
                if collections.isEmpty {
                    Text("No collections yet. Make one on the FloorTest website and it shows here.")
                        .foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(collections) { c in
                        NavigationLink(value: c) { CollectionRow(collection: c, new: newCount(c)) }
                            .listRowBackground(Color.boothCard)
                    }
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Your collections couldn't load. Check your connection and try again.")
                        .foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .listRowBackground(Color.boothBlack)
            } else {
                ForEach(0..<4, id: \.self) { _ in CollectionSkeletonRow().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Collections")
        .navigationBarTitleDisplayMode(.inline)
        .hidingBarTitle()
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
        .navigationDestination(for: CollectionSummary.self) { CollectionDetailView(summary: $0) }
        .refreshable { await load() }
        .task { if collections == nil { await load() } }
        .onAppear { marksRead += 1 }
    }

    private func newCount(_ c: CollectionSummary) -> Int {
        _ = marksRead
        return FloorBanners.count(collection: c.name, queue: queue, since: NewTrackMarks.standard.since)
    }

    private func load() async {
        do {
            collections = try await session.access { try await APIClient.shared.collections(token: $0) }
            failed = false
        } catch {
            if collections == nil { failed = true }
        }
        queue = (try? await session.access { try await APIClient.shared.queue(token: $0) }) ?? queue
    }
}

private struct CollectionRow: View {
    let collection: CollectionSummary
    let new: Int
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        HStack(spacing: 12) {
            details
            if new > 0 { NewCountChip(text: "\(new) new") }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens its tracks")
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 4) {
            // At the largest text sizes the whole name shows, so it isn't cut to a word or two.
            Text(collection.name).font(.body.weight(.semibold)).foregroundStyle(Color.bone)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            Text(collection.summary).font(.footnote).foregroundStyle(Color.mute)
            if let closesAt = collection.closesAt, !collection.closed {
                Text("Closes \(ReceiptDate.day(closesAt))").font(.readout(.caption)).foregroundStyle(Color.faint)
            }
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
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
