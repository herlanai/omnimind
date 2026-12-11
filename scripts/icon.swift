import AppKit

let size = NSSize(width: 1024, height: 1024)
let image = NSImage(size: size, flipped: false) { _ in
    let rect = NSRect(x: 83, y: 83, width: 858, height: 858)
    let tile = NSBezierPath(roundedRect: rect, xRadius: 205, yRadius: 205)
    NSGradient(starting: NSColor(srgbRed: 0.74, green: 0.36, blue: 0.27, alpha: 1),
               ending: NSColor(srgbRed: 0.48, green: 0.20, blue: 0.15, alpha: 1))?.draw(in: tile, angle: -70)

    let feather = NSBezierPath()
    feather.move(to: NSPoint(x: 400, y: 379))
    feather.curve(to: NSPoint(x: 417, y: 573), controlPoint1: NSPoint(x: 371, y: 455), controlPoint2: NSPoint(x: 380, y: 519))
    feather.curve(to: NSPoint(x: 698, y: 738), controlPoint1: NSPoint(x: 481, y: 666), controlPoint2: NSPoint(x: 609, y: 733))
    feather.curve(to: NSPoint(x: 557, y: 451), controlPoint1: NSPoint(x: 700, y: 628), controlPoint2: NSPoint(x: 633, y: 506))
    feather.curve(to: NSPoint(x: 400, y: 379), controlPoint1: NSPoint(x: 504, y: 409), controlPoint2: NSPoint(x: 450, y: 387))
    feather.move(to: NSPoint(x: 329, y: 287))
    feather.line(to: NSPoint(x: 601, y: 599))
    feather.move(to: NSPoint(x: 459, y: 439))
    feather.line(to: NSPoint(x: 557, y: 449))
    NSColor(srgbRed: 1, green: 0.95, blue: 0.89, alpha: 1).setStroke()
    feather.lineWidth = 31
    feather.lineCapStyle = .round
    feather.lineJoinStyle = .round
    feather.stroke()
    return true
}
let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
