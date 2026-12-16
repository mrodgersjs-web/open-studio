// Draws the OpenStudio mark with CoreGraphics and writes PNGs for an .iconset.
// Geometry mirrors docs/logo.svg (viewBox 100): lime #D2FF32 rounded tile r=21,
// near-black ring r=20 stroke 8, centre dot r=6. Icon follows Apple's macOS grid:
// the tile sits inside a transparent 1024 canvas with ~10% margin.
import AppKit
import CoreGraphics

func render(pixels: Int) -> Data {
    let size = pixels
    let cs = CGColorSpace(name: CGColorSpace.sRGB)!
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.setAllowsAntialiasing(true)
    ctx.interpolationQuality = .high
    let s = CGFloat(size)
    let inset = s * 0.0977           // 100/1024 grid margin
    let tile = CGRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset)
    let u = tile.width / 100          // one SVG unit
    let lime = CGColor(srgbRed: 0xD2/255.0, green: 1.0, blue: 0x32/255.0, alpha: 1)
    let ink = CGColor(srgbRed: 0x0A/255.0, green: 0x0A/255.0, blue: 0x0A/255.0, alpha: 1)

    // soft drop shadow like system icons
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.009), blur: s * 0.02,
                  color: CGColor(gray: 0, alpha: 0.35))
    let path = CGPath(roundedRect: tile, cornerWidth: 21 * u * 1.0, cornerHeight: 21 * u * 1.0, transform: nil)
    ctx.addPath(path); ctx.setFillColor(lime); ctx.fillPath()
    ctx.restoreGState()

    let c = CGPoint(x: tile.midX, y: tile.midY)
    ctx.setStrokeColor(ink)
    ctx.setLineWidth(8 * u)
    ctx.addArc(center: c, radius: 20 * u, startAngle: 0, endAngle: .pi * 2, clockwise: false)
    ctx.strokePath()
    ctx.setFillColor(ink)
    ctx.fillEllipse(in: CGRect(x: c.x - 6 * u, y: c.y - 6 * u, width: 12 * u, height: 12 * u))

    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    return rep.representation(using: .png, properties: [:])!
}

// Usage: make-icon <out.icns> [iconset-dir]
// Writes the .icns container directly (PNG payloads), so it does not depend on iconutil.
// Always also writes an .iconset folder when a second argument is given.
let args = CommandLine.arguments
guard args.count >= 2 else { FileHandle.standardError.write(Data("usage: make-icon <out.icns> [iconset-dir]\n".utf8)); exit(2) }

// (icns type code, pixel size). PNG payloads are valid for these types on macOS 10.7+.
let chunks: [(String, Int)] = [
    ("icp4", 16), ("icp5", 32), ("icp6", 64),
    ("ic07", 128), ("ic08", 256), ("ic09", 512), ("ic10", 1024),
    ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512),
]
func be32(_ v: Int) -> Data { var x = UInt32(v).bigEndian; return Data(bytes: &x, count: 4) }

var cache: [Int: Data] = [:]
func png(_ px: Int) -> Data { if let d = cache[px] { return d }; let d = render(pixels: px); cache[px] = d; return d }

var body = Data()
for (code, px) in chunks {
    let payload = png(px)
    body.append(Data(code.utf8)); body.append(be32(8 + payload.count)); body.append(payload)
}
var icns = Data("icns".utf8); icns.append(be32(8 + body.count)); icns.append(body)
try icns.write(to: URL(fileURLWithPath: args[1]))
print("icns written: \(args[1]) (\(icns.count) bytes, \(chunks.count) chunks)")

if args.count >= 3 {
    let dir = URL(fileURLWithPath: args[2], isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let names: [(String, Int)] = [
        ("icon_16x16", 16), ("icon_16x16@2x", 32), ("icon_32x32", 32), ("icon_32x32@2x", 64),
        ("icon_128x128", 128), ("icon_128x128@2x", 256), ("icon_256x256", 256), ("icon_256x256@2x", 512),
        ("icon_512x512", 512), ("icon_512x512@2x", 1024),
    ]
    for (n, px) in names { try png(px).write(to: dir.appendingPathComponent(n + ".png")) }
    print("iconset written: \(dir.path)")
}
