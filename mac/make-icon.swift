// Draws the app icon: a real-looking globe (from the day texture) in a starry rounded square.
// swift mac/make-icon.swift  →  writes every size into WorldTravel/Assets.xcassets/AppIcon.appiconset
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let here = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
let texURL = here.appendingPathComponent("vendor/img/earth-blue-marble.jpg")
let outDir = here.appendingPathComponent("WorldTravel/Assets.xcassets/AppIcon.appiconset")

guard let src = CGImageSourceCreateWithURL(texURL as CFURL, nil),
      let tex = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fatalError("run ./fetch-vendor.sh first") }

// Texture pixels for sampling
let tw = tex.width, th = tex.height
var texPix = [UInt8](repeating: 0, count: tw * th * 4)
let rgb = CGColorSpaceCreateDeviceRGB()
texPix.withUnsafeMutableBytes { buf in
    let c = CGContext(data: buf.baseAddress, width: tw, height: th, bitsPerComponent: 8, bytesPerRow: tw * 4,
                      space: rgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.draw(tex, in: CGRect(x: 0, y: 0, width: tw, height: th))
}

let S = 1024
var pix = [UInt8](repeating: 0, count: S * S * 4)
func put(_ x: Int, _ y: Int, _ r: Double, _ g: Double, _ b: Double, _ a: Double) {
    let i = (y * S + x) * 4
    let ia = 1 - a
    pix[i] = UInt8(min(255, Double(pix[i]) * ia + r * a))
    pix[i + 1] = UInt8(min(255, Double(pix[i + 1]) * ia + g * a))
    pix[i + 2] = UInt8(min(255, Double(pix[i + 2]) * ia + b * a))
}

// Rounded square (Apple's Mac icon grid: 824 px body, 100 px margin)
let m = 100.0, body = 824.0, rad = 185.0
func inBody(_ x: Double, _ y: Double) -> Double {  // coverage 0…1 with soft edge
    let cx = min(max(x, m + rad), m + body - rad), cy = min(max(y, m + rad), m + body - rad)
    let d = hypot(x - cx, y - cy) - rad
    return min(1, max(0, 0.5 - d))
}

// Background: deep space gradient
for y in 0..<S { for x in 0..<S {
    let a = inBody(Double(x) + 0.5, Double(y) + 0.5); if a <= 0 { continue }
    let t = Double(y) / Double(S)
    let i = (y * S + x) * 4
    pix[i] = UInt8(6 + 10 * t); pix[i + 1] = UInt8(8 + 14 * t); pix[i + 2] = UInt8(22 + 30 * t)
    pix[i + 3] = UInt8(255 * a)
}}

// Stars
var seed: UInt64 = 7
func rnd() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 11) / Double(1 << 53) }
for _ in 0..<170 {
    let x = m + rnd() * body, y = m + rnd() * body, r = 0.6 + rnd() * 1.8, b = 120 + rnd() * 135
    for yy in Int(y - 3)...Int(y + 3) { for xx in Int(x - 3)...Int(x + 3) {
        guard xx >= 0, yy >= 0, xx < S, yy < S, inBody(Double(xx), Double(yy)) > 0.9 else { continue }
        let d = hypot(Double(xx) - x, Double(yy) - y); if d > r + 1 { continue }
        put(xx, yy, b, b, min(255, b + 20), max(0, min(1, r + 1 - d)) * 0.9)
    }}
}

// Globe, lit from the upper left, centred on Asia
let gc = 512.0, gr = 300.0
let lon0 = 105.0 * .pi / 180, lat0 = 18.0 * .pi / 180
let light = { () -> (Double, Double, Double) in let v = (-0.55, -0.45, 0.70); let l = sqrt(v.0*v.0+v.1*v.1+v.2*v.2); return (v.0/l, v.1/l, v.2/l) }()
for y in 0..<S { for x in 0..<S {
    let dx = (Double(x) + 0.5 - gc) / gr, dy = (Double(y) + 0.5 - gc) / gr
    let rr = dx * dx + dy * dy
    // atmosphere glow just outside the rim
    if rr > 1 {
        let d = sqrt(rr) - 1
        if d < 0.16 && inBody(Double(x), Double(y)) > 0 {
            let a = pow(1 - d / 0.16, 2.2) * 0.75
            put(x, y, 90, 170, 255, a)
        }
        continue
    }
    let z = sqrt(1 - rr)
    // view vector → rotate by tilt (lat0) then by longitude
    let px = dx, py = -dy, pz = z
    let y1 = py * cos(lat0) + pz * sin(lat0)
    let z1 = -py * sin(lat0) + pz * cos(lat0)
    let lat = asin(max(-1, min(1, y1)))
    let lon = atan2(px, z1) + lon0
    var u = (lon / (2 * .pi) + 0.5).truncatingRemainder(dividingBy: 1); if u < 0 { u += 1 }
    let v = 0.5 - lat / .pi
    let tx = min(tw - 1, Int(u * Double(tw))), ty = min(th - 1, Int(v * Double(th)))
    let ti = (ty * tw + tx) * 4
    var r = Double(texPix[ti]), g = Double(texPix[ti + 1]), b = Double(texPix[ti + 2])
    let lam = max(0, dx * light.0 + dy * light.1 + z * light.2)
    let shade = 0.18 + 0.95 * lam
    let rim = pow(1 - z, 3) * 0.6  // blue haze near the edge
    r = r * shade * (1 - rim) + 110 * rim; g = g * shade * (1 - rim) + 180 * rim; b = b * shade * (1 - rim) + 255 * rim
    let edge = min(1, (1 - sqrt(rr)) * gr)  // anti-aliased rim
    put(x, y, r, g, b, edge)
}}

let ctx = pix.withUnsafeMutableBytes { buf -> CGImage in
    let c = CGContext(data: buf.baseAddress, width: S, height: S, bitsPerComponent: 8, bytesPerRow: S * 4,
                      space: rgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    return c.makeImage()!
}

func write(_ img: CGImage, size: Int, name: String) {
    let c = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: rgb,
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.interpolationQuality = .high
    c.draw(img, in: CGRect(x: 0, y: 0, width: size, height: size))
    let url = outDir.appendingPathComponent(name)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, c.makeImage()!, nil)
    CGImageDestinationFinalize(dest)
}
for s in [16, 32, 128, 256, 512] {
    write(ctx, size: s, name: "icon_\(s)x\(s).png")
    write(ctx, size: s * 2, name: "icon_\(s)x\(s)@2x.png")
}
print("icons written")
