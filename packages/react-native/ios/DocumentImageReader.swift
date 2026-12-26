import CoreGraphics
import CoreImage
import Foundation
import Vision

/// Everything read from one photo. `flatTextLines` and `mrzLines` are only filled when the photo has no
/// readable QR on the first pass.
struct DocumentReading {
  var qrPayloads: [String] = []
  var textLines: [String] = []
  var flatTextLines: [String] = []
  var mrzLines: [String] = []
}

/// Reads QR codes and text from a decoded photo with Apple Vision.
///
/// 1. The photo as it is: QR + text. A readable QR ends the work here.
/// 2. No QR: find the document, straighten and enlarge it, then read QR + text again.
/// 3. MRZ rows found by Vision are read a second time by `MrzReader` (C++), which is trained on that font.
///
/// Parsing and all accepted/review decisions stay in TypeScript.
enum DocumentImageReader {
  private struct TextLine {
    let text: String
    /// Pixel corners of the text, top-left origin: top-left, top-right, bottom-right, bottom-left.
    let quad: [Float]
  }

  private static let flatLongEdge = 2048.0
  private static let ciContext = CIContext(options: [.cacheIntermediates: false])

  static func read(_ image: CGImage, mrzReader: OpaquePointer?) throws -> DocumentReading {
    var result = DocumentReading()
    let first = try recognize(image)
    result.qrPayloads = first.qr
    result.textLines = first.lines.map(\.text)
    if !result.qrPayloads.isEmpty { return result }

    let flat = flatten(image)
    let second = flat.flatMap { try? recognize($0) }
    if let second {
      result.qrPayloads = second.qr
      result.flatTextLines = second.lines.map(\.text)
    }

    // Vision misses dense CCCD QRs on small photos because each module is only 2-3 px.
    let longEdge = max(image.width, image.height)
    if result.qrPayloads.isEmpty, longEdge >= 320, longEdge < 1800,
       let upscaled = redraw(image, longEdge: min(3072, longEdge * 3)) {
      result.qrPayloads = (try? recognizeQr(upscaled)) ?? []
    }

    if result.qrPayloads.isEmpty, let mrzReader {
      if let flat, let second {
        result.mrzLines = readMrz(flat, lines: second.lines, reader: mrzReader)
      }
      if result.mrzLines.count < 2 {
        result.mrzLines = readMrz(image, lines: first.lines, reader: mrzReader)
      }
    }
    return result
  }

  // MARK: - Vision

  private static func recognize(_ image: CGImage) throws -> (qr: [String], lines: [TextLine]) {
    let barcodes = VNDetectBarcodesRequest()
    barcodes.symbologies = [.qr]
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    // Off, so MRZ and document numbers are not corrected into dictionary words.
    text.usesLanguageCorrection = false
    if let supported = try? text.supportedRecognitionLanguages() {
      let desired = ["vi-VN", "en-US"].filter { supported.contains($0) }
      if !desired.isEmpty { text.recognitionLanguages = desired }
    } else {
      text.recognitionLanguages = ["en-US"]
    }
    let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
    do {
      try handler.perform([barcodes, text])
    } catch {
      // One failing request fails the whole batch (the iOS simulator cannot run the QR one): keep the text.
      try handler.perform([text])
    }
    return (payloads(barcodes), orderedLines(text.results ?? [], image: image))
  }

  private static func recognizeQr(_ image: CGImage) throws -> [String] {
    let barcodes = VNDetectBarcodesRequest()
    barcodes.symbologies = [.qr]
    try VNImageRequestHandler(cgImage: image, orientation: .up, options: [:]).perform([barcodes])
    return payloads(barcodes)
  }

  private static func payloads(_ request: VNDetectBarcodesRequest) -> [String] {
    (request.results ?? []).compactMap(\.payloadStringValue).filter { !$0.isEmpty }
  }

