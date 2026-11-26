import SwiftUI
import WebKit

/// Accept the Terms (owner, 15 Nov: nobody gets in without agreeing). The full text is the page the server names;
/// the tick label is the website's own, word for word. The box starts unticked. Terms that can't be loaded or saved
/// keep the person here, with Sign out always in reach.
struct TermsView: View {
    @EnvironmentObject var session: SessionStore
    @State private var screen: TermsScreen?
    @State private var ticked = false
    @State private var saving = false

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                switch screen {
                case nil:
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                case .blocked(let message):
                    Spacer()
                    Text(message).foregroundStyle(Color.mute)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(FloorButtonStyle(prominent: true))
                    Spacer()
                case .show(let hash, let url, let changed):
                    if changed { Text("The Terms have changed").font(.headline).foregroundStyle(Color.bone) }
                    TermsPage(url: url)
                        .overlay(RoundedRectangle(cornerRadius: Radius.card, style: .continuous).stroke(Color.boothLine, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: Radius.card, style: .continuous))
                    Toggle(isOn: $ticked) { tickLabel(url) }
                        .toggleStyle(TickStyle())
                    Button(saving ? "Saving…" : "Accept") { Task { await accept(hash) } }
                        .buttonStyle(FloorButtonStyle(prominent: true))
                        .disabled(!ticked || saving)
                case .done:
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                Button("Sign out") { Task { await session.signOut() } }
                    .font(.footnote).foregroundStyle(Color.mute)
                    .frame(minHeight: 44)
            }
            .padding(16)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
            .background(Color.boothBlack)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            .navigationTitle("Accept the Terms")
        }
        .task { await load() }
    }

    /// The website's tick label (src/app/(auth)/accept-terms/AcceptForm.tsx), unchanged.
    private func tickLabel(_ terms: URL) -> some View {
        let privacy = URL(string: "/privacy", relativeTo: terms)?.absoluteURL
        return Text(.init("I have read, understood and agree to the [Terms](\(terms.absoluteString)), including that music I send may be played by the receiver, and have read the [Privacy Policy](\(privacy?.absoluteString ?? terms.absoluteString))."))
            .font(.footnote)
            .foregroundStyle(Color.bone)
            .tint(Color.cueLimeText)
    }

    private func load() async {
        ticked = false
        screen = nil
        screen = await session.loadTerms()
    }

    private func accept(_ hash: String) async {
        saving = true
        defer { saving = false }
        let next = await session.acceptTerms(hash: hash)
        if case .show = next { ticked = false } // the Terms changed: read the new ones and tick again
        screen = next
    }
}

/// A square tick box with the label beside it; the whole row is one 44 pt target.
private struct TickStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Button { configuration.isOn.toggle() } label: {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.title2)
                    .foregroundStyle(configuration.isOn ? Color.cueLimeText : Color.mute)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .accessibilityLabel(configuration.isOn ? "Ticked" : "Not ticked")
            configuration.label
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(configuration.isOn ? "Ticked" : "Not ticked")
    }
}

/// The Terms page from the server. Links that leave it open in Safari.
private struct TermsPage: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard context.coordinator.url != url else { return }
        context.coordinator.url = url
        view.load(URLRequest(url: url))
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var url: URL
        init(url: URL) { self.url = url }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url else { return decisionHandler(.cancel) }
            if target.scheme == "https", target.host == url.host, target.path == url.path { return decisionHandler(.allow) }
            // Only a tapped link in the page itself goes to Safari; redirects, frames and scripts are just stopped.
            if action.navigationType == .linkActivated, action.targetFrame?.isMainFrame ?? true,
               target.scheme == "https" || target.scheme == "mailto" {
                UIApplication.shared.open(target)
            }
            decisionHandler(.cancel)
        }
    }
}
