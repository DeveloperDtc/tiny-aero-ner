import {
  foldAsciiLettersUpper,
  foldAsciiUpper,
  formatIsoDate,
  getDefaultTodayIso,
  genderFromCccd,
  inferPassengerType,
  inspectCccdNumber,
  isValidCivilDate,
  parseIsoDate,
  splitName,
} from '../id-doc/normalize';
import { inferExcelColumns } from './columns';
import { decodeXlsxWorkbook, XlsxReadError, type ParsedCell } from './xlsx';
import type {
  ExcelColumnMapping,
  ExcelPassengerRow,
  ExcelReadOptions,
  ExcelReadResult,
  ExcelReasonCode,
} from './types';

function uniqueReasons(
  list: readonly ExcelReasonCode[]
): readonly ExcelReasonCode[] {
  const out: ExcelReasonCode[] = [];
  for (const r of list) {
    if (!out.includes(r)) {
      out.push(r);
    }
  }
  return out;
}

function parseExcelDateCell(
  cell: ParsedCell | undefined,
  todayYear: number
): string | null | undefined {
  if (!cell) {
    return undefined;
  }
  if (cell.isDateSerial) {
    return cell.dateIso ?? null;
  }
  const raw = cell.raw.trim();
  if (!raw) {
    return undefined;
  }

  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(raw);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidCivilDate(y, m, d) ? formatIsoDate(y, m, d) : null;
  }

  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(raw);
  if (dmyMatch) {
    let d = Number(dmyMatch[1]);
    let m = Number(dmyMatch[2]);
    let y = Number(dmyMatch[3]);
    if ((dmyMatch[3] ?? '').length === 2) {
      const century = Math.floor(todayYear / 100) * 100;
      y = century + y > todayYear ? century - 100 + y : century + y;
    }
    if (d <= 12 && m > 12 && m <= 31) {
      const tmp = d;
      d = m;
      m = tmp;
    }
    return isValidCivilDate(y, m, d) ? formatIsoDate(y, m, d) : null;
  }

  return null;
}

function parseExcelGender(raw: string): 'M' | 'F' | undefined {
  const norm = foldAsciiUpper(raw);
  if (
    norm === 'NAM' ||
    norm === 'M' ||
    norm === 'MALE' ||
    norm === 'MR' ||
    norm === 'MSTR' ||
    norm === 'ANH' ||
    norm === 'ONG'
  ) {
    return 'M';
  }
  if (
    norm === 'NU' ||
    norm === 'F' ||
    norm === 'FEMALE' ||
    norm === 'MS' ||
    norm === 'MRS' ||
    norm === 'MISS' ||
    norm === 'CHI' ||
    norm === 'BA'
  ) {
    return 'F';
  }
  return undefined;
}

function parseExcelPaxType(raw: string): 'ADT' | 'CHD' | 'INF' | undefined {
  const norm = foldAsciiUpper(raw);
  if (norm === 'ADT' || norm === 'ADULT' || norm === 'NGUOI LON') {
    return 'ADT';
  }
  if (norm === 'CHD' || norm === 'CHILD' || norm === 'TRE EM') {
    return 'CHD';
  }
  if (norm === 'INF' || norm === 'INFANT' || norm === 'EM BE') {
    return 'INF';
  }
  return undefined;
}

function isSummaryOrHeaderRow(fullName: string): boolean {
  const norm = foldAsciiUpper(fullName);
  return (
    norm === 'TONG CONG' ||
    norm === 'TONG' ||
    norm === 'TOTAL' ||
    norm === 'SUBTOTAL' ||
    norm === 'HO TEN' ||
    norm === 'HO VA TEN' ||
    norm === 'FULL NAME'
  );
}

function joinNameColumns(
  cells: readonly (ParsedCell | undefined)[],
  mapping: ExcelColumnMapping
): string {
  if (mapping.nameParts && mapping.nameParts.length > 0) {
    const parts = mapping.nameParts.map((col) =>
      foldAsciiLettersUpper(cells[col]?.raw ?? '')
    );
    if (mapping.nameOrder === 'given-first') {
      // [First, (Middle?), Last] -> airline order: LAST FIRST (MIDDLE?)
      if (parts.length === 2) {
        return [parts[1], parts[0]].filter(Boolean).join(' ').trim();
      }
      if (parts.length >= 3) {
        const last = parts[parts.length - 1];
        const rest = parts.slice(0, -1);
        return [last, ...rest].filter(Boolean).join(' ').trim();
      }
    }
    return parts.filter(Boolean).join(' ').trim();
  }
  if (mapping.fullName !== undefined) {
    return foldAsciiLettersUpper(cells[mapping.fullName]?.raw ?? '');
  }
  return '';
}

