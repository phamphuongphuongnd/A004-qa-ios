import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Any photo iOS can open (HEIC, RAW, PNG, the first picture of a GIF) → a plain upright JPEG that fits the TV
/// (Kotlin twin: PhotoRenderer.kt). ImageIO decodes at about the final size, so huge photos stay cheap.
enum PhotoRenderer {
  static func render(uri: String, boxWidth: Int, boxHeight: Int, turn: Int, to target: URL) throws -> (width: Int, height: Int) {
    let source = try ByteSources.open(uri)
    defer { source.close() }
    let data = try readAll(source)
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let image = CGImageSourceCreateWithData(data as CFData, options),
      let info = CGImageSourceCopyPropertiesAtIndex(image, 0, options) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int, let height = info[kCGImagePropertyPixelHeight] as? Int
    else { throw SourceError.failed("not a picture") }
    let orientation = info[kCGImagePropertyOrientation] as? Int ?? 1
    let sideways = (orientation >= 5) != (turn % 180 != 0)
    let (w, h) = sideways ? (height, width) : (width, height)
    let scale = min(1, Double(boxWidth) / Double(w), Double(boxHeight) / Double(h))
    let thumbnail = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true, // upright by EXIF
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: max(1, Int((Double(max(width, height)) * scale).rounded())),
    ] as CFDictionary
    guard let upright = CGImageSourceCreateThumbnailAtIndex(image, 0, thumbnail) else { throw SourceError.failed("cannot decode") }
    let final = try draw(upright, turn: turn)
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    let part = target.appendingPathExtension("part")
    guard let output = CGImageDestinationCreateWithURL(part as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
      throw SourceError.failed("cannot write")
    }
    CGImageDestinationAddImage(output, final, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    guard CGImageDestinationFinalize(output) else { throw SourceError.failed("cannot write") }
    _ = try? FileManager.default.removeItem(at: target)
    try FileManager.default.moveItem(at: part, to: target)
    return (final.width, final.height)
  }

  /// White behind see-through pictures (JPEG would make them black), sRGB (TVs do not know Display P3), and the user's turn.
  private static func draw(_ image: CGImage, turn: Int) throws -> CGImage {
    let sideways = turn % 180 != 0
    let width = sideways ? image.height : image.width
    let height = sideways ? image.width : image.height
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { throw SourceError.failed("no memory") }
    context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.translateBy(x: CGFloat(width) / 2, y: CGFloat(height) / 2)
    context.rotate(by: -CGFloat(turn) * .pi / 180) // Core Graphics counts counter-clockwise
    context.draw(
      image, in: CGRect(x: -CGFloat(image.width) / 2, y: -CGFloat(image.height) / 2, width: CGFloat(image.width), height: CGFloat(image.height)))
    guard let result = context.makeImage() else { throw SourceError.failed("no memory") }
    return result
  }

  private static func readAll(_ source: ByteSource) throws -> Data {
    let limit = 200 * 1024 * 1024
    guard source.size <= Int64(limit) else { throw SourceError.failed("photo too large") }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 256 * 1024)
    while true {
      let n = try buffer.withUnsafeMutableBytes { try source.read(at: Int64(data.count), into: $0.baseAddress!, count: $0.count) }
      if n <= 0 { return data }
      data.append(contentsOf: buffer[0..<n])
      if data.count > limit { throw SourceError.failed("photo too large") }
    }
  }
}
