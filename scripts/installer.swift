import AppKit

// Finder places live icons over the artwork. Export their coordinates along
// with the PNGs so the preview and the disk image use the same geometry.
let stage = URL(fileURLWithPath: CommandLine.arguments[1])
let version = CommandLine.arguments[2]
let architecture = CommandLine.arguments[3]
let platform = ["arm64": "Apple Silicon", "amd64": "Intel"][architecture] ?? architecture
let width: CGFloat = 680, height: CGFloat = 436
let mid = width / 2
let left: CGFloat = 176, right = width - left, row: CGFloat = 230
let iconSize: CGFloat = 112, labelSize: CGFloat = 13
let layout: [String: Any] = [
    "window": [width, height + 32], // includes Finder's title bar
    "icons": ["omnimind.app": [left, row], "Applications": [right, row]],
    "iconSize": iconSize, "textSize": labelSize
]
try JSONSerialization.data(withJSONObject: layout).write(to: stage.appendingPathComponent("layout.json"))

func color(_ hex: Int, _ opacity: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: opacity)
}

func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: height - y) }
func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
    CGRect(x: x, y: height - y - h, width: w, height: h)
}

func label(_ text: String, _ size: CGFloat, _ weight: NSFont.Weight, _ ink: Int,
           tracking: CGFloat = 0) -> NSAttributedString {
    NSAttributedString(string: text, attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: weight), .kern: tracking,
        .foregroundColor: color(ink)
    ])
}

func drawCentered(_ text: NSAttributedString, _ x: CGFloat, _ y: CGFloat) {
    let size = text.size()
    text.draw(at: point(x - size.width / 2, y + size.height / 2))
}

func glow(_ ctx: CGContext, _ hex: Int, _ opacity: CGFloat, _ x: CGFloat, _ y: CGFloat,
          _ rx: CGFloat, _ ry: CGFloat) {
    ctx.saveGState()
    ctx.translateBy(x: x, y: height - y)
    ctx.scaleBy(x: rx, y: ry)
    let stops = [color(hex, opacity).cgColor, color(hex, 0).cgColor] as CFArray
    let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: stops, locations: nil)!
    ctx.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
    ctx.restoreGState()
}

func wallpaper(_ ctx: CGContext) {
    color(0xf3f6fc).setFill()
    ctx.fill(rect(0, 0, width, height))
    // The same periwinkle, sky and dotted grid as --wallpaper in ui/src/styles.css.
    glow(ctx, 0xd6e2ff, 1, 540, -44, 280, 280)
    glow(ctx, 0xb6d9ec, 1, -34, 480, 370, 310)
    glow(ctx, 0xcbc8f0, 1, -54, 100, 285, 295)
    glow(ctx, 0x9dbceb, 1, 708, 470, 300, 270)
    color(0x213b68, 0.055).setFill()
    for x in stride(from: mid.truncatingRemainder(dividingBy: 16), to: width, by: 16) {
        for y in stride(from: (height / 2).truncatingRemainder(dividingBy: 16), to: height, by: 16) {
            ctx.fillEllipse(in: rect(x - 1, y - 1, 2, 2))
        }
    }

    // Two translucent sweeps meet behind the glass, away from Finder's labels.
    let sweep = NSBezierPath()
    sweep.move(to: point(-4, 218))
    sweep.curve(to: point(684, 370), controlPoint1: point(204, 504), controlPoint2: point(422, 214))
    sweep.line(to: point(684, 447))
    sweep.curve(to: point(-4, 312), controlPoint1: point(458, 178), controlPoint2: point(222, 509))
    sweep.close()
    NSGradient(starting: color(0x97afff, 0.32), ending: color(0xffffff, 0.16))!.draw(in: sweep, angle: 32)
    color(0xffffff, 0.58).setStroke()
    sweep.lineWidth = 1
    sweep.stroke()
    let wave = NSBezierPath()
    wave.move(to: point(-4, 396))
    wave.curve(to: point(684, 130), controlPoint1: point(222, 188), controlPoint2: point(496, 516))
    wave.line(to: point(684, 260))
    wave.curve(to: point(-4, 438), controlPoint1: point(526, 458), controlPoint2: point(242, 194))
    wave.close()
    NSGradient(starting: color(0xffffff, 0.12), ending: color(0x8dbeff, 0.46))!.draw(in: wave, angle: 24)
    wave.stroke()
}

func glass(_ ctx: CGContext) {
    let panel = NSBezierPath(roundedRect: rect(54, 144, width - 108, 198), xRadius: 40, yRadius: 40)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -8), blur: 22, color: color(0x334c8a, 0.14).cgColor)
    color(0xf8fbff, 0.85).setFill()
    panel.fill()
    ctx.restoreGState()
    NSGradient(starting: color(0xffffff, 0.56), ending: color(0xe0ecff, 0.24))!.draw(in: panel, angle: -90)
    color(0xffffff, 0.96).setStroke()
    panel.lineWidth = 1.5
    panel.stroke()

    // A dotted drag trail and a rounded arrow, centered between the real icons.
    let arrow = NSBezierPath()
    arrow.move(to: point(mid - 19, row))
    arrow.line(to: point(mid + 33, row))
    arrow.move(to: point(mid + 18, row - 15))
    arrow.line(to: point(mid + 33, row))
    arrow.line(to: point(mid + 18, row + 15))
    arrow.lineWidth = 5
    arrow.lineJoinStyle = .round
    arrow.lineCapStyle = .round
    color(0x426ac1).setStroke()
    arrow.stroke()
    for i in 0...2 {
        let x = mid - 51 + CGFloat(i) * 10
        color(0x426ac1, 0.22 + CGFloat(i) * 0.23).setFill()
        ctx.fillEllipse(in: rect(x - 2.5, row - 2.5, 5, 5))
    }
}

let icon = NSImage(contentsOf: stage.appendingPathComponent("icon.png"))!
func render(_ scale: Int, _ filename: String, preview: Bool = false) throws {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: Int(width) * scale, pixelsHigh: Int(height) * scale,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)!
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    ctx.interpolationQuality = .high
    wallpaper(ctx)
    glass(ctx)

    let title = label("omnimind", 37, .bold, 0x263147, tracking: -0.65)
    let start = mid - (title.size().width + 54) / 2
    icon.draw(in: rect(start - 5, 34, 54, 54))
    drawCentered(title, mid + 27, 60)
    drawCentered(label("将 omnimind 拖到「应用程序」文件夹", 16, .medium, 0x455675), mid, 107)
    drawCentered(label("macOS   ·   \(platform)   ·   v\(version)", 12, .medium, 0x5d6981, tracking: 0.2), mid, 389)

    if preview {
        let folder = NSImage(contentsOfFile: "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/ApplicationsFolderIcon.icns")
            ?? NSWorkspace.shared.icon(forFile: "/Applications")
        for (x, image, name) in [(left, icon, "omnimind"), (right, folder, "应用程序")] {
            image.draw(in: rect(x - iconSize / 2, row - iconSize / 2, iconSize, iconSize))
            drawCentered(label(name, labelSize, .regular, 0x1d2330), x, row + iconSize / 2 + 12)
        }
    }
    try bitmap.representation(using: .png, properties: [:])!.write(to: stage.appendingPathComponent(filename))
}

try render(1, "installer.png")
try render(2, "installer@2x.png")
try render(2, "preview.png", preview: true)