/**
 * Pure-TS `.xlsx` passenger importer powered by `fflate` (OTA-safe, zero `xlsx@0.18.5`).
 * Reuses the exact civil-date, UTC age, and CCCD validation helpers from `id-doc/normalize`.
 */
export function readPassengersFromXlsx(
  bytes: Uint8Array,
  opts?: ExcelReadOptions
): ExcelReadResult {
  let workbook;
  try {
    workbook = decodeXlsxWorkbook(bytes, {
      sheet: opts?.sheet,
      maxRows: opts?.maxRows,
      maxUncompressedBytes: opts?.maxUncompressedBytes,
      maxEntries: opts?.maxEntries,
      includeHiddenSheets: opts?.includeHiddenSheets,
    });
  } catch (err) {
    if (err instanceof XlsxReadError) {
      return {
        status: 'error',
        sheets: err.sheets,
        columnCandidates: [],
        passengers: [],
        reasons: [err.code],
        message: err.message,
      };
    }
    return {
      status: 'error',
      sheets: [],
      columnCandidates: [],
      passengers: [],
      reasons: ['INVALID_XLSX'],
      message:
        err instanceof Error ? err.message : 'Failed to read .xlsx file.',
    };
  }

  const todayIso =
    opts?.today && parseIsoDate(opts.today) ? opts.today : getDefaultTodayIso();
  const flightDateIso =
    opts?.flightDate && parseIsoDate(opts.flightDate)
      ? opts.flightDate
      : todayIso;
  const todayYear = Number(todayIso.slice(0, 4));

  const inferred = inferExcelColumns(workbook.rows);
  const mapping = opts?.mapping ?? inferred.mapping;
  const hasNameMapping =
    mapping.fullName !== undefined ||
    (mapping.nameParts !== undefined && mapping.nameParts.length > 0);

  if (!opts?.mapping && inferred.needsMapping) {
    return {
      status: 'needs_mapping',
      sheetName: workbook.sheetName,
      sheets: workbook.sheets,
      ...(inferred.headerRowIdx >= 0
        ? { headerRow: workbook.rows[inferred.headerRowIdx]!.rowNumber }
        : {}),
      mapping,
      columnCandidates: inferred.candidates,
      passengers: [],
      reasons: inferred.reasons,
    };
  }

  if (!hasNameMapping) {
    return {
      status: 'needs_mapping',
      sheetName: workbook.sheetName,
      sheets: workbook.sheets,
      ...(inferred.headerRowIdx >= 0
        ? { headerRow: workbook.rows[inferred.headerRowIdx]!.rowNumber }
        : {}),
      mapping,
      columnCandidates: inferred.candidates,
      passengers: [],
      reasons: ['NEEDS_COLUMN_MAPPING'],
    };
  }

  const dataRows =
    inferred.headerRowIdx >= 0
      ? workbook.rows.slice(inferred.headerRowIdx + 1)
      : workbook.rows;

  const passengers: ExcelPassengerRow[] = [];

  for (const row of dataRows) {
    const fullName = joinNameColumns(row.cells, mapping);
    if (!fullName || isSummaryOrHeaderRow(fullName)) {
      continue;
    }

    const rowReasons: ExcelReasonCode[] = [];
    const { surname, givenName } = splitName(fullName);

    // Date of birth
    const dobCell =
      mapping.birthday !== undefined ? row.cells[mapping.birthday] : undefined;
    const dobParsed = parseExcelDateCell(dobCell, todayYear);
    let birthday: string | undefined;
    if (dobParsed === null) {
      rowReasons.push('DOB_INVALID');
    } else if (dobParsed !== undefined) {
      birthday = dobParsed;
    }

    // Gender
    const rawGender =
      mapping.gender !== undefined
        ? (row.cells[mapping.gender]?.raw ?? '')
        : '';
    let gender = rawGender ? parseExcelGender(rawGender) : undefined;

    // Document code + Excel leading-zero restoration for 10-11 digit CCCDs
    const rawDoc =
      mapping.documentCode !== undefined
        ? (row.cells[mapping.documentCode]?.raw ?? '')
        : '';
    const cleanedDoc = rawDoc.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let documentType: 'CCCD' | 'PASSPORT' | undefined;
    let documentCode: string | undefined;

    if (cleanedDoc) {
      if (/^\d{12}$/.test(cleanedDoc)) {
        documentType = 'CCCD';
        documentCode = cleanedDoc;
        const info = inspectCccdNumber(cleanedDoc);
        if (!info.validProvince) {
          rowReasons.push('CCCD_UNKNOWN_PROVINCE');
        }
        if (
          info.birthYear !== undefined &&
          birthday !== undefined &&
          Number(birthday.slice(0, 4)) !== info.birthYear
        ) {
          rowReasons.push('CCCD_DOB_MISMATCH');
        }
        if (
          info.gender !== undefined &&
          gender !== undefined &&
          gender !== info.gender
        ) {
          rowReasons.push('CCCD_GENDER_MISMATCH');
        }
        // Blank or absent gender cell: take it from a CCCD that passed its checks.
        if (
          !rawGender.trim() &&
          info.validProvince &&
          !rowReasons.includes('CCCD_DOB_MISMATCH')
        ) {
          gender = genderFromCccd(cleanedDoc);
        }
      } else if (/^\d{10,11}$/.test(cleanedDoc)) {
        const padded = cleanedDoc.padStart(12, '0');
        documentType = 'CCCD';
        documentCode = padded;
        const info = inspectCccdNumber(padded);
        const matchesDob =
          info.birthYear !== undefined &&
          birthday !== undefined &&
          Number(birthday.slice(0, 4)) === info.birthYear;
        const matchesGender =
          info.gender !== undefined &&
          gender !== undefined &&
          gender === info.gender;
        // Round 2 consensus: padded CCCD is ONLY auto-accepted when province,
        // DOB birth year, AND gender ALL match. Otherwise flag for review.
        if (!info.validProvince || !matchesDob || !matchesGender) {
          rowReasons.push('CCCD_LEADING_ZERO_LOST');
        }
      } else if (/^[A-Z]{1,2}\d{6,9}$/.test(cleanedDoc)) {
        documentType = 'PASSPORT';
        documentCode = cleanedDoc;
      } else if (/^\d{9}$/.test(cleanedDoc)) {
        // 9-digit legacy CMND is no longer valid for domestic VN flights.
        documentType = 'CCCD';
        documentCode = cleanedDoc;
        rowReasons.push('CCCD_LEADING_ZERO_LOST');
      }
    }

    // Passenger type (DOB always overrides row text when present)
    const rawPaxType =
      mapping.passengerType !== undefined
        ? (row.cells[mapping.passengerType]?.raw ?? '')
        : '';
    const explicitType = rawPaxType ? parseExcelPaxType(rawPaxType) : undefined;
    let passengerType: 'ADT' | 'CHD' | 'INF' | undefined = explicitType;

    if (birthday) {
      const derived = inferPassengerType(birthday, flightDateIso, todayIso);
      if (derived === 'OUT_OF_RANGE') {
        rowReasons.push('DOB_OUT_OF_RANGE');
      } else if (derived) {
        if (explicitType && explicitType !== derived) {
          rowReasons.push('PAX_TYPE_AGE_MISMATCH');
        }
        passengerType = derived;
      }
    }

    const finalReasons = uniqueReasons(rowReasons);
    passengers.push({
      rowNumber: row.rowNumber,
      status: finalReasons.length === 0 ? 'accepted' : 'review',
      fullName,
      ...(surname !== undefined ? { surname } : {}),
      ...(givenName !== undefined ? { givenName } : {}),
      ...(gender !== undefined ? { gender } : {}),
      ...(passengerType !== undefined ? { passengerType } : {}),
      ...(birthday !== undefined ? { birthday } : {}),
      ...(documentType !== undefined ? { documentType } : {}),
      ...(documentCode !== undefined ? { documentCode } : {}),
      reasons: finalReasons,
    });
  }

  return {
    status: 'ok',
    sheetName: workbook.sheetName,
    sheets: workbook.sheets,
    ...(inferred.headerRowIdx >= 0
      ? { headerRow: workbook.rows[inferred.headerRowIdx]!.rowNumber }
      : {}),
    mapping,
    columnCandidates: inferred.candidates,
    passengers,
    reasons: [],
  };
}
