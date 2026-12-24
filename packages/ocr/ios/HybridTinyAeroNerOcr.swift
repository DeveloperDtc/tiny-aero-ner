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
 *   so MRZ and alphanumeric codes are not autocorrected into dictionary words).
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
    let clampedMax = max(512, min(4096, Int(maxDimension.rounded())))
    return Promise<String>.parallel {
      let start = CFAbsoluteTimeGetCurrent()
      guard let url = Self.resolveFileUrl(from: uri) else {
        return Self.errorJson("Unsupported image URI. Pass a local file:// URL or path.")
      }
      guard let cgImage = Self.decodeDownscaledImage(url: url, maxPixelSize: clampedMax) else {
        return Self.errorJson("Failed to decode image from URI.")
      }

      var qrPayloads: [String] = []
      var textLines: [String] = []

      let barcodeRequest = VNDetectBarcodesRequest { request, _ in
        guard let results = request.results as? [VNBarcodeObservation] else { return }
        for obs in results {
          if let payload = obs.payloadStringValue, !payload.isEmpty {
            qrPayloads.append(payload)
          }
        }
      }
      barcodeRequest.symbologies = [.qr]

      let textRequest = VNRecognizeTextRequest { request, _ in
        guard let results = request.results as? [VNRecognizedTextObservation] else { return }
        for obs in results {
          if let candidate = obs.topCandidates(1).first {
            let trimmed = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
              textLines.append(trimmed)
            }
          }
        }
      }
      textRequest.recognitionLevel = .accurate
      textRequest.usesLanguageCorrection = false
      textRequest.recognitionLanguages = ["vi-VN", "en-US"]

      // Image is already oriented upright by `kCGImageSourceCreateThumbnailWithTransform`.
      let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
      do {
        try handler.perform([barcodeRequest, textRequest])
      } catch {
        return Self.errorJson("Vision OCR request failed.")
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

  private static func resolveFileUrl(from raw: String) -> URL? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed.hasPrefix("ph://") || trimmed.hasPrefix("assets-library://") {
      return nil
    }
    if trimmed.hasPrefix("file://") {
      return URL(string: trimmed)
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
      return Self.errorJson("JSON serialization failed.")
    }
    return str
  }

  private static func errorJson(_ message: String) -> String {
    return toJson(["error": message])
  }
}
