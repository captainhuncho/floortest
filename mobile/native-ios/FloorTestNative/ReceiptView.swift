import SwiftUI

/// One send's receipt, as the website's receipt page: "Private receipt", the track, then "What's happened" (the
/// newest step lime, steps not reached yet hollow) with "What these mean" folded inside.
struct ReceiptView: View {
    let send: SentTrack
    @State private var showMeanings = false

    var body: some View {
        let steps = Receipt.steps(send)
        let newest = steps.lastIndex { $0.at != nil }
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Eyebrow("Private receipt")
                    Text(send.title).font(.headline28).foregroundStyle(Color.bone)
                    Text("\(send.artist) · to \(send.receiver)").font(.subheadline).foregroundStyle(Color.mute)
                }
                VStack(alignment: .leading, spacing: 12) {
                    Text("What's happened").font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                        StepRow(step: step, newest: i == newest, note: i == 0 ? "to \(send.receiver)'s desk" : step.label == "Replied" && step.at != nil ? "The message is in your email." : nil)
                    }
                    if send.notListened && send.listenedAt == nil {
                        Text("Not listened to in \(Receipt.unheardDays) days").font(.footnote).foregroundStyle(Color.faint)
                    }
                    Divider().overlay(Color.boothLine)
                    DisclosureGroup(isExpanded: $showMeanings) {
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(steps, id: \.label) { s in Meaning(term: s.label, text: s.means) }
                            Meaning(term: "Kept or not", text: Receipt.keptMeans)
                        }
                        .padding(.top, 8)
                    } label: {
                        Text("What these mean").font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                    }
                    .tint(Color.mute)
                    .frame(minHeight: 44)
                }
                .padding(16)
                .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card))
                .overlay(RoundedRectangle(cornerRadius: Radius.card).stroke(Color.boothLine))
                Text("Only \(send.receiver) can hear or download your file. It's never shared publicly.")
                    .font(.footnote).foregroundStyle(Color.faint)
            }
            .padding(16)
            .frame(maxWidth: 600)
            .frame(maxWidth: .infinity)
        }
        .background(Color.boothBlack.ignoresSafeArea())
        .navigationTitle("Receipt")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct StepRow: View {
    let step: Receipt.Step
    let newest: Bool
    let note: String?
    var body: some View {
        let reached = step.at != nil
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Circle()
                .fill(newest ? Color.cueLimeText : reached ? Color.bone : Color.clear)
                .overlay(Circle().stroke(reached ? Color.clear : Color.boothField, lineWidth: 1.5))
                .frame(width: 10, height: 10)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.label).font(.subheadline.weight(reached ? .semibold : .regular))
                    .foregroundStyle(newest ? Color.cueLimeText : reached ? Color.bone : Color.faint)
                if reached, let note { Text(note).font(.caption).foregroundStyle(Color.faint) }
            }
            Spacer()
            if let at = step.at {
                Text(ReceiptDate.moment(at)).font(.readout(.caption)).foregroundStyle(Color.faint)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(reached ? "Done" : "Not yet")
    }
}

private struct Meaning: View {
    let term: String, text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(term).font(.caption.weight(.semibold)).foregroundStyle(Color.mute)
            Text(text).font(.caption).foregroundStyle(Color.faint)
        }
    }
}
