// Regenerates every Telemic icon asset from the master, brand/telemic.svg.
// Run from anywhere: swift brand/make-assets.swift   (needs macOS 14+ to read SVG; no other deps)
// Text (OG card, menu bar question mark) uses Inter from brand/fonts (SIL Open Font License).
//
// Writes:
//   clients/macos/App/Resources/AppIcon.icns                 app icon, all sizes
//   clients/macos/App/Resources/MenuBar/*.png (+ @2x)        menu bar template images, one per state
//   brand/logo.png                                   README logo (512 px, app-icon look)
//   brand/menubar-preview.png                        every menu bar state, dark and light
//   brand/web/favicon.svg, favicon.ico, favicon-32.png, icon-512.png, apple-touch-icon.png
//   brand/web/og-image.png                           Open Graph card, 1200×630
//   brand/github-social-preview.png                  same card, 1280×640 (repo Settings → Social preview)
import AppKit

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
func path(_ p: String) -> URL { root.appendingPathComponent(p) }
let fm = FileManager.default
/// Inter from brand/fonts (SIL OFL): public assets don't depend on, or ship, the system font.
func inter(_ style: String, _ size: CGFloat) -> NSFont {
    let d = CTFontManagerCreateFontDescriptorsFromURL(path("brand/fonts/Inter-\(style).ttf") as CFURL) as! [CTFontDescriptor]
    return CTFontCreateWithFontDescriptor(d[0], size, nil) as NSFont
}
let master = try! XMLDocument(contentsOf: path("brand/telemic.svg"), options: [])

// MARK: - SVG variants

/// A copy of the master with `edit` applied, as an image.
func svg(_ edit: (XMLElement) -> Void = { _ in }) -> NSImage {
    let doc = master.copy() as! XMLDocument
    edit(doc.rootElement()!)
    return NSImage(data: doc.xmlData)!
}
func svgText(_ edit: (XMLElement) -> Void) -> String {
    let doc = master.copy() as! XMLDocument
    edit(doc.rootElement()!)
    return doc.rootElement()!.xmlString(options: [.nodePrettyPrint, .nodeCompactEmptyElement]) + "\n"
}
func node(_ svg: XMLElement, _ id: String) -> XMLElement {
    (try! svg.nodes(forXPath: "//*[@id='\(id)']")).first as! XMLElement
}
func set(_ e: XMLElement, _ name: String, _ value: String) {
    e.removeAttribute(forName: name)
    e.addAttribute(XMLNode.attribute(withName: name, stringValue: value) as! XMLNode)
}
func remove(_ e: XMLElement) { (e.parent as? XMLElement)?.removeChild(at: e.index) }
/// Shows only the plate's square: no transparent margin, optionally no rounded corners.
func cropToPlate(_ s: XMLElement, square: Bool = false) {
    set(s, "viewBox", "100 100 824 824")
    if square { let p = node(s, "plate"); set(p, "rx", "0"); set(p, "ry", "0") }
}

// MARK: - Bitmaps

func bitmap(_ w: Int, _ h: Int, _ draw: (CGContext) -> Void) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    draw(NSGraphicsContext.current!.cgContext)
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}
func write(_ data: Data, _ p: String) {
    let url = path(p)
    try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! data.write(to: url)
    print("  \(p)")
}

/// The icon as macOS shows it: full canvas with the plate's soft drop shadow.
let icon = svg()
func appIcon(_ px: Int) -> Data {
    bitmap(px, px) { ctx in
        let s = CGFloat(px)
        ctx.setShadow(offset: CGSize(width: 0, height: -s * 10 / 1024), blur: s * 24 / 1024,
                      color: NSColor.black.withAlphaComponent(0.3).cgColor)
        icon.draw(in: NSRect(x: 0, y: 0, width: s, height: s))
    }
}

print("Writing assets:")

// MARK: AppIcon.icns

