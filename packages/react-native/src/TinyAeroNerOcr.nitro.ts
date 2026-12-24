import type { HybridObject } from 'react-native-nitro-modules';

/**
 * Native OS-level OCR & QR HybridObject bundled inside `@datacomvn/tiny-aero-ner`.
 *
 * Uses Apple Vision (iOS) and Google ML Kit (Android, **unbundled Play Services
 * only** so app binary overhead stays ~0 KB iOS / ~0.46 MB Android).
 *
 * Zero custom OCR models, zero ONNX Runtime, zero PII logging. All QR/MRZ
 * parsing & validation live in pure TypeScript (`src/id-doc/`) for OTA hotfixes.
 */
export interface TinyAeroNerOcr extends HybridObject<{
  ios: 'swift';
  android: 'kotlin';
}> {
  /**
   * Checks whether OS-native OCR/QR is ready.
   * Returns JSON: `{ platform, engine, ready, reason? }`.
   */
  getOcrStatus(): Promise<string>;

  /**
   * Decodes a gallery/camera image URI (HEIC/JPEG/PNG, `file://` or `content://`)
   * with EXIF orientation applied and runs QR barcode + text-line recognition.
   * Returns JSON: `{ qrPayloads, textLines, width, height, nativeMs }` or `{ error }`.
   *
   * Never logs QR payloads, MRZ lines, or personal data.
   */
  scanImageRaw(uri: string, maxDimension: number): Promise<string>;
}
