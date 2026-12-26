/**
 * `@datacomvn/tiny-aero-ner`
 *
 * Offline AI passenger extraction library for Vietnamese airline apps:
 * - End-to-end C++20 Nitro Text NER (`parse`, `parseAsync`, `loadModel`)
 * - Built-in pure-TS `.xlsx` Excel import (`readPassengersFromXlsx`)
 * - OS-native OCR/QR (`scanDocument`, `scanDocuments`, Apple Vision / Android
 *   ML Kit **unbundled by default** ~0 KB iOS / ~0.46 MB Android)
 * - Pure-TS identity document parser (`parseIdDocument`, `dedupeIdDocumentResults`)
 *
 * ## Dual-Runtime, Single-Binary Architecture (`PNR2`)
 * Both runtimes consume the same `PNR2` INT8 binary (`v1` ~133 KB or `v2` ~517 KB):
 * - **`NitroRunner`** — React Native production (iOS & Android) executing the
 *   shared C++20 Nitro HybridObject (`TinyAeroNer`) directly over JSI (`parse()`
 *   runs tokenizer + chunker + model + deterministic validation 100% in C++20).
 * - **`PureTsRunner`** — JS/TS fallback when native Nitro bindings are absent.
 *
 * Use {@link createNerRunner} to pick `NitroRunner` automatically when linked
 * and fall back cleanly to `PureTsRunner` otherwise, or call the top-level
 * Nitro HybridObject helpers directly.
 */

import { getTinyAeroNerHybridObject, isNitroAvailable } from './nitro';
import { createNerRunner, NitroRunner, PureTsRunner } from './runners';
import type { TinyAeroNer } from './TinyAeroNer.nitro';

export { createNerRunner, getTinyAeroNerHybridObject, isNitroAvailable };
export { NitroRunner, PureTsRunner };
export { isValidPnr2Buffer, PACKAGE_VERSION, readPnr2HeaderMeta } from './pnr2';
export {
  decodeXlsxWorkbook,
  excelSerialToIsoDate,
  inferExcelColumns,
  readPassengersFromXlsx,
  XlsxReadError,
} from './excel';
export type {
  ExcelColumnCandidate,
  ExcelColumnMapping,
  ExcelColumnRole,
  ExcelPassengerRow,
  ExcelReadOptions,
  ExcelReadResult,
  ExcelReasonCode,
  ExcelSheetSummary,
} from './excel';
export {
  computeMrzCheckDigit,
  dedupeIdDocumentResults,
  extractPrintedCardMetadata,
  foldAsciiLettersUpper,
  foldAsciiUpper,
  inferPassengerType,
  inspectCccdNumber,
  parseCccdQr,
  parseIdDocument,
  parseMrzFromTextLines,
  parsePrintedVietnameseBackMetadata,
  parsePrintedVietnameseId,
  VALID_VN_PROVINCE_CODES,
} from './id-doc';
export type {
  DocumentResult,
  DocumentScanInput,
  IdDocField,
  IdDocFieldStatus,
  IdDocGender,
  IdDocPassenger,
  IdDocPassengerFields,
  IdDocPassengerType,
  IdDocReasonCode,
  IdDocSource,
  IdDocStatus,
  ParsedCccdQr,
  ParsedMrz,
  ParsedPrintedVietnameseId,
  ParseIdDocumentOptions,
  PrintedCardMetadata,
} from './id-doc';
export {
  getOcrStatus,
  isOcrAvailable,
  openDocumentScanner,
  scanDocument,
  scanDocuments,
} from './ocr';
export type {
  DocumentScannerResult,
  OcrStatus,
  RawOcrScanResult,
  ScanDocumentOptions,
  ScanDocumentsOptions,
} from './ocr';
export type { TinyAeroNerOcr } from './TinyAeroNerOcr.nitro';
export type { TinyAeroNer } from './TinyAeroNer.nitro';
export type {
  CreateNerRunnerOptions,
  EngineInfo,
  EngineKind,
  ExtractedContact,
  ExtractedInvoice,
  ExtractedPassenger,
  InferInputSource,
  InferRequest,
  InferResponse,
  KernelStatus,
  ModelCapability,
  ModelVariant,
  NativeDocAttrPrediction,
  NativeInferError,
  NativeInferResult,
  NativeLinkPrediction,
  NativeNeuralPrediction,
  NativeNeuralSpan,
  NativeTitleAttrPrediction,
  NativeTokenInput,
  NerRunner,
  PassengerFieldStatus,
  Pnr2HeaderMeta,
  PureTsKernel,
} from './types';

function requireTinyAeroNerHybridObject(): TinyAeroNer {
  const hybridObject = getTinyAeroNerHybridObject();
  if (!hybridObject) {
    throw new Error(
      '[tiny-aero-ner] Nitro C++ HybridObject "TinyAeroNer" is unavailable. ' +
        'Use PureTsRunner or createNerRunner() in Expo Go, Web, or Node.'
    );
  }
  return hybridObject;
}

/**
 * Direct Nitro wrapper returning the raw JSON string from C++ `getEngineInfo()`.
 */
export function getEngineInfo(): string {
  return requireTinyAeroNerHybridObject().getEngineInfo();
}

/**
 * Direct Nitro wrapper loading a `PNR2` INT8 `ArrayBuffer` (`v1` ~133 KB or `v2` ~517 KB) into C++.
 */
export function loadModel(weightsBuffer: ArrayBuffer): boolean {
  return requireTinyAeroNerHybridObject().loadModel(weightsBuffer);
}

/**
 * Direct Nitro wrapper reporting whether C++ currently holds a loaded `PNR2` model.
 */
export function isModelLoaded(): boolean {
  return requireTinyAeroNerHybridObject().isModelLoaded();
}

/**
 * Direct end-to-end native C++20 wrapper:
 * `rawText` -> C++ Tokenizer -> Chunker (<=512) -> `PNR2` INT8 model
 * -> deterministic calendar/CCCD/age validation -> `ParseResult` JSON string.
 */
export function parse(
  rawText: string,
  flightDate?: string,
  today?: string
): string {
  return requireTinyAeroNerHybridObject().parse(rawText, flightDate, today);
}

/**
 * Asynchronous end-to-end native C++20 wrapper executed on Nitro's background
 * thread pool so large multi-message pastes never block the JS or UI thread.
 */
export function parseAsync(
  rawText: string,
  flightDate?: string,
  today?: string
): Promise<string> {
  return requireTinyAeroNerHybridObject().parseAsync(
    rawText,
    flightDate,
    today
  );
}

/**
 * Direct Nitro wrapper invoking C++ `inferJson(inputJson)`.
 */
export function inferJson(inputJson: string): string {
  return requireTinyAeroNerHybridObject().inferJson(inputJson);
}
