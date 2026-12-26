import CoreGraphics
import Foundation
import ImageIO
import NitroModules

/**
 * Apple Vision implementation of `TinyAeroNerOcr`.
 *
 * Decodes the photo once, EXIF-aware and downscaled (`CGImageSourceCreateThumbnailAtIndex`: HEIC/JPEG/PNG
 * without a full-resolution bitmap), then hands it to `DocumentImageReader`.
 *
 * Zero QR/MRZ parsing in Swift; zero PII logging.
 */
public final class HybridTinyAeroNerOcr: HybridTinyAeroNerOcrSpec {
  /// Loaded once and kept for the life of the app (~2.5 MB). Nil only if the resource bundle is missing:
  /// scanning then still works with Vision alone.
  private static let mrzReader: OpaquePointer? = {
    let name = "DatacomvnTinyAeroNerAssets"
    let hosts = [Bundle(for: HybridTinyAeroNerOcr.self), Bundle.main]
    for host in hosts {
      if let bundleUrl = host.url(forResource: name, withExtension: "bundle"),
         let modelUrl = Bundle(url: bundleUrl)?.url(forResource: "mrz_ocr", withExtension: "bin"),
         let model = try? Data(contentsOf: modelUrl) {
        return model.withUnsafeBytes {
          tiny_mrz_create($0.bindMemory(to: UInt8.self).baseAddress, model.count)
        }
      }
    }
    return nil
  }()

  public override init() {
    super.init()
  }

  public func getOcrStatus() throws -> Promise<String> {
    return Promise<String>.resolved(
      withResult: #"{"platform":"ios","engine":"apple-vision","ready":true}"#
    )
  }

  public func scanImageRaw(uri: String, maxDimension: Double) throws -> Promise<String> {
    let safeMax = maxDimension.isFinite ? maxDimension : 2048.0
    let clampedMax = max(512, min(4096, Int(safeMax.rounded())))

    return Promise<String>.parallel {
      autoreleasepool {
        let start = CFAbsoluteTimeGetCurrent()
        guard let url = Self.resolveFileUrl(from: uri) else {
          return Self.errorJson("Unsupported image URI. Pass a local file:// URL or path.")
        }
        guard let cgImage = Self.decodeDownscaledImage(url: url, maxPixelSize: clampedMax) else {
          return Self.errorJson("Failed to decode image from URI.")
        }

        let reading: DocumentReading
        do {
          reading = try DocumentImageReader.read(cgImage, mrzReader: Self.mrzReader)
        } catch {
          return Self.errorJson("Vision OCR request failed.")
        }

        let elapsedMs = (CFAbsoluteTimeGetCurrent() - start) * 1000.0
        let payload: [String: Any] = [
          "qrPayloads": reading.qrPayloads,
          "textLines": reading.textLines,
          "flatTextLines": reading.flatTextLines,
          "mrzLines": reading.mrzLines,
          "width": cgImage.width,
          "height": cgImage.height,
          "nativeMs": (elapsedMs * 100).rounded() / 100,
        ]
        return Self.toJson(payload)
      }
    }
  }

  /// Android only: photos are already straightened by `DocumentImageReader` here.
  public func openDocumentScanner(pageLimit: Double) throws -> Promise<String> {
    return Promise<String>.resolved(withResult: #"{"status":"unavailable","uris":[]}"#)
  }

  private static func resolveFileUrl(from raw: String) -> URL? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty {
      return nil
    }
    if let schemeRange = trimmed.range(of: "://") {
      let scheme = trimmed[..<schemeRange.lowerBound].lowercased()
      if scheme != "file" {
        return nil
      }
      // Try URL(string:) first for properly percent-encoded file:// URLs,
      // but verify existence so `#`/`?` in unencoded filenames don't silently truncate.
      if let url = URL(string: trimmed), FileManager.default.fileExists(atPath: url.path) {
        return url
      }
      let stripped = String(trimmed[schemeRange.upperBound...])
      let decoded = stripped.removingPercentEncoding ?? stripped
      if FileManager.default.fileExists(atPath: decoded) {
        return URL(fileURLWithPath: decoded)
      }
      if FileManager.default.fileExists(atPath: stripped) {
        return URL(fileURLWithPath: stripped)
      }
      return nil
    }
    return URL(fileURLWithPath: trimmed)
  }

  private static func decodeDownscaledImage(url: URL, maxPixelSize: Int) -> CGImage? {
    let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, sourceOptions as CFDictionary) else {
      return nil
    }
    let thumbOptions: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary)
  }

  private static func toJson(_ dict: [String: Any]) -> String {
    guard
      let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
      let str = String(data: data, encoding: .utf8)
    else {
      return #"{"error":"JSON serialization failed."}"#
    }
    return str
  }

  private static func errorJson(_ message: String) -> String {
    return toJson(["error": message])
  }
}
