import AppKit

let output = URL(fileURLWithPath: CommandLine.arguments[1])
let web = CommandLine.arguments.dropFirst(2).contains("--web")
let pixels = web ? 192 : 1024
let side = CGFloat(pixels)

func color(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) -> NSColor {
    NSColor(srgbRed: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
}

let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
let graphic = NSGraphicsContext(bitmapImageRep: bitmap)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = graphic
let canvas = graphic.cgContext
canvas.clear(CGRect(x: 0, y: 0, width: side, height: side))
canvas.scaleBy(x: side / 1024, y: side / 1024)

let outerInset: CGFloat = web ? 4 : 80
let artworkScale: CGFloat = web ? 1 : 864 / 1024
let tile = NSBezierPath(
    roundedRect: NSRect(x: outerInset, y: outerInset, width: 1024 - 2 * outerInset, height: 1024 - 2 * outerInset),
    xRadius: web ? 222 : 196, yRadius: web ? 222 : 196
)
NSGradient(starting: color(77, 79, 75), ending: color(36, 38, 36))!.draw(in: tile, angle: -55)
color(106, 109, 102).withAlphaComponent(0.56).setStroke()
tile.lineWidth = 2
tile.stroke()

canvas.translateBy(x: (1 - artworkScale) * 512, y: (1 - artworkScale) * 512)
canvas.scaleBy(x: artworkScale, y: artworkScale)

// An open ink stroke forms the O, leaving room for a separate copper ink mark.
let loop = NSBezierPath()
loop.move(to: NSPoint(x: 555, y: 759))
loop.curve(to: NSPoint(x: 254, y: 526), controlPoint1: NSPoint(x: 406, y: 784), controlPoint2: NSPoint(x: 265, y: 677))
loop.curve(to: NSPoint(x: 506, y: 241), controlPoint1: NSPoint(x: 242, y: 376), controlPoint2: NSPoint(x: 348, y: 255))
loop.curve(to: NSPoint(x: 772, y: 528), controlPoint1: NSPoint(x: 663, y: 228), controlPoint2: NSPoint(x: 786, y: 371))
color(248, 241, 224).setStroke()
loop.lineWidth = 93
loop.lineCapStyle = .round
loop.stroke()

color(211, 163, 132).setFill()
NSBezierPath(ovalIn: NSRect(x: 662, y: 666, width: 109, height: 109)).fill()

NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using: .png, properties: [:])!.write(to: output)
