import AVFoundation
import ImageIO
import UniformTypeIdentifiers
import WebKit

// A check for development only: launch the app with WT_SELFTEST=1 and it prints what works, then quits.
//   WT_SELFTEST=1 build/Build/Products/Debug/Footprint.app/Contents/MacOS/Footprint
// It makes test photos (Tokyo, Osaka, no location) and a short video (Singapore), imports them the same way
// as a drop on the window, checks where they were sorted, makes a share card, then deletes them again.
enum SelfTest {
    static let errorCatcher = """
    window.__wtErrors = [];
    addEventListener('error', e => window.__wtErrors.push(String(e.message || e.target?.src || e.target?.href || 'error')), true);
    addEventListener('unhandledrejection', e => window.__wtErrors.push('promise: ' + String(e.reason)));
    const _ce = console.error; console.error = (...a) => { window.__wtErrors.push(a.map(String).join(' ')); _ce(...a); };
    """

    static let check = """
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 40 && !(window.__wt && window.__wt.countries?.length); i++) await wait(250);
    const wt = window.__wt, f = wt.fpUI();
    const r = { origin: location.origin, errors: window.__wtErrors.slice(0, 10), countries: wt.countries.length,
      title: document.querySelector('#brand .title').textContent, saveBtn: document.querySelector('#saveBtn').textContent,
      sortBtnShown: getComputedStyle(document.querySelector('#sortBtn')).display !== 'none' };
    const mine = wt.store.all.filter(x => /^selftest-/.test(x.name));
    r.imported = mine.map(x => ({ name: x.name, kind: x.kind, country: x.country && wt.countries.find(c => c.key === x.country)?.info.en,
      city: x.city?.en || null, taken: x.taken ? new Date(x.taken).toISOString().slice(0, 10) : null, w: x.w, h: x.h }));
    r.sorterOpen = f.sorterOpen;
    r.sorterTiles = document.querySelectorAll('#sorterGrid .tile').length;
    r.thumbOK = await new Promise(res => { const im = new Image(); im.onload = () => res(im.width > 0); im.onerror = () => res(false); im.src = mine[0] ? `thumbs/${mine[0].id}.jpg` : ''; });
    const vid = mine.find(x => x.kind === 'video');
    if (vid) {
      const head = await fetch(`media/${vid.file}`, { headers: { Range: 'bytes=0-99' } });
      r.videoRange = head.status + ' ' + head.headers.get('Content-Range');
    }
    // put the photo with no location into Malaysia / Kuala Lumpur, the way the owner would
    const type = async (sel, text) => { const el = document.querySelector(sel); el.focus(); el.value = text; el.dispatchEvent(new Event('input')); await wait(100); };
    const pickFirst = async (list) => { const d = document.querySelector(list + ' [data-i]'); d?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await wait(100); };
    r.preSelected = document.querySelector('#sbCount').textContent;
    await type('#sbCountry', 'Malay'); await pickFirst('#sbCountryList');
    await type('#sbCity', 'Kuala'); await pickFirst('#sbCityList');
    document.querySelector('#sbApply').click(); await wait(600);
    const moved = wt.store.all.find(x => x.name === 'selftest-nolocation.jpg');
    r.movedTo = moved && [moved.city?.en, wt.countries.find(c => c.key === moved.country)?.info.en].join(', ');
    r.sortBadge = document.querySelector('#sortBadge').classList.contains('hidden') ? 0 : document.querySelector('#sortBadge').textContent;
    r.stats = document.querySelector('#stats').textContent;
    const jp = wt.countries.find(c => c.key === '392');
    const card = await f.buildCard(jp, null);
    r.cardBytes = card.png.length;
    // put things back (WT_SELFTEST_KEEP=1 leaves them, to look at)
    if (keep) return JSON.stringify(r, null, 2);
    await wt.store.removeMany(mine.map(x => x.id));
    await wt.refreshCounts();
    r.leftAfterCleanup = wt.store.all.filter(x => /^selftest-/.test(x.name)).length;
    return JSON.stringify(r, null, 2);
    """

