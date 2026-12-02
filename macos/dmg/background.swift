// Draws the DMG window background for one release: swift dmg/background.swift <version> <out-dir>
// Writes <out-dir>/background.png (1x) and background@2x.png; dmgbuild joins them into a HiDPI TIFF.
//
// The gradient starts from the logo's blue→cyan (brand/telemic.svg) and shifts its hues, angle and
// glow by a seed taken from the version, so every release looks a little different but on-brand.
// Text is Inter from brand/fonts, never the system font.
//
// Layout (points, origin top-left) must match dmg/settings.py: content area 640×400, icons 128 pt,
// Telemic.app centred at (170, 205), Applications at (470, 205). The image is 40 pt taller than
// that, so the window never shows an unpainted strip whatever the title bar's height.
import AppKit

let args = CommandLine.arguments
guard args.count == 3 else {
    FileHandle.standardError.write("usage: swift background.swift <version> <out-dir>\n".data(using: .utf8)!)
    exit(2)
}
let version = args[1]
let outDir = URL(fileURLWithPath: args[2])
let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

let content = CGSize(width: 640, height: 400)
let size = CGSize(width: content.width, height: content.height + 40)
let appCenter = CGPoint(x: 170, y: 205), applicationsCenter = CGPoint(x: 470, y: 205)
let iconSize: CGFloat = 128

func inter(_ style: String, _ size: CGFloat) -> NSFont {
    let url = root.appendingPathComponent("brand/fonts/Inter-\(style).ttf")
    let d = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as! [CTFontDescriptor]
    return CTFontCreateWithFontDescriptor(d[0], size, nil) as NSFont
}

// MARK: - Seed

/// FNV-1a of the version, then SplitMix64: the same version always draws the same background.
var state: UInt64 = version.utf8.reduce(0xcbf2_9ce4_8422_2325) { ($0 ^ UInt64($1)) &* 0x100_0000_01b3 }
func random() -> CGFloat {
    state &+= 0x9e37_79b9_7f4a_7c15
    var z = state
    z = (z ^ (z >> 30)) &* 0xbf58_476d_1ce4_e5b9
    z = (z ^ (z >> 27)) &* 0x94d0_49bb_1331_11eb
    z ^= z >> 31
    return CGFloat(z >> 11) / CGFloat(1 << 53)
}
func random(_ lo: CGFloat, _ hi: CGFloat) -> CGFloat { lo + (hi - lo) * random() }

// Brand stops: #296BFA (hue ≈ 221°) → #0DBFCC (hue ≈ 184°). Shift both together, by at most
// ±18°, so a release lands somewhere between indigo-blue and teal and never leaves the family.
let shift = random(-18, 18) / 360
let angle = random(-0.35, 0.35) // radians off the logo's top-left → bottom-right diagonal
let glow = CGPoint(x: random(0.15, 0.85), y: random(0.55, 0.95))
func hsb(_ h: CGFloat, _ s: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    var h = (h + shift).truncatingRemainder(dividingBy: 1); if h < 0 { h += 1 }
    return NSColor(hue: h, saturation: s, brightness: b, alpha: a).cgColor
}
// Deeper than the icon so Finder's labels and the white text read well on it.
let start = hsb(221 / 360, 0.86, 0.62), end = hsb(184 / 360, 0.92, 0.52)
let glowColor = hsb(200 / 360, 0.55, 1.0, 0.35)

// MARK: - Drawing

