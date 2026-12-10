import SwiftUI
import PhotosUI
import UIKit

/// The second step of Delete account (settings-spec.md, PR 9): the person types DELETE FLOORTEST themselves (never
/// filled in), and the danger button works only once it matches. The two-step code field shows only after the server
/// asks for it. Any failure says nothing has been deleted.
struct DeleteAccountSheet: View {
    let deleted: () async -> Void
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""
    @State private var code = ""
    @State private var needsCode = false
    @State private var working = false
    @State private var error: String?
    @FocusState private var focus: Field?

    private enum Field { case phrase, code }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(DeleteAccount.firstMessage).font(.subheadline).foregroundStyle(Color.mute)
                        .listRowBackground(Color.clear)
                }
                Section {
                    TextField(DeleteAccount.phrase, text: $typed)
                        .font(.system(size: 17, design: .monospaced))
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .focused($focus, equals: .phrase)
                        .submitLabel(.done)
                        .frame(minHeight: 44)
                        .accessibilityLabel("Type DELETE FLOORTEST")
                } header: {
                    Text(DeleteAccount.secondMessage)
                }
                .listRowBackground(Color.boothCard)
                if needsCode {
                    Section {
                        TextField("Two-step code", text: $code)
                            .font(.system(size: 17))
                            .keyboardType(.numberPad)
                            .textContentType(.oneTimeCode)
                            .focused($focus, equals: .code)
                            .frame(minHeight: 44)
                    } header: {
                        Text("Two-step code")
                    }
                    .listRowBackground(Color.boothCard)
                }
                // App Store subscriptions don't end with the account (board #486): say so above the button.
                Section {
                    Link(destination: DeleteAccount.manageSubscriptionsURL) {
                        Text(DeleteAccount.manageSubscriptions).font(.footnote.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .foregroundStyle(Color.bone)
                    .accessibilityHint(DeleteAccount.manageSubscriptionsHint)
                    .listRowBackground(Color.clear)
                } header: {
                    Text(DeleteAccount.subscriptionNote).font(.footnote).foregroundStyle(Color.mute).textCase(nil)
                }
                Section {
                    if let error {
                        Text(verbatim: error).font(.footnote).foregroundStyle(Color.danger)
                            .listRowBackground(Color.clear)
                    }
                    Button(role: .destructive) { Task { await delete() } } label: {
                        Text(working ? "Deleting…" : DeleteAccount.button)
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .foregroundStyle(canDelete ? Color.danger : Color.faint)
                    .disabled(!canDelete)
                    .listRowBackground(Color.boothCard)
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Color.boothBlack)
            .navigationTitle(DeleteAccount.secondTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(working) }
            }
        }
        .interactiveDismissDisabled(working)
    }

    private var canDelete: Bool {
        DeleteAccount.matches(typed) && !working && (!needsCode || !code.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private func delete() async {
        guard canDelete else { return }
        working = true
        error = nil
        let sentCode = needsCode ? code.trimmingCharacters(in: .whitespaces) : nil
        let phrase = typed
        do {
            try await session.access {
                try await APIClient.shared.deleteAccount(confirm: phrase, code: sentCode, token: $0)
            }
            working = false
            dismiss()
            await deleted()
        } catch FloorTestError.needsCode(let m) {
            working = false
            // The first ask carries no code, so the server's "didn't work" would mislead: show the plain prompt.
            error = sentCode == nil ? DeleteAccount.codePrompt : DeleteAccount.failureMessage(FloorTestError.needsCode(m))
            needsCode = true
            focus = .code
        } catch {
            working = false
            self.error = DeleteAccount.failureMessage(error)
        }
    }
}

/// The round profile picture, or the initials until there is one (or while it loads, or if it can't).
struct ProfilePictureView: View {
    let url: URL?
    let initials: String
    var size: CGFloat = 56
    /// Grows with the person's text size, as the initials circle did.
    @ScaledMetric private var scale: CGFloat = 1

    var body: some View {
        Circle().fill(Color.boothRaised)
            .overlay {
                if let url {
                    AsyncImage(url: url) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { letters }
                    }
                } else { letters }
            }
            .clipShape(Circle())
            .frame(width: size * scale, height: size * scale)
            .accessibilityHidden(true)
    }

    private var letters: some View { Text(initials).font(.headline).foregroundStyle(Color.bone) }
}

/// Turns a picked photo into the JPEG the server takes: centred square, at most 1600 px, quality 0.85, upright.
enum ProfilePictureImage {
    static func jpeg(from data: Data) -> Data? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let size = image.size
        let crop = ProfilePicture.squareCrop(width: size.width, height: size.height)
        let side = ProfilePicture.outputSide(for: crop.side)
        let scale = side / crop.side
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let square = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            // Drawing the UIImage (not its CGImage) keeps the photo the right way up.
            image.draw(in: CGRect(x: -crop.x * scale, y: -crop.y * scale, width: size.width * scale, height: size.height * scale))
        }
        return square.jpegData(compressionQuality: ProfilePicture.quality)
    }
}

extension SettingsProfile {
    /// The same profile with a new picture path.
    func withImage(_ url: String?) -> SettingsProfile {
        SettingsProfile(firstName: firstName, lastName: lastName, name: name, handle: handle, verified: verified, imageUrl: url)
    }
}
