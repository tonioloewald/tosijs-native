// Draws an SVG or PNG as PNGs of given sizes, with AppKit (no dependency: every Mac that
// builds an Apple app has it). Run by bin/launch.ts:
//
//   swift bin/raster.swift <image> <out.png>:width:<pixels> <out.png>:long:<pixels> …
//
// `width` sets the width; `long` sets the longer side; `icon` is a width too, its corners rounded as an
// app's icon is drawn.
// The aspect is always kept, and the
// image's own size (an SVG's width and height or viewBox) is printed as `size <w> <h>`.
import AppKit

let args = CommandLine.arguments
guard args.count >= 2, let image = NSImage(contentsOfFile: args[1]),
      image.size.width > 0, image.size.height > 0 else {
    FileHandle.standardError.write("raster: cannot read \(args.count > 1 ? args[1] : "no image")\n".data(using: .utf8)!)
    exit(1)
}
let aspect = image.size.height / image.size.width
print("size \(image.size.width) \(image.size.height)")

for spec in args.dropFirst(2) {
    let parts = spec.split(separator: ":").map(String.init)
    guard parts.count == 3, let pixels = Double(parts[2]), pixels >= 1 else {
        FileHandle.standardError.write("raster: \(spec) is not <out.png>:width|long|icon:<pixels>\n".data(using: .utf8)!)
        exit(1)
    }
    let width = parts[1] == "long" && aspect > 1 ? pixels / aspect : pixels
    let w = Int(width.rounded()), h = max(1, Int((width * aspect).rounded()))
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)
    else { exit(1) }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current?.imageInterpolation = .high
    let all = NSRect(x: 0, y: 0, width: w, height: h)
    if parts[1] == "icon" {
        NSBezierPath(roundedRect: all, xRadius: width * 0.225, yRadius: width * 0.225).addClip()
    }
    image.draw(in: all)
    NSGraphicsContext.restoreGraphicsState()
    guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
    do {
        try png.write(to: URL(fileURLWithPath: parts[0]))
    } catch {
        FileHandle.standardError.write("raster: \(parts[0]): \(error)\n".data(using: .utf8)!)
        exit(1)
    }
    print("wrote \(parts[0]) \(w) \(h)")
}
