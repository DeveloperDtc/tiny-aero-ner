/**
 * `@datacomvn/tiny-aero-ner/id-doc`
 *
 * Pure-TS, zero-model identity document parser (OTA-safe, Node/RN/Web).
 * Supports Vietnamese CCCD chip (2021) QR, Thẻ Căn cước (2024) QR (`>= 7` fields),
 * and ICAO 9303 MRZ TD1 / TD3 with strict check-digit verification and OCR name
 * cross-checking.
 */

export { dedupeIdDocumentResults, parseIdDocument } from './parse';
export { parseCccdQr } from './qr';
export type { ParsedCccdQr } from './qr';
export { computeMrzCheckDigit, parseMrzFromTextLines } from './mrz';
export type { ParsedMrz } from './mrz';
export {
  extractPrintedCardMetadata,
  parsePrintedVietnameseBackMetadata,
  parsePrintedVietnameseId,
} from './printed';
export type { ParsedPrintedVietnameseId, PrintedCardMetadata } from './printed';
export {
  foldAsciiLettersUpper,
  foldAsciiUpper,
  inferPassengerType,
  inspectCccdNumber,
  VALID_VN_PROVINCE_CODES,
} from './normalize';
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
  ParseIdDocumentOptions,
} from './types';
