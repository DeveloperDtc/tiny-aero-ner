import {
  dedupeIdDocumentResults,
  parseIdDocument,
  type DocumentResult,
  type ParseIdDocumentOptions,
} from '@datacomvn/tiny-aero-ner/id-doc';
import { NitroModules } from 'react-native-nitro-modules';
import type { TinyAeroNerOcr } from './TinyAeroNerOcr.nitro';

export type { TinyAeroNerOcr } from './TinyAeroNerOcr.nitro';

export interface OcrStatus {
  readonly platform: 'ios' | 'android' | 'unknown';
  readonly engine: 'apple-vision' | 'mlkit-unbundled' | 'mlkit-bundled' | 'none';
  readonly ready: boolean;
  readonly reason?: string;
}

export interface RawOcrScanResult {
  readonly qrPayloads?: readonly string[];
  readonly textLines?: readonly string[];
  readonly width?: number;
  readonly height?: number;
  readonly nativeMs?: number;
  readonly error?: string;
}

export interface ScanDocumentOptions extends ParseIdDocumentOptions {
  /** Initial max image dimension in pixels (default `2048`). */
  readonly maxDimension?: number;
  /** Retry once at this resolution when initial pass finds no QR/MRZ (default `3200`). */
  readonly retryMaxDimension?: number;
}

export interface ScanDocumentsOptions extends ScanDocumentOptions {
  /** Deduplicate front/back scans sharing the same `documentCode` (default `true`). */
  readonly dedupe?: boolean;
  /** Progress callback fired after each image finishes sequentially. */
  readonly onProgress?: (
    completed: number,
    total: number,
    result: DocumentResult
  ) => void;
}

let cachedOcr: TinyAeroNerOcr | null = null;
let ocrResolved = false;

function getOcrHybridObject(): TinyAeroNerOcr | null {
  if (ocrResolved) {
    return cachedOcr;
  }
  ocrResolved = true;
  try {
    cachedOcr =
      NitroModules.createHybridObject<TinyAeroNerOcr>('TinyAeroNerOcr');
  } catch {
    cachedOcr = null;
  }
  return cachedOcr;
}

export function isOcrAvailable(): boolean {
  return getOcrHybridObject() !== null;
}

export async function getOcrStatus(): Promise<OcrStatus> {
  const hybrid = getOcrHybridObject();
  if (!hybrid) {
    return {
      platform: 'unknown',
      engine: 'none',
      ready: false,
      reason: 'MODEL_NOT_READY',
    };
  }
  try {
    const raw = await hybrid.getOcrStatus();
    return JSON.parse(raw) as OcrStatus;
  } catch {
    return {
      platform: 'unknown',
      engine: 'none',
      ready: false,
      reason: 'OCR_READ_FAILED',
    };
  }
}

/**
 * Scans a single gallery/camera image URI (HEIC/JPEG/PNG, `file://` or `content://`)
 * using OS-native Vision / ML Kit and parses QR/MRZ strictly in pure TypeScript.
 *
 * Never calls `model.pnr2`, never crops to a camera ROI, and never logs PII.
 */
export async function scanDocument(
  uri: string,
  options?: ScanDocumentOptions
): Promise<DocumentResult> {
  const hybrid = getOcrHybridObject();
  if (!hybrid) {
    return { status: 'rejected', reasons: ['MODEL_NOT_READY'] };
  }

  const status = await getOcrStatus();
  if (!status.ready) {
    return { status: 'rejected', reasons: ['MODEL_NOT_READY'] };
  }

  const maxDimension = options?.maxDimension ?? 2048;
  const retryMaxDimension = options?.retryMaxDimension ?? 3200;

  const runOnce = async (dim: number): Promise<DocumentResult> => {
    let raw: RawOcrScanResult;
    try {
      raw = JSON.parse(await hybrid.scanImageRaw(uri, dim)) as RawOcrScanResult;
    } catch {
      return { status: 'rejected', reasons: ['OCR_READ_FAILED'] };
    }

    if (raw.error) {
      return { status: 'rejected', reasons: ['OCR_READ_FAILED'] };
    }

    return parseIdDocument(
      {
        qrPayloads: raw.qrPayloads ?? [],
        textLines: raw.textLines ?? [],
      },
      {
        flightDate: options?.flightDate,
        today: options?.today,
      }
    );
  };

  const first = await runOnce(maxDimension);
  if (
    first.status === 'rejected' &&
    first.reasons.includes('NO_QR_OR_MRZ_FOUND') &&
    retryMaxDimension > maxDimension
  ) {
    return runOnce(retryMaxDimension);
  }
  return first;
}

/**
 * Scans multiple gallery images sequentially so a single unreadable image never
 * fails the whole batch. Optionally deduplicates front + back CCCD scans.
 */
export async function scanDocuments(
  uris: readonly string[],
  options?: ScanDocumentsOptions
): Promise<DocumentResult[]> {
  const results: DocumentResult[] = [];
  const total = uris.length;

  for (let i = 0; i < total; i += 1) {
    const uri = uris[i]!;
    const res = await scanDocument(uri, options);
    results.push(res);
    options?.onProgress?.(i + 1, total, res);
  }

  return (options?.dedupe ?? true)
    ? dedupeIdDocumentResults(results)
    : results;
}
