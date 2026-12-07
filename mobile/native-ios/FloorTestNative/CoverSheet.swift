import PhotosUI
import SwiftUI
import UIKit

// MARK: Cover sheet (owner, 7 Dec: the [untitled] Cover flow)

private func coverColour(_ hex: UInt32) -> UIColor {
    UIColor(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}

/// A colour cover from `CoverGradient`, top-left to bottom-right.
struct CoverGradientView: View {
    let index: Int

    var body: some View {
        let pair = CoverGradient.palette[index]
        LinearGradient(colors: [Color(coverColour(pair.0)), Color(coverColour(pair.1))],
                       startPoint: .topLeading, endPoint: .bottomTrailing)
    }
}

/// Draws a colour cover as an image, to upload as the cover or to export.
enum CoverRender {
    static func image(gradient index: Int, side: CGFloat = 1000) -> UIImage {
        let pair = CoverGradient.palette[index]
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { drawing in
            let colours = [coverColour(pair.0).cgColor, coverColour(pair.1).cgColor] as CFArray
            guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colours, locations: [0, 1])
            else { return }
            drawing.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: side, y: side), options: [])
        }
    }

    static func jpeg(gradient index: Int) -> Data? {
        image(gradient: index).jpegData(compressionQuality: 0.9)
    }
}

/// Tapping a callout's or project's cover opens this sheet: the cover large, Options (Export, Delete) or Export under
/// it, the covers to pick between, and Add photo, which opens Camera, Library and Featured. Changes upload at once;
/// the server checks who may and its words show if it says no.
struct CoverSheet: View {
    let kind: CoverUpload.Kind
    let id: Int
    let art: String?
    let canRemove: Bool
    @Binding var busy: Bool
    let onChange: (String?) -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    /// A change made in this sheet (nil inside: deleted); until then `art`.
    @State private var changed: String??
    @State private var artData: Data?
    @State private var adding = false
    @State private var item: PhotosPickerItem?
    @State private var libraryOpen = false
    @State private var cameraOpen = false
    @State private var featuredOpen = false
    @State private var optionsOpen = false
    @State private var deleteAfterOptions = false
    @State private var confirmDelete = false
    @State private var problem: String?

