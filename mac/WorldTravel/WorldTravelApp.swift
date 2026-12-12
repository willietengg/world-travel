import SwiftUI
import WebKit
import UniformTypeIdentifiers

// World Travel for Mac: one window showing the bundled web page (mac/web).
// Photos are saved by the page in this app's own storage, so they stay until the app is deleted.

@main
struct WorldTravelApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            GlobeView()
                .frame(minWidth: 720, minHeight: 480)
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

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()  // keeps photos and settings between launches
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: BundleSchemeHandler.scheme)
        config.userContentController.addUserScript(WKUserScript(
            source: SelfTest.errorCatcher, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = context.coordinator
        web.navigationDelegate = context.coordinator
        web.underPageBackgroundColor = .black
        web.setValue(false, forKey: "drawsBackground")  // no white flash while the page loads
        #if DEBUG
        web.isInspectable = true  // Safari ▸ Develop menu can inspect the page
        #endif
        web.load(URLRequest(url: BundleSchemeHandler.startURL))
        context.coordinator.webView = web
        return web
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

// MARK: - Serving the bundled page

/// Serves files from the app's Resources/web folder at worldtravel://app/...
/// A fixed address keeps the page's saved photos in the same place every launch.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "worldtravel"
    static let startURL = URL(string: "\(scheme)://app/index.html")!
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path.removingPercentEncoding ?? url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL

        // Only files inside the web folder can be read.
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            let res = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
            task.didReceive(res)
            task.didReceive(Data())
            task.didFinish()
            return
        }
        let headers = [
            "Content-Type": Self.mimeType(for: file.pathExtension),
            "Content-Length": String(data.count),
            "Cache-Control": "no-cache",
        ]
        let res = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(res)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "wasm": return "application/wasm"
        default: return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        }
    }
}

// MARK: - Dialogs, file picking and links

final class WebCoordinator: NSObject, WKUIDelegate, WKNavigationDelegate {
    weak var webView: WKWebView?

    // "＋ Add photos" → the Mac file picker
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.image]
        panel.beginSheetModal(for: webView.window ?? NSApp.keyWindow!) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    // confirm(), e.g. "Delete this photo?"
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "取消" : "Cancel")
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
        if url.scheme == BundleSchemeHandler.scheme || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data"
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
