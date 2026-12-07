// Draws the DMG window background for one release: swift dmg/background.swift <version> <out-dir>
// Writes <out-dir>/background.png (1x) and background@2x.png; dmgbuild joins them into a HiDPI TIFF.
//
// Plain white with an arrow from the app to Applications and a small footer,
// "Telemic <version> by peakviber", in Inter from brand/fonts. White keeps Finder's black icon
// labels readable in light and dark mode.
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
let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

let content = CGSize(width: 640, height: 400)
let size = CGSize(width: content.width, height: content.height + 40)
let appCenter = CGPoint(x: 170, y: 205), applicationsCenter = CGPoint(x: 470, y: 205)
let iconSize: CGFloat = 128

func inter(_ style: String, _ size: CGFloat) -> NSFont {
    let url = root.appendingPathComponent("brand/fonts/Inter-\(style).ttf")
    let d = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as! [CTFontDescriptor]
    return CTFontCreateWithFontDescriptor(d[0], size, nil) as NSFont
}

func draw(_ ctx: CGContext) {
    ctx.setFillColor(.white)
    ctx.fill(CGRect(origin: .zero, size: size))

    // Arrow: a gentle arc with an open head, in Finder's y-down coordinates.
    ctx.saveGState()
    ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)
    let gap: CGFloat = iconSize / 2 + 22
    let from = CGPoint(x: appCenter.x + gap, y: appCenter.y), to = CGPoint(x: applicationsCenter.x - gap, y: applicationsCenter.y)
    let mid = CGPoint(x: (from.x + to.x) / 2, y: from.y - 18)
    let arrow = CGMutablePath()
    arrow.move(to: from)
    arrow.addQuadCurve(to: to, control: mid)
    let t = atan2(to.y - mid.y, to.x - mid.x), head: CGFloat = 14 // head along the end tangent
    arrow.move(to: CGPoint(x: to.x - head * cos(t - 0.6), y: to.y - head * sin(t - 0.6)))
    arrow.addLine(to: to)
    arrow.addLine(to: CGPoint(x: to.x - head * cos(t + 0.6), y: to.y - head * sin(t + 0.6)))
    ctx.setStrokeColor(NSColor(white: 0, alpha: 0.3).cgColor)
    ctx.setLineWidth(4); ctx.setLineCap(.round); ctx.setLineJoin(.round)
    ctx.addPath(arrow); ctx.strokePath()
    ctx.restoreGState()

    // Footer, centred near the bottom of the content area (y up here).
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: "Telemic \(version) by peakviber", attributes: [
        .font: inter("Medium", 11), .foregroundColor: NSColor(white: 0, alpha: 0.4), .kern: 0.2,
    ]))
    let w = CTLineGetTypographicBounds(line, nil, nil, nil)
    ctx.textPosition = CGPoint(x: (size.width - CGFloat(w)) / 2, y: size.height - content.height + 18)
    CTLineDraw(line, ctx)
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
print("DMG background for \(version)")