    private var current: String? { changed ?? art }
    private var hasArt: Bool { current != nil }
    /// A callout's list cover may be a track's art, which isn't the callout's to delete; one set here always is.
    private var canDelete: Bool { hasArt && (canRemove || changed != nil) }
    private var seedIndex: Int { CoverGradient.index(for: id) }
    private var shownImage: UIImage? { artData.flatMap(UIImage.init(data:)) }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Cover").font(.largeTitle.weight(.bold)).foregroundStyle(Color.bone)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Done") { dismiss() }
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.bone)
                    .padding(.horizontal, 18)
                    .frame(minHeight: 44)
                    .background(Color.boothRaised, in: Capsule())
            }
            Spacer(minLength: 16)
            preview
            caption.padding(.top, 14)
            if let problem {
                Text(problem).font(.footnote).foregroundStyle(Color.danger)
                    .multilineTextAlignment(.center).padding(.top, 8)
            }
            Spacer(minLength: 16)
            strip.padding(.bottom, 20)
            addButtons
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.boothPanel.ignoresSafeArea())
        .task(id: current) { await loadArt() }
        .photosPicker(isPresented: $libraryOpen, selection: $item, matching: .images)
        .onChange(of: item) { new in
            guard let new else { return }
            item = nil
            Task { await upload(await CoverPhoto.load(new)) }
        }
        .fullScreenCover(isPresented: $cameraOpen) {
            CameraPicker { photo in
                cameraOpen = false
                guard let photo else { return }
                Task { await upload(photo.jpegData(compressionQuality: 0.95).flatMap(CoverPhoto.jpeg(from:))) }
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $featuredOpen) {
            FeaturedCovers { index in Task { await upload(CoverRender.jpeg(gradient: index)) } }
        }
        .sheet(isPresented: $optionsOpen, onDismiss: {
            if deleteAfterOptions { deleteAfterOptions = false; withoutSlide { confirmDelete = true } }
        }) {
            options
        }
        .ftDialog(isPresented: $confirmDelete) {
            FTDialogCard(title: "Delete cover?", message: "This can't be undone.", primaryTitle: "Delete",
                         destructive: true, busy: busy,
                         onPrimary: { Task { await remove() } },
                         onCancel: { withoutSlide { confirmDelete = false } }) { EmptyView() }
        }
    }

    private var preview: some View {
        ZStack {
            if hasArt {
                Color.boothRaised
                if let shownImage { Image(uiImage: shownImage).resizable().scaledToFill() }
            } else {
                CoverGradientView(index: seedIndex)
            }
            if busy { ProgressView().tint(Color.bone) }
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: 340)
        .clipShape(RoundedRectangle(cornerRadius: Radius.sheet, style: .continuous))
        .shadow(color: .black.opacity(0.18), radius: 18, y: 8)
        .accessibilityElement()
        .accessibilityLabel(hasArt ? "Your cover" : "Colour cover")
    }

    private var caption: some View {
        HStack(spacing: 6) {
            Text(hasArt ? "Your cover" : "Colour cover").foregroundStyle(Color.mute)
            if hasArt {
                Button("Options") { optionsOpen = true }
                    .fontWeight(.semibold).foregroundStyle(Color.bone)
                    .frame(minHeight: 44)
            } else {
                exportLink { Text("Export").fontWeight(.semibold).foregroundStyle(Color.bone).frame(minHeight: 44) }
            }
        }
        .font(.subheadline)
    }

    /// The covers to pick between: yours (if any), then the colour cover this page always falls back to.
    private var strip: some View {
        HStack(spacing: 12) {
            if hasArt {
                thumb(selected: true) {
                    ZStack {
                        Color.boothRaised
                        if let shownImage { Image(uiImage: shownImage).resizable().scaledToFill() }
                    }
                }
                .accessibilityLabel("Your cover, chosen")
            }
            Button {
                if canDelete { withoutSlide { confirmDelete = true } }
            } label: {
                thumb(selected: !hasArt) { CoverGradientView(index: seedIndex) }
            }
            .buttonStyle(.plain)
            .disabled(hasArt && !canDelete)
            .accessibilityLabel(hasArt ? "Colour cover. Deletes your cover to use it" : "Colour cover, chosen")
        }
    }

    private func thumb<Face: View>(selected: Bool, @ViewBuilder face: () -> Face) -> some View {
        face()
            .frame(width: 44, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .padding(4)
            .overlay {
                if selected {
                    RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.bone, lineWidth: 3)
                }
            }
            .frame(minWidth: 52, minHeight: 52)
    }

    @ViewBuilder private var addButtons: some View {
        if adding {
            HStack(spacing: 10) {
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    Button { cameraOpen = true } label: { Label("Camera", systemImage: "camera").coverPill() }
                }
                Button { libraryOpen = true } label: { Label("Library", systemImage: "photo.on.rectangle").coverPill() }
                Button { featuredOpen = true } label: { Label("Featured", systemImage: "star").coverPill() }
            }
            .buttonStyle(.plain)
            .disabled(busy)
        } else {
            Button { adding = true } label: { Label("Add photo", systemImage: "plus").coverPill() }
                .buttonStyle(.plain)
                .disabled(busy)
        }
    }

    private var options: some View {
        VStack(spacing: 12) {
            exportLink { Text("Export cover").coverPill() }
            if canDelete {
                Button {
                    deleteAfterOptions = true
                    optionsOpen = false
                } label: { Text("Delete cover").coverPill(text: Color.danger) }
                    .buttonStyle(.plain)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.boothPanel.ignoresSafeArea())
        .presentationDetents([.height(canDelete ? 180 : 116)])
        .presentationDragIndicator(.visible)
    }

    /// Shares the cover shown: yours, or the colour cover drawn at full size.
    @ViewBuilder private func exportLink<Face: View>(@ViewBuilder face: () -> Face) -> some View {
        let picture = hasArt ? shownImage : CoverRender.image(gradient: seedIndex)
        if let picture {
            let image = Image(uiImage: picture)
            ShareLink(item: image, preview: SharePreview("Cover", image: image)) { face() }
        }
    }

    private func loadArt() async {
        guard let url = APIClient.shared.artURL(current) else { artData = nil; return }
        artData = try? await session.access { try await QueueArtLoader.data(from: url, token: $0) }
    }

    private func upload(_ jpeg: Data?) async {
        guard let jpeg else { problem = CoverPhoto.unreadable; return }
        busy = true
        defer { busy = false }
        do {
            let new = try await session.access { try await APIClient.shared.setCover(kind, id: id, jpeg: jpeg, token: $0) }
            problem = nil
            adding = false
            changed = .some(new)
            onChange(new)
        } catch {
            problem = error.localizedDescription
        }
    }

    private func remove() async {
        busy = true
        defer { busy = false }
        do {
            try await session.access { try await APIClient.shared.removeCover(kind, id: id, token: $0) }
            problem = nil
            changed = .some(nil)
            onChange(nil)
            withoutSlide { confirmDelete = false }
        } catch {
            problem = error.localizedDescription
            withoutSlide { confirmDelete = false }
        }
    }
}