let iconset = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("AppIcon.iconset")
try? fm.removeItem(at: iconset)
try! fm.createDirectory(at: iconset, withIntermediateDirectories: true)
for base in [16, 32, 128, 256, 512] {
    try! appIcon(base).write(to: iconset.appendingPathComponent("icon_\(base)x\(base).png"))
    try! appIcon(base * 2).write(to: iconset.appendingPathComponent("icon_\(base)x\(base)@2x.png"))
}
let iconutil = Process()
iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
iconutil.arguments = ["-c", "icns", iconset.path, "-o", path("clients/macos/App/Resources/AppIcon.icns").path]
try! iconutil.run(); iconutil.waitUntilExit()
guard iconutil.terminationStatus == 0 else { fatalError("iconutil failed") }
print("  clients/macos/App/Resources/AppIcon.icns")

// MARK: README logo

write(appIcon(512), "brand/logo.png")

// MARK: Web

let plate = svg { cropToPlate($0) }
let square = svg { cropToPlate($0, square: true) }
func flat(_ image: NSImage, _ px: Int) -> Data {
    bitmap(px, px) { _ in image.draw(in: NSRect(x: 0, y: 0, width: px, height: px)) }
}
write(Data(svgText { s in
    cropToPlate(s); s.removeAttribute(forName: "width"); s.removeAttribute(forName: "height")
    for c in (try! s.nodes(forXPath: "//comment()")) { (c.parent as? XMLElement)?.removeChild(at: c.index) }
}.utf8),
      "brand/web/favicon.svg")
write(flat(plate, 32), "brand/web/favicon-32.png")
write(flat(plate, 512), "brand/web/icon-512.png")
write(flat(square, 180), "brand/web/apple-touch-icon.png") // iOS rounds the corners itself.

// favicon.ico: PNG-compressed entries (16, 32, 48), which every current browser reads.
let icoSizes = [16, 32, 48]
let icoPNGs = icoSizes.map { flat(plate, $0) }
var ico = Data()
func le16(_ v: Int) { ico.append(contentsOf: [UInt8(v & 0xFF), UInt8(v >> 8 & 0xFF)]) }
func le32(_ v: Int) { le16(v & 0xFFFF); le16(v >> 16) }
le16(0); le16(1); le16(icoSizes.count)
var offset = 6 + 16 * icoSizes.count
for (size, png) in zip(icoSizes, icoPNGs) {
    ico.append(contentsOf: [UInt8(size), UInt8(size), 0, 0]); le16(1); le16(32); le32(png.count); le32(offset)
    offset += png.count
}
icoPNGs.forEach { ico.append($0) }
write(ico, "brand/web/favicon.ico")

// Open Graph card: icon, name, tagline on a dark field. The layout is drawn for 1200×630
// and centred on larger canvases (GitHub's social preview wants 1280×640).
func card(_ w: Int, _ h: Int) -> Data {
    bitmap(w, h) { ctx in
        let bg = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                            colors: [NSColor(red: 0.04, green: 0.07, blue: 0.14, alpha: 1).cgColor,
                                     NSColor(red: 0.07, green: 0.13, blue: 0.24, alpha: 1).cgColor] as CFArray,
                            locations: [0, 1])!
        ctx.drawLinearGradient(bg, start: CGPoint(x: 0, y: h), end: CGPoint(x: w, y: 0), options: [])
        ctx.translateBy(x: CGFloat(w - 1200) / 2, y: CGFloat(h - 630) / 2)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 40, color: NSColor.black.withAlphaComponent(0.5).cgColor)
        plate.draw(in: NSRect(x: 110, y: 175, width: 280, height: 280))
        ctx.restoreGState()
        let title: [NSAttributedString.Key: Any] = [.font: inter("Bold", 112),
                                                    .foregroundColor: NSColor.white, .kern: -1.5]
        let tagline: [NSAttributedString.Key: Any] = [.font: inter("Medium", 40),
                                                      .foregroundColor: NSColor(red: 0.70, green: 0.78, blue: 0.90, alpha: 1)]
        NSAttributedString(string: "Telemic", attributes: title).draw(at: NSPoint(x: 450, y: 318))
        let line = NSAttributedString(string: "Use one Mac’s microphone\non another Mac", attributes: tagline)
        line.draw(with: NSRect(x: 454, y: 196, width: 700, height: 110), options: [.usesLineFragmentOrigin])
    }
}
write(card(1200, 630), "brand/web/og-image.png")
write(card(1280, 640), "brand/github-social-preview.png")

// MARK: - Menu bar

