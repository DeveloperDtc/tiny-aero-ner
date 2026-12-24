import {
  dedupeIdDocumentResults,
  parseIdDocument,
  type DocumentResult,
  type ParseIdDocumentOptions,
} from '../id-doc';
import { getTinyAeroNerOcrHybridObject } from '../nitro';

export interface OcrStatus {
  readonly platform: 'ios' | 'android' | 'unknown';
  readonly engine: 'apple-vision' | 'mlkit-unbundled' | 'none';
  readonly ready: boolean;
  readonly reason?:
    'MODEL_NOT_READY' | 'PLAY_SERVICES_UNAVAILABLE' | 'OCR_READ_FAILED';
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
  /** Retry once at this resolution when initial pass was downscaled and fails (default `3200`). */
  readonly retryMaxDimension?: number;
}

export interface ScanDocumentsOptions extends ScanDocumentOptions {
  /** Deduplicate front/back scans sharing the same document identity (default `true`). */
  readonly dedupe?: boolean;
  /** Progress callback fired after each image finishes sequentially. */
  readonly onProgress?: (
    completed: number,
    total: number,
    result: DocumentResult
  ) => void;
}

let cachedReadyStatus: OcrStatus | null = null;

function sanitizeDimension(val: number | undefined, fallback: number): number {
  if (val === undefined || !Number.isFinite(val)) {
    return fallback;
  }
  return Math.max(512, Math.min(4096, Math.round(val)));
}

export function isOcrAvailable(): boolean {
  return getTinyAeroNerOcrHybridObject() !== null;
}

/**
 * Checks OS-native OCR readiness. Caches positive `ready: true` results so
 * batch scans don't issue redundant Play Services IPC calls per photo.
 */
export async function getOcrStatus(forceRefresh = false): Promise<OcrStatus> {
  if (!forceRefresh && cachedReadyStatus?.ready) {
    return cachedReadyStatus;
  }
  const hybrid = getTinyAeroNerOcrHybridObject();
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
    const parsed = JSON.parse(raw) as OcrStatus;
    if (parsed.ready) {
      cachedReadyStatus = parsed;
    }
    return parsed;
  } catch {
    return {
      platform: 'unknown',
      engine: 'none',
      ready: false,
      reason: 'OCR_READ_FAILED',
    };
  }
}

function rankDocumentResult(res: DocumentResult): number {
  if (res.status === 'rejected') {
    return 0;
  }
  const isVerified = res.source === 'qr' || res.source?.startsWith('mrz');
  if (isVerified) {
    return res.status === 'accepted' ? 5 : 4;
  }
  if (res.source === 'ocr-text') {
    return res.passenger?.documentCode ? 3 : 2;
  }
  return 1;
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
  const hybrid = getTinyAeroNerOcrHybridObject();
  if (!hybrid) {
    return { status: 'rejected', reasons: ['MODEL_NOT_READY'] };
  }

  const status = await getOcrStatus();
  if (!status.ready) {
    const reason = status.reason ?? 'MODEL_NOT_READY';
    return { status: 'rejected', reasons: [reason] };
  }

  const maxDimension = sanitizeDimension(options?.maxDimension, 2048);
  const retryMaxDimension = sanitizeDimension(options?.retryMaxDimension, 3200);

  const runOnce = async (
    dim: number
  ): Promise<{ result: DocumentResult; width: number; height: number }> => {
    let raw: RawOcrScanResult;
    try {
      raw = JSON.parse(await hybrid.scanImageRaw(uri, dim)) as RawOcrScanResult;
    } catch {
      cachedReadyStatus = null;
      return {
        result: { status: 'rejected', reasons: ['OCR_READ_FAILED'] },
        width: 0,
        height: 0,
      };
    }

    if (raw.error) {
      return {
        result: { status: 'rejected', reasons: ['OCR_READ_FAILED'] },
        width: 0,
        height: 0,
      };
    }

    const result = parseIdDocument(
      {
        qrPayloads: raw.qrPayloads ?? [],
        textLines: raw.textLines ?? [],
      },
      {
        flightDate: options?.flightDate,
        today: options?.today,
      }
    );
    return {
      result,
      width: raw.width ?? 0,
      height: raw.height ?? 0,
    };
  };

  const first = await runOnce(maxDimension);
  const wasDownscaled = Math.max(first.width, first.height) >= maxDimension - 2;
  const shouldRetry =
    wasDownscaled &&
    retryMaxDimension > maxDimension &&
    ((first.result.status === 'rejected' &&
      first.result.reasons.includes('NO_QR_OR_MRZ_FOUND')) ||
      first.result.reasons.includes('MRZ_CHECK_DIGIT_FAILED') ||
      first.result.source === 'ocr-text');

  if (shouldRetry) {
    const second = await runOnce(retryMaxDimension);
    if (rankDocumentResult(second.result) >= rankDocumentResult(first.result)) {
      return second.result;
    }
  }
  return first.result;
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
    const scanned = await scanDocument(uri, options);
    const tagged: DocumentResult = { ...scanned, sourceIndices: [i] };
    results.push(tagged);
    if (options?.onProgress) {
      try {
        options.onProgress(i + 1, total, tagged);
      } catch {
        // Never allow a progress listener error to abort the batch scan.
      }
    }
  }

  return (options?.dedupe ?? true) ? dedupeIdDocumentResults(results) : results;
}
