import SwiftUI

/// Your sends, newest first, each with the latest step, as the website's Sent history. Read-only: the list comes from
/// GET /api/v1/sends, which never includes the receiver's decision.
struct SentView: View {
    @EnvironmentObject var session: SessionStore
    @State private var sends: [SentTrack]?
    @State private var failed = false

    var body: some View {
        List {
            if let sends {
                // The counts line heads the rows' own section, so the list adds no section gap above it.
                Section {
                    if sends.isEmpty {
                        EmptySent().listRowBackground(Color.boothBlack)
                    } else {
                        ForEach(sends) { s in
                            NavigationLink(value: s) { SentRow(send: s) }
                                .listRowBackground(Color.boothCard)
                                .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
                        }
                    }
                } header: {
                    Text(Receipt.counts(sends)).font(.footnote).foregroundStyle(Color.faint).textCase(nil)
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Your sends couldn't load. Check your connection and try again.")
                        .foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: false))
                }
                .listRowBackground(Color.boothBlack)
            } else {
                ForEach(0..<4, id: \.self) { _ in SkeletonRow().listRowBackground(Color.boothCard) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.boothBlack)
        .navigationTitle("Sent")
        .navigationDestination(for: SentTrack.self) { ReceiptView(send: $0) }
        .refreshable { await load() }
        .task { if sends == nil { await load() } }
    }

    private func load() async {
        do {
            let list = try await session.access { try await APIClient.shared.sends(token: $0) }
            sends = list.sorted { $0.sentAt > $1.sentAt }
            failed = false
        } catch {
            if sends == nil { failed = true }
        }
    }
}

extension SentTrack: Hashable {
    func hash(into h: inout Hasher) { h.combine(token) }
}

private struct SentRow: View {
    let send: SentTrack
    var body: some View {
        let step = Receipt.latest(send)
        VStack(alignment: .leading, spacing: 4) {
            Text(send.title).font(.body.weight(.semibold)).foregroundStyle(Color.bone).lineLimit(1)
            Text("to \(send.receiver)").font(.subheadline).foregroundStyle(Color.mute).lineLimit(1)
            HStack(spacing: 6) {
                StepDot(lit: step.lit)
                Text(step.label).font(.footnote).foregroundStyle(step.lit ? Color.bone : Color.faint)
                Text("· \(ReceiptDate.day(step.at))").font(.readout(.caption)).foregroundStyle(Color.faint)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens its receipt")
    }
}

/// Nothing sent yet: one line and the faint sample receipt, Delivered lit.
private struct EmptySent: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Nothing sent yet. Each track you send gets a receipt here.").foregroundStyle(Color.mute)
            HStack(spacing: 6) {
                ForEach(Array(["Delivered", "Listened", "Downloaded", "Replied", "Played out"].enumerated()), id: \.offset) { i, label in
                    HStack(spacing: 4) {
                        StepDot(lit: i == 0)
                        Text(label).font(.caption2).foregroundStyle(Color.faint)
                    }
                }
            }
            .opacity(0.7)
            .accessibilityHidden(true)
        }
        .padding(.vertical, 8)
    }
}

private struct SkeletonRow: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 180, height: 14)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 120, height: 12)
            RoundedRectangle(cornerRadius: 4).fill(Color.boothRaised).frame(width: 90, height: 10)
        }
        .padding(.vertical, 6)
        .accessibilityHidden(true)
    }
}

struct StepDot: View {
    let lit: Bool
    var body: some View {
        Circle()
            .fill(lit ? Color.bone : Color.clear)
            .overlay(Circle().stroke(lit ? Color.bone : Color.boothField, lineWidth: 1.5))
            .frame(width: 8, height: 8)
            .accessibilityHidden(true)
    }
}

/// "Mon 16 Nov" (the year when it isn't this year) and "18:42", in the phone's own time zone.
enum ReceiptDate {
    private static let dayThisYear = format("EEE d MMM")
    private static let dayOtherYear = format("EEE d MMM yyyy")
    private static let clock = format("HH:mm")

    static func day(_ ms: Double) -> String {
        let d = Date(timeIntervalSince1970: ms / 1000)
        let same = Calendar.current.component(.year, from: d) == Calendar.current.component(.year, from: Date())
        return (same ? dayThisYear : dayOtherYear).string(from: d)
    }

    static func moment(_ ms: Double) -> String {
        "\(day(ms)) · \(clock.string(from: Date(timeIntervalSince1970: ms / 1000)))"
    }

    private static func format(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.setLocalizedDateFormatFromTemplate(pattern)
        return f
    }
}
