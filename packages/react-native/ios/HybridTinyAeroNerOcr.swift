import CoreGraphics
import Foundation
import ImageIO
import NitroModules
import Vision

/**
 * Apple Vision implementation of `TinyAeroNerOcr`.
 *
 * Responsibilities (intentionally minimal):
 * - Single-pass EXIF-aware downscaled decode via `CGImageSourceCreateThumbnailAtIndex`
 *   (supports HEIC/JPEG/PNG with zero full-res bitmap redraw and zero ROI crop).
 * - QR barcode detection (`VNDetectBarcodesRequest`).
 * - Text-line recognition (`VNRecognizeTextRequest`, `.accurate`, `usesLanguageCorrection = false`
 *   so MRZ and alphanumeric codes are not autocorrected into dictionary words),
 *   sorted top-to-bottom by bounding box so MRZ lines stay in reading order.
 *
 * Zero QR/MRZ parsing in Swift; zero PII logging.
 */
public final class HybridTinyAeroNerOcr: HybridTinyAeroNerOcrSpec {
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

        let barcodeRequest = VNDetectBarcodesRequest()
        barcodeRequest.symbologies = [.qr]

        let textRequest = VNRecognizeTextRequest()
        textRequest.recognitionLevel = .accurate
        textRequest.usesLanguageCorrection = false
        if let supported = try? textRequest.supportedRecognitionLanguages() {
          let desired = ["vi-VN", "en-US"].filter { supported.contains($0) }
          if !desired.isEmpty {
            textRequest.recognitionLanguages = desired
          }
        } else {
          textRequest.recognitionLanguages = ["en-US"]
        }

        // Image is already oriented upright by `kCGImageSourceCreateThumbnailWithTransform`.
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
        do {
          try handler.perform([barcodeRequest, textRequest])
        } catch {
          return Self.errorJson("Vision OCR request failed.")
        }

        var qrPayloads: [String] = []
        if let barcodeResults = barcodeRequest.results {
          for obs in barcodeResults {
            if let payload = obs.payloadStringValue, !payload.isEmpty {
              qrPayloads.append(payload)
            }
          }
        }

        // Real-world fix (verified on iPhone 12 mini): Apple Vision's QR detector
        // misses dense Vietnamese CCCD QRs on 960-1300 px images (Safari/Zalo saves)
        // because each module is only ~2-3 px. Retry QR-only on an upscaled copy
        // (max 3x, capped at 3072 px) when the first pass found no QR.
        let longEdge = max(cgImage.width, cgImage.height)
        if qrPayloads.isEmpty, longEdge >= 320, longEdge < 1800 {
          let targetMax = min(3072, longEdge * 3)
          if let upscaled = Self.upscaleImage(cgImage, maxPixelSize: targetMax) {
            let retryBarcodeRequest = VNDetectBarcodesRequest()
            retryBarcodeRequest.symbologies = [.qr]
            let retryHandler = VNImageRequestHandler(
              cgImage: upscaled,
              orientation: .up,
              options: [:]
            )
            if (try? retryHandler.perform([retryBarcodeRequest])) != nil,
               let retryResults = retryBarcodeRequest.results {
              for obs in retryResults {
                if let payload = obs.payloadStringValue, !payload.isEmpty {
                  qrPayloads.append(payload)
                }
              }
            }
          }
        }

        // Vision bounding boxes use bottom-left origin: larger `midY` is higher on the page.
        // Group into horizontal rows (strictly transitive) so tilted cards / split MRZ
        // fragments sort deterministically top-to-bottom, then left-to-right.
        let byTop = (textRequest.results ?? []).sorted {
          $0.boundingBox.midY > $1.boundingBox.midY
        }
        var rows: [[VNRecognizedTextObservation]] = []
        for obs in byTop {
          if let lastIdx = rows.indices.last,
             let anchor = rows[lastIdx].first,
             abs(obs.boundingBox.midY - anchor.boundingBox.midY) <= 0.012 {
            rows[lastIdx].append(obs)
          } else {
            rows.append([obs])
          }
        }
        let orderedTextObs = rows.flatMap { row in
          row.sorted { $0.boundingBox.minX < $1.boundingBox.minX }
        }

        var textLines: [String] = []
        for obs in orderedTextObs {
          if let candidate = obs.topCandidates(1).first {
            let trimmed = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
              textLines.append(trimmed)
            }
          }
        }

        let elapsedMs = (CFAbsoluteTimeGetCurrent() - start) * 1000.0
        let payload: [String: Any] = [
          "qrPayloads": qrPayloads,
          "textLines": textLines,
          "width": cgImage.width,
          "height": cgImage.height,
          "nativeMs": (elapsedMs * 100).rounded() / 100,
        ]
        return Self.toJson(payload)
      }
    }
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

  private static func upscaleImage(_ image: CGImage, maxPixelSize: Int) -> CGImage? {
    let longEdge = max(image.width, image.height)
    guard longEdge > 0, maxPixelSize > longEdge else {
      return nil
    }
    let scale = Double(maxPixelSize) / Double(longEdge)
    let newWidth = max(1, Int((Double(image.width) * scale).rounded()))
    let newHeight = max(1, Int((Double(image.height) * scale).rounded()))
    guard
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil,
        width: newWidth,
        height: newHeight,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    else {
      return nil
    }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: newWidth, height: newHeight))
    return context.makeImage()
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
