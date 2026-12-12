import AppKit
import WebKit
import WidgetKit

/// The page talks to the app through `window.webkit.messageHandlers.fp.postMessage({cmd, ...})`,
/// which returns a Promise. Every command answers with plain JSON values.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var webView: WKWebView?
    private var lib: MediaLibrary { .shared }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            return replyHandler(nil, "bad message")
        }
        Task { @MainActor in
            do { replyHandler(try await run(cmd, body), nil) }
            catch { replyHandler(nil, String(describing: error)) }
        }
    }

    private struct Failure: Error, CustomStringConvertible { let description: String }

    private func run(_ cmd: String, _ a: [String: Any]) async throws -> Any? {
        switch cmd {
        case "list":
            return lib.items
        case "profile":
            return lib.profile
        case "setProfile":
            lib.setProfile(a["patch"] as? [String: Any] ?? [:])
            return true
        case "update":
            return lib.update(ids: a["ids"] as? [String] ?? [], patch: a["patch"] as? [String: Any] ?? [:])
        case "remove":
            return lib.remove(ids: a["ids"] as? [String] ?? [])
        case "pick":
            guard let urls = await pickFiles() else { return ["added": [], "skipped": 0] }
            return await importURLs(urls)
        case "share":
            try share(dataURL: a["png"] as? String ?? "", name: a["name"] as? String ?? "Footprint")
            return true
        case "saveImage":
            return try await saveImage(dataURL: a["png"] as? String ?? "", name: a["name"] as? String ?? "Footprint")
        case "summary":
            WidgetData.write(a["summary"] as? [String: Any] ?? [:])
            return true
        case "reveal":
            NSWorkspace.shared.activateFileViewerSelecting([lib.root])
            return true
        default:
            throw Failure(description: "unknown command \(cmd)")
        }
    }

    // MARK: Importing

    func importURLs(_ urls: [URL]) async -> [String: Any] {
        let r = await lib.importFiles(urls) { [weak self] done, total in
            self?.webView?.evaluateJavaScript("window.fpProgress && window.fpProgress(\(done), \(total))", completionHandler: nil)
        }
        return ["added": r.added, "skipped": r.skipped]
    }

    /// Photos dropped on the window: import, then tell the page.
    func importDropped(_ urls: [URL]) {
        Task { @MainActor in
            webView?.evaluateJavaScript("window.fpImportStarted && window.fpImportStarted()", completionHandler: nil)
            let r = await importURLs(urls)
            guard let data = try? JSONSerialization.data(withJSONObject: r),
                  let json = String(data: data, encoding: .utf8) else { return }
            webView?.evaluateJavaScript("window.fpImported && window.fpImported(\(json))", completionHandler: nil)
        }
    }

    private func pickFiles() async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true  // a whole trip folder at once
        panel.allowedContentTypes = MediaLibrary.supported
        panel.prompt = Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "加入" : "Add"
        guard let window = webView?.window else { return nil }
        let res = await panel.beginSheetModal(for: window)
        return res == .OK ? panel.urls : nil
    }

    // MARK: Sharing

    private func pngData(_ dataURL: String) throws -> Data {
        guard let comma = dataURL.firstIndex(of: ","), let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else {
            throw Failure(description: "bad image")
        }
        return data
    }

    private static func safeName(_ s: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:?%*|\"<>")
        return s.components(separatedBy: bad).joined(separator: "-")
    }

    /// The Mac share menu (AirDrop, Messages, Mail, Photos, Notes…), next to the top-right corner.
    private func share(dataURL: String, name: String) throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(Self.safeName(name)).png")
        try pngData(dataURL).write(to: url)
        guard let web = webView else { return }
        let picker = NSSharingServicePicker(items: [url])
        let anchor = NSRect(x: web.bounds.midX - 1, y: web.bounds.maxY - 90, width: 2, height: 2)
        picker.show(relativeTo: anchor, of: web, preferredEdge: .minY)
    }

    private func saveImage(dataURL: String, name: String) async throws -> Bool {
        let data = try pngData(dataURL)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "\(Self.safeName(name)).png"
        panel.allowedContentTypes = [.png]
        guard let window = webView?.window, await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return false }
        try data.write(to: url)
        return true
    }
}

/// Numbers for the desktop widget, shared through the app group.
enum WidgetData {
    static let group = "group.com.willietengg.footprint"

    static func write(_ summary: [String: Any]) {
        var s = summary
        s["updated"] = Date().timeIntervalSince1970
        UserDefaults(suiteName: group)?.set(s, forKey: "summary")
        WidgetCenter.shared.reloadAllTimelines()
    }
}