func draw(_ ctx: CGContext) {
    let rgb = CGColorSpaceCreateDeviceRGB()
    // Work in Finder's coordinates (y down) so positions match settings.py.
    ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)

    // Gradient along the logo's diagonal, turned by the seed.
    let c = CGPoint(x: content.width / 2, y: content.height / 2)
    let dir = CGFloat.pi / 4 + angle, r = hypot(size.width, size.height) / 2
    let a = CGPoint(x: c.x - cos(dir) * r, y: c.y - sin(dir) * r)
    let b = CGPoint(x: c.x + cos(dir) * r, y: c.y + sin(dir) * r)
    let grad = CGGradient(colorsSpace: rgb, colors: [start, end] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(grad, start: a, end: b, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])

    // A soft light glow somewhere near the bottom, and a faint vignette at the edges.
    let gp = CGPoint(x: glow.x * size.width, y: glow.y * content.height)
    let glowGrad = CGGradient(colorsSpace: rgb, colors: [glowColor, hsb(200 / 360, 0.55, 1.0, 0)] as CFArray,
                              locations: [0, 1])!
    ctx.drawRadialGradient(glowGrad, startCenter: gp, startRadius: 0, endCenter: gp, endRadius: size.width * 0.6, options: [])
    let vignette = CGGradient(colorsSpace: rgb, colors: [NSColor(white: 0, alpha: 0).cgColor,
                                                         NSColor(white: 0, alpha: 0.22).cgColor] as CFArray,
                              locations: [0.55, 1])!
    ctx.drawRadialGradient(vignette, startCenter: c, startRadius: 0, endCenter: c, endRadius: r * 1.05, options: [.drawsAfterEndLocation])

    // Arrow from the app to Applications: a gentle arc with a rounded head.
    let gap: CGFloat = iconSize / 2 + 22
    let from = CGPoint(x: appCenter.x + gap, y: appCenter.y), to = CGPoint(x: applicationsCenter.x - gap, y: applicationsCenter.y)
    let mid = CGPoint(x: (from.x + to.x) / 2, y: from.y - 18)
    let arrow = CGMutablePath()
    arrow.move(to: from)
    arrow.addQuadCurve(to: to, control: mid)
    // Head along the curve's end tangent.
    let t = atan2(to.y - mid.y, to.x - mid.x), head: CGFloat = 15
    arrow.move(to: CGPoint(x: to.x - head * cos(t - 0.6), y: to.y - head * sin(t - 0.6)))
    arrow.addLine(to: to)
    arrow.addLine(to: CGPoint(x: to.x - head * cos(t + 0.6), y: to.y - head * sin(t + 0.6)))
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: 1), blur: 6, color: NSColor(white: 0, alpha: 0.25).cgColor)
    ctx.setStrokeColor(NSColor(white: 1, alpha: 0.9).cgColor)
    ctx.setLineWidth(5); ctx.setLineCap(.round); ctx.setLineJoin(.round)
    ctx.addPath(arrow); ctx.strokePath()
    ctx.restoreGState()

    // Text, drawn with the context flipped back so glyphs stand upright.
    func text(_ s: String, _ font: NSFont, _ alpha: CGFloat, centerX: CGFloat, baseline: CGFloat, kern: CGFloat = 0) {
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: [
            .font: font, .foregroundColor: NSColor(white: 1, alpha: alpha), .kern: kern,
        ]))
        let w = CTLineGetTypographicBounds(line, nil, nil, nil)
        ctx.saveGState()
        ctx.translateBy(x: centerX - CGFloat(w) / 2, y: baseline); ctx.scaleBy(x: 1, y: -1)
        ctx.textPosition = .zero
        ctx.setShadow(offset: CGSize(width: 0, height: -1), blur: 4, color: NSColor(white: 0, alpha: 0.25).cgColor)
        CTLineDraw(line, ctx)
        ctx.restoreGState()
    }
    text("Drag to install", inter("Bold", 26), 1, centerX: size.width / 2, baseline: 74, kern: -0.3)
    text("Drop Telemic on Applications", inter("Medium", 14), 0.78, centerX: size.width / 2, baseline: 98)
    text("Version \(version)", inter("Medium", 12), 0.7, centerX: size.width / 2, baseline: content.height - 22, kern: 0.2)
}

func png(scale: Int) -> Data {
    let w = Int(size.width) * scale, h = Int(size.height) * scale
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size // 72 dpi at 1x, 144 dpi at 2x, which tiffutil -cathidpicheck expects
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    draw(NSGraphicsContext.current!.cgContext) // already in points: rep.size scales it
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

try! FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
try! png(scale: 1).write(to: outDir.appendingPathComponent("background.png"))
try! png(scale: 2).write(to: outDir.appendingPathComponent("background@2x.png"))
print("DMG background for \(version): hue shift \(Int((shift * 360).rounded()))°")