// Template images: only alpha counts; macOS tints them for light, dark and the accent.
// The silhouette is the logo's glyph (no plate), drawn with heavier strokes so it holds up at 18 pt.
// All states share one canvas so the mic never jumps when the state changes.
//
//   setup          no role yet            mic + plus
//   send-off       not sending            mic + slash
//   send-standby   on, nobody listening   mic + faint waves
//   send-on        sending                mic + waves (the logo)
//   warning        needs attention        mic + warning triangle
//   receive-idle   receiver, quiet        faint waves arriving at the mic
//   receive-on     receiving              waves arriving at the mic
//   receive-ask    a Mac awaits approval  question mark + mic

let box = CGRect(x: 277, y: 270, width: 560, height: 480) // in master units (y down) → 21 × 18 pt
let pt = CGSize(width: 21, height: 18)
let micStroke = "50", waveStroke = "36"

/// Just one part of the glyph, in black, with menu bar stroke weights; `dx` shifts it sideways.
func part(_ id: String, dx: CGFloat = 0) -> NSImage {
    svg { s in
        remove(node(s, "plate"))
        remove(node(s, id == "mic" ? "waves" : "mic"))
        let g = node(s, id)
        set(g, "stroke", "#000000"); set(g, "opacity", "1")
        set(g, "stroke-width", id == "mic" ? micStroke : waveStroke)
        for case let e as XMLElement in g.children ?? [] where e.attribute(forName: "fill")?.stringValue != nil {
            set(e, "fill", "#000000")
        }
        set(s, "viewBox", "\(box.minX - dx) \(box.minY) \(box.width) \(box.height)")
        set(s, "width", "\(pt.width)"); set(s, "height", "\(pt.height)")
    }
}
let mic = part("mic"), waves = part("waves")
// Receiver: the waves come in from the left and the mic sits to their right.
let inWaves = part("waves", dx: -322), inMic = part("mic", dx: 215)

func menuIcon(_ name: String, _ draw: @escaping (CGContext, NSRect) -> Void) {
    for scale in [1, 2] {
        let w = Int(pt.width) * scale, h = Int(pt.height) * scale
        let data = bitmap(w, h) { ctx in
            let rect = NSRect(x: 0, y: 0, width: w, height: h)
            ctx.saveGState(); draw(ctx, rect); ctx.restoreGState()
        }
        write(data, "clients/macos/App/Resources/MenuBar/\(name)\(scale == 1 ? "" : "@2x").png")
    }
}
/// Runs `body` with the context in master units (y down), so badges line up with the glyph.
func inMaster(_ ctx: CGContext, _ rect: NSRect, _ body: () -> Void) {
    ctx.saveGState()
    let s = rect.height / box.height
    ctx.translateBy(x: 0, y: rect.height); ctx.scaleBy(x: s, y: -s); ctx.translateBy(x: -box.minX, y: -box.minY)
    body()
    ctx.restoreGState()
}
let badge = CGPoint(x: 722, y: 464) // where the waves sit, in master units
func knockout(_ ctx: CGContext, _ draw: () -> Void) {
    ctx.saveGState(); ctx.setBlendMode(.clear); draw(); ctx.restoreGState()
}

