import SwiftUI
import WebKit

// Footprint for Mac: the globe page in one window, with the owner's photos and videos kept inside the app.

@main
struct FootprintApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            GlobeView()
                .frame(minWidth: 1000, minHeight: 620)
                .ignoresSafeArea()
                .background(Color.black)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) {}  // one window is enough
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

struct GlobeView: NSViewRepresentable {
    func makeCoordinator() -> WebCoordinator { WebCoordinator() }

    func makeNSView(context: Context) -> DropWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()  // keeps settings between launches
        config.setURLSchemeHandler(SchemeHandler(), forURLScheme: SchemeHandler.scheme)
        config.mediaTypesRequiringUserActionForPlayback = []
        let ucc = config.userContentController
        ucc.addUserScript(WKUserScript(source: SelfTest.errorCatcher, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.addScriptMessageHandler(context.coordinator.bridge, contentWorld: .page, name: "fp")

        let web = DropWebView(frame: .zero, configuration: config)
        web.bridge = context.coordinator.bridge
        web.uiDelegate = context.coordinator
        web.navigationDelegate = context.coordinator
        web.underPageBackgroundColor = .black
        web.setValue(false, forKey: "drawsBackground")  // no white flash while the page loads
        #if DEBUG
        web.isInspectable = true  // Safari ▸ Develop menu can inspect the page
        #endif
        web.load(URLRequest(url: SchemeHandler.startURL))
        context.coordinator.bridge.webView = web
        return web
    }

    func updateNSView(_ nsView: DropWebView, context: Context) {}
}

/// Photos, videos or folders dragged onto the window go straight into the library.
final class DropWebView: WKWebView {
    weak var bridge: Bridge?

    private func fileURLs(_ info: NSDraggingInfo) -> [URL] {
        let opts: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        return info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: opts) as? [URL] ?? []
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        fileURLs(sender).isEmpty ? super.draggingEntered(sender) : .copy
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        fileURLs(sender).isEmpty ? super.draggingUpdated(sender) : .copy
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = fileURLs(sender)
        guard !urls.isEmpty else { return super.performDragOperation(sender) }
        MainActor.assumeIsolated { bridge?.importDropped(urls) }
        return true
    }
}

// MARK: - Dialogs and links

final class WebCoordinator: NSObject, WKUIDelegate, WKNavigationDelegate {
    @MainActor let bridge = Bridge()

    private var zh: Bool { Locale.preferredLanguages.first?.hasPrefix("zh") == true }

    // confirm(), e.g. "Delete these photos?"
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: zh ? "取消" : "Cancel")
        alert.beginSheetModal(for: webView.window ?? NSApp.keyWindow!) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: webView.window ?? NSApp.keyWindow!) { _ in completionHandler() }
    }

    // Links that open a new window (like "by @willietengg") go to the normal browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    // The window itself only ever shows the bundled page.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        if url.scheme == SchemeHandler.scheme || ["about", "blob", "data"].contains(url.scheme ?? "")
            || !(navigationAction.targetFrame?.isMainFrame ?? false) {
            return decisionHandler(.allow)
        }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        SelfTest.runIfAsked(in: webView)
    }
}