/// Featured: the colour covers in a grid. Tapping one shows it large with Select.
struct FeaturedCovers: View {
    let onSelect: (Int) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var previewing: Int?
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 4)

    var body: some View {
        ZStack {
            VStack(spacing: 20) {
                ZStack {
                    Text("Featured").font(.headline).foregroundStyle(Color.bone).accessibilityAddTraits(.isHeader)
                    HStack { Spacer(); closeButton { dismiss() } }
                }
                ScrollView {
                    LazyVGrid(columns: columns, spacing: 12) {
                        ForEach(CoverGradient.palette.indices, id: \.self) { index in
                            Button { previewing = index } label: {
                                CoverGradientView(index: index)
                                    .aspectRatio(1, contentMode: .fit)
                                    .clipShape(RoundedRectangle(cornerRadius: Radius.panel, style: .continuous))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Colour cover \(index + 1)")
                        }
                    }
                }
            }
            .padding(24)
            if let previewing {
                VStack(spacing: 0) {
                    HStack { Spacer(); closeButton { self.previewing = nil } }
                    Spacer()
                    CoverGradientView(index: previewing)
                        .aspectRatio(1, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                        .accessibilityLabel("Colour cover \(previewing + 1)")
                    Spacer()
                    Button {
                        onSelect(previewing)
                        dismiss()
                    } label: {
                        Text("Select").font(.body.weight(.semibold)).foregroundStyle(Color.onPrimary)
                            .frame(maxWidth: .infinity, minHeight: 52)
                            .background(Color.primary, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                .padding(24)
                .background(Color.boothPanel.ignoresSafeArea())
            }
        }
        .background(Color.boothPanel.ignoresSafeArea())
    }

    private func closeButton(_ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: "xmark").font(.body.weight(.semibold)).foregroundStyle(Color.bone)
                .frame(width: 44, height: 44)
                .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: Radius.panel, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close")
    }
}

/// The system camera, for taking a cover photo. Shown only on devices that have one.
struct CameraPicker: UIViewControllerRepresentable {
    let onPhoto: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onPhoto: onPhoto) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onPhoto: (UIImage?) -> Void
        init(onPhoto: @escaping (UIImage?) -> Void) { self.onPhoto = onPhoto }

        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onPhoto(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onPhoto(nil) }
    }
}

private extension View {
    /// A full-width soft button face, 52 pt tall.
    func coverPill(text: Color = Color.bone) -> some View {
        font(.body.weight(.semibold))
            .foregroundStyle(text)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(Color.boothRaised, in: RoundedRectangle(cornerRadius: Radius.panel, style: .continuous))
            .contentShape(Rectangle())
    }
}
