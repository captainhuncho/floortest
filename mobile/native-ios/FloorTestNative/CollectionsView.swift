import SwiftUI

/// Your collections, as on the website: name, how many tracks, how many wait and how many you kept. Read-only:
/// collections are made, closed and downloaded on the website for now.
struct CollectionsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var collections: [CollectionSummary]?
    @State private var failed = false

    var body: some View {
        List {
            if let collections {
                if collections.isEmpty {
                    Text("No collections yet. Make one on the FloorTest website and it shows here.")
                        .foregroundStyle(Color.mute)
                        .listRowBackground(Color.boothBlack)
                } else {
                    ForEach(collections) { c in
                        NavigationLink(value: c) { CollectionRow(collection: c) }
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
    }

    private func load() async {
        do {
            collections = try await session.access { try await APIClient.shared.collections(token: $0) }
            failed = false
        } catch {
            if collections == nil { failed = true }
        }
    }
}

private struct CollectionRow: View {
    let collection: CollectionSummary
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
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
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens its tracks")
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
