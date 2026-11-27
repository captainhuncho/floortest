import SwiftUI
import WebKit

/// The human check after too many wrong tries: FloorTest's own check page in a sheet. Nothing is kept between
/// visits (no cookies, no cache), only our page and Cloudflare's check may load, and the solved check comes back
/// once through the page's message, never in a link.
struct HumanCheckView: View {
    let url: URL
    let apiHost: String?
    let onSolved: (String) -> Void
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("Confirm you're human, then FloorTest tries your log in once more.")
                    .font(.subheadline)
                    .foregroundStyle(Color.mute)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 16)
                CheckWebView(url: url, apiHost: apiHost, onSolved: onSolved)
                    .accessibilityLabel("Human check")
            }
            .padding(.top, 8)
            .background(Color.boothBlack.ignoresSafeArea())
            .navigationTitle("Quick check")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(Color.boothBlack, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                        .frame(minWidth: 44, minHeight: 44)
                }
            }
        }
    }
}

private struct CheckWebView: UIViewRepresentable {
    let url: URL
    let apiHost: String?
    let onSolved: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(apiHost: apiHost, onSolved: onSolved) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        // A weak hop, so the web view's handler list never keeps the coordinator alive.
        config.userContentController.add(WeakHandler(context.coordinator), name: HumanCheck.handlerName)
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: HumanCheck.handlerName)
        view.stopLoading()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let apiHost: String?
        let onSolved: (String) -> Void
        private var solved = false

        init(apiHost: String?, onSolved: @escaping (String) -> Void) {
            self.apiHost = apiHost
            self.onSolved = onSolved
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard !solved, let token = HumanCheck.token(
                from: message.body,
                isMainFrame: message.frameInfo.isMainFrame,
                originProtocol: message.frameInfo.securityOrigin.protocol,
                originHost: message.frameInfo.securityOrigin.host,
                apiHost: apiHost
            ) else { return }
            solved = true
            onSolved(token)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            // A navigation with no frame (a new window) counts as the page itself.
            let allowed = HumanCheck.allowsNavigation(
                to: action.request.url, isMainFrame: action.targetFrame?.isMainFrame ?? true, apiHost: apiHost
            )
            decisionHandler(allowed ? .allow : .cancel)
        }

        /// No new windows: links from the check never open anywhere.
        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for action: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? { nil }
    }
}

/// Passes messages on without holding the receiver.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
