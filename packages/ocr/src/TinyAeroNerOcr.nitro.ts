import type { HybridObject } from 'react-native-nitro-modules';

/**
 * Minimal OS-native OCR & QR HybridObject for `@datacomvn/tiny-aero-ner-ocr`.
 *
 * Native Swift/Kotlin implementations intentionally perform ONLY 3 tasks:
 * 1. Decode gallery/camera image with exact EXIF orientation & downscale (no ROI crop).
 * 2. Scan QR barcodes.
 * 3. Recognize text lines.
 *
 * All QR/MRZ parsing, ICAO 9303 check-digit validation, and CCCD cross-checks
 * live in pure TypeScript (`@datacomvn/tiny-aero-ner/id-doc`) so they can be
 * hotfixed over-the-air without a store release.
 */
export interface TinyAeroNerOcr extends HybridObject<{
  ios: 'swift';
  android: 'kotlin';
}> {
  /**
   * Returns JSON: `{ platform, engine, modelMode, ready, reason? }`.
   * On Android unbundled ML Kit builds, checks Play Services `ModuleInstallClient`
   * and returns `ready: false, reason: "MODEL_NOT_READY"` while downloading.
   */
  getOcrStatus(): Promise<string>;

  /**
   * Decodes `uri` (`file://`, POSIX path, or Android `content://`) with EXIF
   * orientation applied, scales down to `maxDimension`, and returns JSON:
   * `{ qrPayloads: string[], textLines: string[], width: number, height: number, nativeMs: number }`
   * or `{ error: string }`. Never logs QR/MRZ/PII payloads.
   */
  scanImageRaw(uri: string, maxDimension: number): Promise<string>;
}