    @MainActor static func runIfAsked(in web: WKWebView) {
        guard ProcessInfo.processInfo.environment["WT_SELFTEST"] == "1",
              let bridge = (web as? DropWebView)?.bridge else { return }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("selftest", isDirectory: true)
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var urls: [URL] = []
            for (name, lat, lon, color) in [("selftest-shibuya.jpg", 35.659, 139.700, 0.9), ("selftest-osaka.jpg", 34.69, 135.50, 0.5),
                                            ("selftest-nolocation.jpg", .nan, .nan, 0.2)] {
                let u = dir.appendingPathComponent(name)
                makePhoto(u, lat: lat, lon: lon, hue: color)
                urls.append(u)
            }
            let mov = dir.appendingPathComponent("selftest-singapore.mov")
            if await makeVideo(mov, lat: 1.283, lon: 103.86) { urls.append(mov) }

            bridge.importDropped(urls)
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            do {
                let keep = ProcessInfo.processInfo.environment["WT_SELFTEST_KEEP"] == "1"
                let v = try await web.callAsyncJavaScript(check, arguments: ["keep": keep], in: nil, contentWorld: .page)
                print("SELFTEST", v ?? "nil")
            } catch { print("SELFTEST FAILED", error) }
            // WT_SNAPSHOT=1: save a picture of the window to the app's temporary folder
            if ProcessInfo.processInfo.environment["WT_SNAPSHOT"] == "1" {
                // hide the first-time question only on screen (nothing saved), so the sorting page shows
                _ = try? await web.evaluateJavaScript("document.querySelector('#visited').classList.add('hidden'); 1")
                try? await Task.sleep(nanoseconds: 800_000_000)
            }
            if ProcessInfo.processInfo.environment["WT_SNAPSHOT"] == "1", let img = try? await web.takeSnapshot(configuration: nil),
               let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                let out = FileManager.default.temporaryDirectory.appendingPathComponent("footprint-snapshot.png")
                try? png.write(to: out)
                print("SNAPSHOT", out.path)
            }
            fflush(stdout)
            try? FileManager.default.removeItem(at: dir)
            if ProcessInfo.processInfo.environment["WT_SELFTEST_STAY"] != "1" { NSApp.terminate(nil) }
        }
    }

    /// A 1200×800 JPEG with a camera date and (optionally) GPS.
    static func makePhoto(_ url: URL, lat: Double, lon: Double, hue: Double) {
        let w = 1200, h = 800
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.setFillColor(CGColor(red: hue, green: 0.4, blue: 1 - hue, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let img = ctx.makeImage()!
        var props: [CFString: Any] = [kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2025:03:14 10:20:30"]]
        if !lat.isNaN {
            props[kCGImagePropertyGPSDictionary] = [
                kCGImagePropertyGPSLatitude: abs(lat), kCGImagePropertyGPSLatitudeRef: lat >= 0 ? "N" : "S",
                kCGImagePropertyGPSLongitude: abs(lon), kCGImagePropertyGPSLongitudeRef: lon >= 0 ? "E" : "W",
            ]
        }
        let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, img, props as CFDictionary)
        CGImageDestinationFinalize(dest)
    }

    /// A one-second QuickTime movie with a location, like an iPhone video.
    static func makeVideo(_ url: URL, lat: Double, lon: Double) async -> Bool {
        guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mov) else { return false }
        let loc = AVMutableMetadataItem()
        loc.identifier = .quickTimeMetadataLocationISO6709
        loc.value = String(format: "%+08.4f%+09.4f/", lat, lon) as NSString
        loc.dataType = "com.apple.metadata.datatype.UTF-8"
        writer.metadata = [loc]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 640, AVVideoHeightKey: 360,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 640, kCVPixelBufferHeightKey as String: 360,
        ])
        writer.add(input)
        guard writer.startWriting() else { return false }
        writer.startSession(atSourceTime: .zero)
        for i in 0..<30 {
            while !input.isReadyForMoreMediaData { try? await Task.sleep(nanoseconds: 5_000_000) }
            var pb: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
            guard let pb else { return false }
            CVPixelBufferLockBaseAddress(pb, [])
            memset(CVPixelBufferGetBaseAddress(pb), Int32(40 + i * 6), CVPixelBufferGetDataSize(pb))
            CVPixelBufferUnlockBaseAddress(pb, [])
            adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 30))
        }
        input.markAsFinished()
        await writer.finishWriting()
        return writer.status == .completed
    }
}
