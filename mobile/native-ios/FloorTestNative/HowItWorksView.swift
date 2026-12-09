import SwiftUI

/// How FloorTest works: the website's five tour steps and the one thing to do next, as a plain native page.
struct HowItWorksView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(Array(HowItWorks.steps.enumerated()), id: \.element.id) { index, step in
                    VStack(alignment: .leading, spacing: 8) {
                        Eyebrow("Step \(index + 1) of \(HowItWorks.steps.count)")
                        Text(step.title).font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
                        ForEach(step.lines, id: \.self) { line in
                            Text(line).font(.subheadline).foregroundStyle(Color.mute)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .background(Color.boothCard)
                    .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                    .accessibilityElement(children: .combine)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text(HowItWorks.finish.title).font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
                    Text(HowItWorks.finish.line).font(.subheadline).foregroundStyle(Color.mute)
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 8)
            }
            .padding(16)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Color.boothBlack)
        .navigationTitle("How FloorTest works")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Color.boothBlack, for: .navigationBar)
    }
}
