import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Synthetic regression media only; no real user photos. Output is always gitignored.
try FileManager.default.createDirectory(atPath: ".context/native-qa", withIntermediateDirectories: true)
let width = 2400, height = 1600
var pixels = [UInt8](repeating: 255, count: width * height * 4)
var seed: UInt32 = 123456789
for y in 0..<height {
  for x in 0..<width {
    let i = (y * width + x) * 4
    for channel in 0..<3 {
      seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
      pixels[i + channel] = UInt8(truncatingIfNeeded: seed)
    }
    // Distinct corners make unintended rotation/mirroring visible after the picker crop.
    if x < 500 && y < 500 { pixels[i] = 240; pixels[i+1] = 30; pixels[i+2] = 30 }
    if x > 1900 && y > 1100 { pixels[i] = 30; pixels[i+1] = 30; pixels[i+2] = 240 }
  }
}
let provider = CGDataProvider(data: Data(pixels) as CFData)!
let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
  bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
  bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider,
  decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
for (name, type, orientation) in [("large-landscape.png", UTType.png, 1), ("rotated-portrait.heic", UTType.heic, 6)] {
  let url = URL(fileURLWithPath: ".context/native-qa/\(name)")
  let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, image, [kCGImagePropertyOrientation: orientation,
    kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
  precondition(CGImageDestinationFinalize(dest))
  let source = CGImageSourceCreateWithURL(url as CFURL, nil)!
  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)! as NSDictionary
  print(name, props[kCGImagePropertyPixelWidth]!, props[kCGImagePropertyPixelHeight]!, props[kCGImagePropertyOrientation] ?? 1,
    try Data(contentsOf: url).count)
}
