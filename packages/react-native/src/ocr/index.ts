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
  /** Text read again after straightening the document. Empty when the first pass found a QR. */
  readonly flatTextLines?: readonly string[];
  /** MRZ rows read by the bundled MRZ model, as seen: no check-digit repair. */
  readonly mrzLines?: readonly string[];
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

/** Characters OCR gives for the MRZ filler `<`; lines with one are MRZ rows. */
const MRZ_FILLER = /[<«‹]/;

let cachedReadyStatus: OcrStatus | null = null;

function unavailableStatus(reason: OcrStatus['reason']): OcrStatus {
  return { platform: 'unknown', engine: 'none', ready: false, reason };
}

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
    return unavailableStatus('MODEL_NOT_READY');
  }
  try {
    const raw = await hybrid.getOcrStatus();
    const parsed = JSON.parse(raw) as OcrStatus;
    if (parsed.ready) {
      cachedReadyStatus = parsed;
    }
    return parsed;
  } catch {
    return unavailableStatus('OCR_READ_FAILED');
  }
}

function rankDocumentResult(res: DocumentResult): number {
  if (res.status === 'rejected') {
    // "This is an old CMND" says more than "nothing found".
    return res.reasons.includes('CMND_NO_LONGER_VALID') ? 0.5 : 0;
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

/** Higher rank wins, then fewer reasons to review; on a tie the earlier reading stays. */
function pickBest(results: readonly DocumentResult[]): DocumentResult {
  return results.reduce((best, next) => {
    const diff = rankDocumentResult(next) - rankDocumentResult(best);
    const isBetter =
      diff > 0 || (diff === 0 && next.reasons.length < best.reasons.length);
    return isBetter ? next : best;
  });
}

/**
 * Parses every reading of one photo (as taken, straightened, and each with its
 * MRZ rows replaced by the MRZ model's) and keeps the best one. The model only
 * supplies text: the same check digits and printed-text checks apply to it.
 */
function parseRawScan(
  raw: RawOcrScanResult,
  options: ParseIdDocumentOptions
): DocumentResult {
  const qrPayloads = raw.qrPayloads ?? [];
  const mrzLines = raw.mrzLines ?? [];
  let readings = [raw.textLines ?? []];
  if (raw.flatTextLines?.length) {
    readings.push(raw.flatTextLines);
  }
  if (mrzLines.length > 0) {
    const modelReadings = readings.map((lines) => [
      ...lines.filter((ln) => !MRZ_FILLER.test(ln)),
      ...mrzLines,
    ]);
    // The earlier reading wins a tie. OS OCR often turns `<` into letters that
    // end up in the name, so the model goes first, unless its own name row has
    // digits (never valid there): then it misread that row.
    const hasCleanNameRow = mrzLines.some((ln) => /^[A-Z<]+$/.test(ln));
    readings = hasCleanNameRow
      ? [...modelReadings, ...readings]
      : [...readings, ...modelReadings];
  }
  return pickBest(
    readings.map((textLines) =>
      parseIdDocument({ qrPayloads, textLines }, options)
    )
  );
}

/**
 * Scans a single gallery/camera image URI (HEIC/JPEG/PNG, `file://` or `content://`)
 * using OS-native Vision / ML Kit and parses QR/MRZ strictly in pure TypeScript.
 *
 * When no QR is readable, the document is straightened and read again, and MRZ
 * rows are re-read by the bundled MRZ model.
 *
 * Never calls `model.pnr2` and never logs PII.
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
  ): Promise<{ result: DocumentResult; longSide: number }> => {
    let raw: RawOcrScanResult | null = null;
    try {
      raw = JSON.parse(await hybrid.scanImageRaw(uri, dim)) as RawOcrScanResult;
    } catch {
      // The native call failed: check readiness again before the next photo.
      cachedReadyStatus = null;
    }
    if (!raw || raw.error) {
      return {
        result: { status: 'rejected', reasons: ['OCR_READ_FAILED'] },
        longSide: 0,
      };
    }
    return {
      result: parseRawScan(raw, {
        flightDate: options?.flightDate,
        today: options?.today,
      }),
      longSide: Math.max(raw.width ?? 0, raw.height ?? 0),
    };
  };

  const first = await runOnce(maxDimension);
  const wasDownscaled = first.longSide >= maxDimension - 2;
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

export interface DocumentScannerResult {
  /**
   * `unavailable`: iOS, no Google Play Services, or a device Google does not
   * support (under 1.7 GB RAM). Use your normal image picker instead.
   */
  readonly status: 'ok' | 'cancelled' | 'unavailable';
  /** Local image URIs, ready for `scanDocument` / `scanDocuments`. */
  readonly uris: readonly string[];
}

/**
 * Opens Google's document scan screen on Android (camera or gallery, automatic
 * crop and perspective correction). On iOS it returns `unavailable`:
 * `scanDocument` already straightens photos there.
 */
export async function openDocumentScanner(options?: {
  /** Maximum number of photos, 1-20 (default `2`: front and back). */
  readonly pageLimit?: number;
}): Promise<DocumentScannerResult> {
  const hybrid = getTinyAeroNerOcrHybridObject();
  if (!hybrid) {
    return { status: 'unavailable', uris: [] };
  }
  try {
    return JSON.parse(
      await hybrid.openDocumentScanner(options?.pageLimit ?? 2)
    ) as DocumentScannerResult;
  } catch {
    return { status: 'unavailable', uris: [] };
  }
}