menuIcon("send-on") { _, r in mic.draw(in: r); waves.draw(in: r) }
menuIcon("send-standby") { _, r in mic.draw(in: r); waves.draw(in: r, from: .zero, operation: .sourceOver, fraction: 0.35) }
menuIcon("send-off") { ctx, r in
    mic.draw(in: r)
    inMaster(ctx, r) {
        ctx.setLineCap(.round)
        knockout(ctx) {
            ctx.setLineWidth(100); ctx.move(to: CGPoint(x: 300, y: 300)); ctx.addLine(to: CGPoint(x: 600, y: 715)); ctx.strokePath()
        }
        ctx.setLineWidth(44); ctx.move(to: CGPoint(x: 300, y: 300)); ctx.addLine(to: CGPoint(x: 600, y: 715)); ctx.strokePath()
    }
}
menuIcon("setup") { ctx, r in
    mic.draw(in: r)
    inMaster(ctx, r) {
        let plus = CGMutablePath()
        plus.move(to: CGPoint(x: badge.x - 82, y: badge.y)); plus.addLine(to: CGPoint(x: badge.x + 82, y: badge.y))
        plus.move(to: CGPoint(x: badge.x, y: badge.y - 82)); plus.addLine(to: CGPoint(x: badge.x, y: badge.y + 82))
        ctx.setLineCap(.round)
        knockout(ctx) { ctx.setLineWidth(110); ctx.addPath(plus); ctx.strokePath() }
        ctx.setLineWidth(50); ctx.addPath(plus); ctx.strokePath()
    }
}
menuIcon("warning") { ctx, r in
    mic.draw(in: r)
    inMaster(ctx, r) {
        let c = CGPoint(x: badge.x - 10, y: 500), side: CGFloat = 200, h = side * 0.866 // stays inside the canvas
        let tri = CGMutablePath()
        tri.move(to: CGPoint(x: c.x, y: c.y - h * 2 / 3))
        tri.addLine(to: CGPoint(x: c.x + side / 2, y: c.y + h / 3))
        tri.addLine(to: CGPoint(x: c.x - side / 2, y: c.y + h / 3))
        tri.closeSubpath()
        ctx.setLineJoin(.round)
        knockout(ctx) { ctx.setLineWidth(100); ctx.addPath(tri); ctx.strokePath() }
        ctx.setLineWidth(40); ctx.addPath(tri); ctx.drawPath(using: .fillStroke)
        knockout(ctx) {
            ctx.setLineCap(.round); ctx.setLineWidth(30)
            ctx.move(to: CGPoint(x: c.x, y: c.y - 62)); ctx.addLine(to: CGPoint(x: c.x, y: c.y + 8)); ctx.strokePath()
            ctx.fillEllipse(in: CGRect(x: c.x - 17, y: c.y + 40, width: 34, height: 34))
        }
    }
}
menuIcon("receive-on") { _, r in inWaves.draw(in: r); inMic.draw(in: r) }
menuIcon("receive-idle") { _, r in inWaves.draw(in: r, from: .zero, operation: .sourceOver, fraction: 0.35); inMic.draw(in: r) }
menuIcon("receive-ask") { ctx, r in
    inMic.draw(in: r)
    // A question mark where the incoming waves would be.
    let font = inter("Bold", r.height * 0.82)
    let q = NSAttributedString(string: "?", attributes: [.font: font, .foregroundColor: NSColor.black])
    // Center the glyph's ink (not its line box) in the free space, vertically in the canvas.
    let ink = CTLineGetImageBounds(CTLineCreateWithAttributedString(q), ctx)
    let cx = (badge.x - 322 - box.minX) / box.width * r.width
    ctx.textPosition = CGPoint(x: cx - ink.midX, y: r.height / 2 - ink.midY)
    CTLineDraw(CTLineCreateWithAttributedString(q), ctx)
}

// Preview of every state on a light and a dark menu bar, tinted the way macOS tints templates.
let states = ["setup", "send-off", "send-standby", "send-on", "warning", "receive-idle", "receive-on", "receive-ask"]
let cell = CGSize(width: 44, height: 30) // points; drawn at 4x
write(bitmap(Int(cell.width) * states.count * 4, Int(cell.height) * 2 * 4) { ctx in
    ctx.scaleBy(x: 4, y: 4)
    for (row, (bg, fg)) in [(NSColor(white: 0.16, alpha: 1), NSColor.white),
                            (NSColor(white: 0.94, alpha: 1), NSColor.black)].enumerated() {
        let y = CGFloat(row) * cell.height
        bg.setFill(); NSRect(x: 0, y: y, width: cell.width * CGFloat(states.count), height: cell.height).fill()
        for (i, name) in states.enumerated() {
            let png = try! Data(contentsOf: path("clients/macos/App/Resources/MenuBar/\(name)@2x.png"))
            let mask = NSBitmapImageRep(data: png)!.cgImage!
            let r = NSRect(x: CGFloat(i) * cell.width + (cell.width - pt.width) / 2,
                           y: y + (cell.height - pt.height) / 2, width: pt.width, height: pt.height)
            ctx.saveGState(); ctx.clip(to: r, mask: mask); fg.setFill(); r.fill(); ctx.restoreGState()
        }
    }
}, "brand/menubar-preview.png")

print("Done.")