  /// Top to bottom, then left to right. Lines are first grouped into rows, which keeps the order stable for
  /// split MRZ fragments and tilted cards. Vision uses a bottom-left origin: larger `midY` is higher.
  private static func orderedLines(_ observations: [VNRecognizedTextObservation], image: CGImage) -> [TextLine] {
    var rows: [[VNRecognizedTextObservation]] = []
    for obs in observations.sorted(by: { $0.boundingBox.midY > $1.boundingBox.midY }) {
      if let anchor = rows.last?.first, abs(obs.boundingBox.midY - anchor.boundingBox.midY) <= 0.012 {
        rows[rows.count - 1].append(obs)
      } else {
        rows.append([obs])
      }
    }
    let width = Float(image.width), height = Float(image.height)
    return rows
      .flatMap { $0.sorted { $0.boundingBox.minX < $1.boundingBox.minX } }
      .compactMap { obs in
        let text = obs.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if text.isEmpty { return nil }
        let quad = [obs.topLeft, obs.topRight, obs.bottomRight, obs.bottomLeft].flatMap {
          [Float($0.x) * width, (1 - Float($0.y)) * height]
        }
        return TextLine(text: text, quad: quad)
      }
  }

  // MARK: - Straightening

  /// Crops the document out of the photo, removes its perspective and enlarges it (3x at most).
  private static func flatten(_ image: CGImage) -> CGImage? {
    let request = VNDetectDocumentSegmentationRequest()
    let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
    guard (try? handler.perform([request])) != nil,
          let document = request.results?.first,
          document.confidence > 0.5,
          document.boundingBox.width * document.boundingBox.height > 0.05
    else { return nil }

    let width = Double(image.width), height = Double(image.height)
    func corner(_ point: CGPoint) -> CIVector { CIVector(x: point.x * width, y: point.y * height) }
    let flat = CIImage(cgImage: image).applyingFilter("CIPerspectiveCorrection", parameters: [
      "inputTopLeft": corner(document.topLeft),
      "inputTopRight": corner(document.topRight),
      "inputBottomLeft": corner(document.bottomLeft),
      "inputBottomRight": corner(document.bottomRight),
    ])
    let longEdge = max(flat.extent.width, flat.extent.height)
    guard min(flat.extent.width, flat.extent.height) >= 100, longEdge.isFinite else { return nil }
    guard let cropped = ciContext.createCGImage(flat, from: flat.extent) else { return nil }
    return redraw(cropped, longEdge: Int(min(max(longEdge, flatLongEdge), longEdge * 3))) ?? cropped
  }

  /// Returns nil when the image is already that large.
  private static func redraw(_ image: CGImage, longEdge target: Int) -> CGImage? {
    let current = max(image.width, image.height)
    guard current > 0, target > current else { return nil }
    let scale = Double(target) / Double(current)
    let width = max(1, Int((Double(image.width) * scale).rounded()))
    let height = max(1, Int((Double(image.height) * scale).rounded()))
    guard
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    else { return nil }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
  }

  // MARK: - MRZ

  private static func readMrz(_ image: CGImage, lines: [TextLine], reader: OpaquePointer) -> [String] {
    // Most photos without a QR still have no MRZ (card fronts): skip the grey copy for them.
    guard lines.contains(where: { $0.text.contains("<") || $0.text.contains("«") || $0.text.contains("‹") }) else {
      return []
    }
    let width = image.width, height = image.height
    var gray = [UInt8](repeating: 0, count: width * height)
    let drawn = gray.withUnsafeMutableBytes { buffer -> Bool in
      guard let context = CGContext(
        data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
      ) else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    guard drawn else { return [] }
    let texts = lines.map { $0.text.replacingOccurrences(of: "\n", with: " ") }.joined(separator: "\n")
    guard let raw = tiny_mrz_read(reader, gray, width, height, width, lines.flatMap(\.quad), lines.count, texts) else {
      return []
    }
    defer { tiny_mrz_free(raw) }
    return String(cString: raw).split(separator: "\n").map(String.init)
  }
}
