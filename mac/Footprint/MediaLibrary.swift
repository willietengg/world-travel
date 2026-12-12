import AppKit
import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// Keeps the owner's photos and videos inside the app:
///   Application Support/Footprint/media/<id>.<ext>   the original file, untouched
///   Application Support/Footprint/thumbs/<id>.jpg    a 900 px preview (videos get a ▶ badge)
///   Application Support/Footprint/library.json       one record per item (the page decides country and city)
///   Application Support/Footprint/profile.json       visited countries and other settings
/// Records are plain dictionaries: the page owns their meaning, this class only stores them.
@MainActor
final class MediaLibrary {
    static let shared = MediaLibrary()

    let root: URL
    let mediaDir: URL
    let thumbDir: URL
    private let libraryFile: URL
    private let profileFile: URL
    private(set) var items: [[String: Any]] = []
    private(set) var profile: [String: Any] = [:]

    private init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        root = base.appendingPathComponent("Footprint", isDirectory: true)
        mediaDir = root.appendingPathComponent("media", isDirectory: true)
        thumbDir = root.appendingPathComponent("thumbs", isDirectory: true)
        libraryFile = root.appendingPathComponent("library.json")
        profileFile = root.appendingPathComponent("profile.json")
        for d in [root, mediaDir, thumbDir] {
            try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        }
        items = (Self.readJSON(libraryFile) as? [[String: Any]]) ?? []
        profile = (Self.readJSON(profileFile) as? [String: Any]) ?? [:]
    }

    // MARK: Saving

    private static func readJSON(_ url: URL) -> Any? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    private static func writeJSON(_ obj: Any, to url: URL) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
        try? data.write(to: url, options: .atomic)
    }

    private func saveItems() { Self.writeJSON(items, to: libraryFile) }

    func setProfile(_ patch: [String: Any]) {
        for (k, v) in patch { profile[k] = v is NSNull ? nil : v }
        Self.writeJSON(profile, to: profileFile)
    }

    /// Change fields (country, city, …) on several records at once.
    func update(ids: [String], patch: [String: Any]) -> Int {
        let want = Set(ids)
        var n = 0
        for i in items.indices where want.contains(items[i]["id"] as? String ?? "") {
            for (k, v) in patch { items[i][k] = v is NSNull ? nil : v }
            n += 1
        }
        saveItems()
        return n
    }

    /// Remove records and the app's own copies (the owner's original files elsewhere are not touched).
    func remove(ids: [String]) -> Int {
        let want = Set(ids)
        let gone = items.filter { want.contains($0["id"] as? String ?? "") }
        for it in gone {
            if let f = it["file"] as? String { try? FileManager.default.removeItem(at: mediaDir.appendingPathComponent(f)) }
            if let id = it["id"] as? String { try? FileManager.default.removeItem(at: thumbDir.appendingPathComponent("\(id).jpg")) }
        }
        items.removeAll { want.contains($0["id"] as? String ?? "") }
        saveItems()
        return gone.count
    }

    // MARK: Importing

    nonisolated static let supported: [UTType] = [.image, .movie]

    /// Files and folders (searched inside) → the photos and videos among them.
    nonisolated static func mediaFiles(in urls: [URL]) -> [URL] {
        var out: [URL] = []
        for url in urls {
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) else { continue }
            if isDir.boolValue {
                let e = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.isRegularFileKey],
                                                       options: [.skipsHiddenFiles, .skipsPackageDescendants])
                while let f = e?.nextObject() as? URL {
                    if isMedia(f) { out.append(f) }
                }
            } else if isMedia(url) {
                out.append(url)
            }
        }
        return out
    }

    nonisolated static func isMedia(_ url: URL) -> Bool {
        guard let t = UTType(filenameExtension: url.pathExtension) else { return false }
        return supported.contains { t.conforms(to: $0) }
    }

    /// Copy files in, read where and when they were taken, make previews. Skips files already in the library.
    func importFiles(_ urls: [URL], progress: ((Int, Int) -> Void)? = nil) async -> (added: [[String: Any]], skipped: Int) {
        let files = Self.mediaFiles(in: urls)
        var seen = Set(items.compactMap { $0["dupKey"] as? String })
        var added: [[String: Any]] = []
        var skipped = 0
        for (i, url) in files.enumerated() {
            progress?(i, files.count)
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            let dupKey = "\(url.lastPathComponent.lowercased())|\(size)"
            if seen.contains(dupKey) { skipped += 1; continue }
            if let rec = await importOne(url, dupKey: dupKey) {
                items.append(rec)
                added.append(rec)
                seen.insert(dupKey)
            } else {
                skipped += 1
            }
        }
        progress?(files.count, files.count)
        saveItems()
        return (added, skipped)
    }

    private func importOne(_ src: URL, dupKey: String) async -> [String: Any]? {
        let id = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "").prefix(16)
        let ext = src.pathExtension.lowercased()
        let file = "\(id).\(ext)"
        let dest = mediaDir.appendingPathComponent(file)
        let thumb = thumbDir.appendingPathComponent("\(id).jpg")
        let isVideo = UTType(filenameExtension: ext)?.conforms(to: .movie) ?? false
        let srcDir = src.deletingLastPathComponent()
        _ = srcDir.startAccessingSecurityScopedResource()
        defer { srcDir.stopAccessingSecurityScopedResource() }
        do { try FileManager.default.copyItem(at: src, to: dest) } catch { return nil }

        let meta = isVideo ? await Self.videoInfo(dest, thumb: thumb) : Self.photoInfo(dest, thumb: thumb)
        guard let meta else { try? FileManager.default.removeItem(at: dest); return nil }
        var rec: [String: Any] = [
            "id": String(id), "kind": isVideo ? "video" : "photo", "file": file, "name": src.lastPathComponent,
            "dupKey": dupKey, "addedAt": Date().timeIntervalSince1970 * 1000,
        ]
        for (k, v) in meta { rec[k] = v }
        if rec["taken"] == nil, let d = (try? src.resourceValues(forKeys: [.creationDateKey]))?.creationDate {
            rec["taken"] = d.timeIntervalSince1970 * 1000
            rec["takenGuess"] = true  // from the file, not the camera
        }
        return rec
    }

    // MARK: Reading metadata

    nonisolated static func photoInfo(_ url: URL, thumb: URL) -> [String: Any]? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] else { return nil }
        var out: [String: Any] = [:]
        var w = props[kCGImagePropertyPixelWidth] as? Int ?? 0
        var h = props[kCGImagePropertyPixelHeight] as? Int ?? 0
        if let o = props[kCGImagePropertyOrientation] as? Int, o >= 5 { swap(&w, &h) }
        out["w"] = w; out["h"] = h

        if let gps = props[kCGImagePropertyGPSDictionary] as? [CFString: Any],
           var lat = gps[kCGImagePropertyGPSLatitude] as? Double,
           var lon = gps[kCGImagePropertyGPSLongitude] as? Double {
            if (gps[kCGImagePropertyGPSLatitudeRef] as? String) == "S" { lat = -lat }
            if (gps[kCGImagePropertyGPSLongitudeRef] as? String) == "W" { lon = -lon }
            if !(lat == 0 && lon == 0) { out["lat"] = lat; out["lon"] = lon }
        }
        let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        let stamp = (exif?[kCGImagePropertyExifDateTimeOriginal] as? String)
            ?? (exif?[kCGImagePropertyExifDateTimeDigitized] as? String)
            ?? (tiff?[kCGImagePropertyTIFFDateTime] as? String)
        let offset = exif?["OffsetTimeOriginal" as CFString] as? String
        if let stamp, let d = exifDate(stamp, offset: offset) { out["taken"] = d.timeIntervalSince1970 * 1000 }

        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 900,
        ]
        guard let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        writeJPEG(img, to: thumb)
        out["tw"] = img.width; out["th"] = img.height
        return out
    }

    nonisolated static func exifDate(_ s: String, offset: String?) -> Date? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        if let offset, offset.count >= 6 {
            f.dateFormat = "yyyy:MM:dd HH:mm:ssxxx"
            if let d = f.date(from: s + offset) { return d }
        }
        f.dateFormat = "yyyy:MM:dd HH:mm:ss"
        f.timeZone = .current  // cameras without an offset store local time
        return f.date(from: s)
    }

    nonisolated static func videoInfo(_ url: URL, thumb: URL) async -> [String: Any]? {
        let asset = AVURLAsset(url: url)
        var out: [String: Any] = [:]
        guard let tracks = try? await asset.loadTracks(withMediaType: .video), let track = tracks.first else { return nil }
        if let (size, t) = try? await track.load(.naturalSize, .preferredTransform) {
            let r = CGRect(origin: .zero, size: size).applying(t)
            out["w"] = Int(abs(r.width)); out["h"] = Int(abs(r.height))
        }
        if let d = try? await asset.load(.duration) { out["duration"] = CMTimeGetSeconds(d) }

        let meta = (try? await asset.load(.metadata)) ?? []
        for item in meta {
            let isLocation = item.identifier == .quickTimeMetadataLocationISO6709 || item.identifier == .commonIdentifierLocation
            if isLocation, let s = try? await item.load(.stringValue), let (lat, lon) = parseISO6709(s) {
                out["lat"] = lat; out["lon"] = lon
                break
            }
        }
        if let c = try? await asset.load(.creationDate), let d = try? await c.load(.dateValue) {
            out["taken"] = d.timeIntervalSince1970 * 1000
        }

        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: 900, height: 900)
        let at = CMTime(seconds: min(0.5, (out["duration"] as? Double ?? 1) / 2), preferredTimescale: 600)
        guard let (img, _) = try? await gen.image(at: at) else { return nil }
        let badged = playBadge(on: img)
        writeJPEG(badged, to: thumb)
        out["tw"] = badged.width; out["th"] = badged.height
        return out
    }

    /// "+35.6895+139.6917+040.000/" → (35.6895, 139.6917)
    nonisolated static func parseISO6709(_ s: String) -> (Double, Double)? {
        let scanner = Scanner(string: s)
        guard let lat = scanner.scanDouble(), let lon = scanner.scanDouble() else { return nil }
        guard abs(lat) <= 90, abs(lon) <= 180, !(lat == 0 && lon == 0) else { return nil }
        return (lat, lon)
    }

    // MARK: Pictures

    nonisolated static func writeJPEG(_ img: CGImage, to url: URL) {
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return }
        CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.82] as CFDictionary)
        CGImageDestinationFinalize(dest)
    }

    nonisolated static func playBadge(on img: CGImage) -> CGImage {
        let w = img.width, h = img.height
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return img }
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
        let r = CGFloat(min(w, h)) * 0.11
        let c = CGPoint(x: CGFloat(w) / 2, y: CGFloat(h) / 2)
        ctx.setFillColor(CGColor(gray: 0, alpha: 0.45))
        ctx.fillEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.95))
        ctx.move(to: CGPoint(x: c.x - r * 0.32, y: c.y - r * 0.45))
        ctx.addLine(to: CGPoint(x: c.x - r * 0.32, y: c.y + r * 0.45))
        ctx.addLine(to: CGPoint(x: c.x + r * 0.5, y: c.y))
        ctx.closePath()
        ctx.fillPath()
        return ctx.makeImage() ?? img
    }
}
