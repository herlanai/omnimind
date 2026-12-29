import AppKit

// The title bar and the Dock use the same glass artwork. Web views supply
// their own outer shadow, while a macOS icon needs room around the tile.
let output = URL(fileURLWithPath: CommandLine.arguments[1])
let web = CommandLine.arguments.dropFirst(2).contains("--web")
let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .deletingLastPathComponent().appendingPathComponent("assets/omnimind.png")
let artwork = try Data(contentsOf: source)
let pixels = web ? 192 : 1024
let size = CGFloat(pixels)
let inset: CGFloat = web ? 0 : 100

// The nearest square containing the visible tile, in the master PNG's
// top-left pixel coordinates. Exclude the transparent bleed around the icon.
let bounds = CGRect(x: 89, y: 99, width: 1072, height: 1072)
guard let master = NSBitmapImageRep(data: artwork)?.cgImage,
      master.width == 1254, master.height == 1254,
      let tile = master.cropping(to: bounds) else {
    fatalError("Check the glass tile bounds in assets/omnimind.png")
}
let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
let context = NSGraphicsContext(bitmapImageRep: bitmap)!.cgContext
let frame = CGRect(x: 0, y: 0, width: size, height: size)
context.clear(frame)
context.interpolationQuality = .high
if !web {
    context.setShadow(offset: CGSize(width: 0, height: -10), blur: 20,
                      color: NSColor(srgbRed: 0.05, green: 0.10, blue: 0.21, alpha: 0.24).cgColor)
}
context.draw(tile, in: frame.insetBy(dx: inset, dy: inset))
try bitmap.representation(using: .png, properties: [:])!.write(to: output, options: .atomic)
