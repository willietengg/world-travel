import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves footprint://app/...
///   /media/<file>, /thumbs/<file>  the owner's photos and videos (with byte ranges, so videos can seek)
///   anything else                  the bundled web page in Resources/web
/// A fixed address keeps the page's own storage in the same place every launch.
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "footprint"
    static let startURL = URL(string: "\(scheme)://app/index.html")!

    private let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true).standardizedFileURL
    private let mediaRoot: URL
    private let thumbRoot: URL
    private var stopped = Set<ObjectIdentifier>()

    @MainActor override init() {
        mediaRoot = MediaLibrary.shared.mediaDir.standardizedFileURL
        thumbRoot = MediaLibrary.shared.thumbDir.standardizedFileURL
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path.removingPercentEncoding ?? url.path
        if path.isEmpty || path == "/" { path = "/index.html" }

        let (base, rel): (URL, String)
        if path.hasPrefix("/media/") { (base, rel) = (mediaRoot, String(path.dropFirst(7))) }
        else if path.hasPrefix("/thumbs/") { (base, rel) = (thumbRoot, String(path.dropFirst(8))) }
        else { (base, rel) = (webRoot, String(path.dropFirst())) }
        let file = base.appendingPathComponent(rel).standardizedFileURL

        // Only files inside those folders can be read.
        guard file.path.hasPrefix(base.path + "/"),
              let size = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? Int,
              let handle = try? FileHandle(forReadingFrom: file) else {
            return respond(task, url: url, status: 404, headers: [:], body: Data())
        }
        defer { try? handle.close() }

        var headers = [
            "Content-Type": Self.mimeType(for: file.pathExtension),
            "Accept-Ranges": "bytes",
            "Cache-Control": base == webRoot ? "no-cache" : "max-age=31536000",
        ]
        if let range = task.request.value(forHTTPHeaderField: "Range"), let (from, to) = Self.parseRange(range, size: size) {
            try? handle.seek(toOffset: UInt64(from))
            let body = (try? handle.read(upToCount: to - from + 1)) ?? Data()
            headers["Content-Range"] = "bytes \(from)-\(from + body.count - 1)/\(size)"
            headers["Content-Length"] = String(body.count)
            respond(task, url: url, status: 206, headers: headers, body: body)
        } else {
            let body = (try? handle.readToEnd()) ?? Data()
            headers["Content-Length"] = String(body.count)
            respond(task, url: url, status: 200, headers: headers, body: body)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(task))
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, status: Int, headers: [String: String], body: Data) {
        let id = ObjectIdentifier(task)
        if stopped.remove(id) != nil { return }  // the page no longer wants it
        let res = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(res)
        task.didReceive(body)
        task.didFinish()
    }

    /// "bytes=100-199", "bytes=100-", "bytes=-500" → inclusive byte offsets
    static func parseRange(_ header: String, size: Int) -> (Int, Int)? {
        guard size > 0, header.hasPrefix("bytes="), !header.contains(",") else { return nil }
        let parts = header.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2 else { return nil }
        var from: Int, to: Int
        if parts[0].isEmpty {
            guard let n = Int(parts[1]) else { return nil }
            from = max(0, size - n); to = size - 1
        } else {
            guard let a = Int(parts[0]) else { return nil }
            from = a; to = Int(parts[1]) ?? size - 1
        }
        to = min(to, size - 1, from + 8 * 1024 * 1024 - 1)  // at most 8 MB per piece
        return from <= to ? (from, to) : nil
    }

    static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "wasm": return "application/wasm"
        case "mov": return "video/quicktime"
        default: return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        }
    }
}
