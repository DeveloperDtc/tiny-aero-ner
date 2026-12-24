/**
 * Pure-TS `.xlsx` passenger importer powered by `fflate` (OTA-safe, Node/RN/Web).
 * Re-exported directly from the main `@datacomvn/tiny-aero-ner` entrypoint.
 * Avoids `xlsx@0.18.5` for untrusted user uploads, includes zip-bomb guards,
 * 1900/1904 serial date handling, contact-column denylisting, split-name column
 * joining, and strict CCCD leading-zero cross-validation.
 */

export { readPassengersFromXlsx } from './parse';
export { inferExcelColumns } from './columns';
export {
  decodeXlsxWorkbook,
  excelSerialToIsoDate,
  XlsxReadError,
} from './xlsx';
export type {
  ExcelColumnCandidate,
  ExcelColumnMapping,
  ExcelColumnRole,
  ExcelPassengerRow,
  ExcelReadOptions,
  ExcelReadResult,
  ExcelReasonCode,
  ExcelSheetSummary,
} from './types';
