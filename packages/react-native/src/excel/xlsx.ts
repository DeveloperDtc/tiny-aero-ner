import { strFromU8, unzipSync } from 'fflate';
import {
  daysFromCivil,
  formatIsoDate,
  isValidCivilDate,
} from '../id-doc/normalize';
import type { ExcelReasonCode, ExcelSheetSummary } from './types';

export interface ParsedCell {
  readonly raw: string;
  readonly isDateSerial: boolean;
  readonly dateIso?: string;
}

export interface ParsedWorksheetRow {
  /** 1-based Excel row number. */
  readonly rowNumber: number;
  /** Dense-ish array indexed by 0-based column index. */
  readonly cells: readonly (ParsedCell | undefined)[];
}

export interface DecodedWorkbook {
  readonly sheets: readonly ExcelSheetSummary[];
  readonly sheetName: string;
  readonly rows: readonly ParsedWorksheetRow[];
}

export class XlsxReadError extends Error {
  public readonly code: ExcelReasonCode;
  public readonly sheets: readonly ExcelSheetSummary[];

  public constructor(
    code: ExcelReasonCode,
    message: string,
    sheets: readonly ExcelSheetSummary[] = []
  ) {
    super(message);
    this.name = 'XlsxReadError';
    this.code = code;
    this.sheets = sheets;
  }
}

const DEFAULT_MAX_ROWS = 5_000;
const DEFAULT_MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 200;

const BUILTIN_DATE_NUMFMT_IDS = new Set<number>([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47,
]);

function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) {
    return text;
  }
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (full, entity: string) => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x')) {
            const cp = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
              ? String.fromCodePoint(cp)
              : full;
          }
          if (entity.startsWith('#')) {
            const cp = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
              ? String.fromCodePoint(cp)
              : full;
          }
          return full;
        }
      }
    }
  );
}

function getAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = re.exec(tag);
  if (m) {
    return decodeXmlEntities(m[1] ?? '');
  }
  const reSingle = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*'([^']*)'`, 'i');
  const mSingle = reSingle.exec(tag);
  return mSingle ? decodeXmlEntities(mSingle[1] ?? '') : undefined;
}

function colLettersToIndex(ref: string): number {
  let idx = 0;
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    } else {
      break;
    }
  }
  return idx > 0 ? idx - 1 : 0;
}

function isDateFormatCode(formatCode: string): boolean {
  // Remove quoted literals, escaped chars, and bracketed locale/color tags.
  const stripped = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .toLowerCase();
  const hasDateToken = /(?:^|[^a-z])(y+|d+)(?:[^a-z]|$)/.test(stripped);
  const hasMonthAndDay = stripped.includes('m') && stripped.includes('d');
  return hasDateToken || hasMonthAndDay;
}

/**
 * Converts an Excel serial date number (1900 or 1904 epoch) to timezone-free `'YYYY-MM-DD'`.
 * Handles Excel's Lotus 1-2-3 1900 leap-year bug (`serial === 60` is fictitious 1900-02-29).
 */
export function excelSerialToIsoDate(
  serial: number,
  use1904Epoch: boolean
): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 100_000) {
    return null;
  }
  const wholeDays = Math.floor(serial);
  if (!use1904Epoch && wholeDays === 60) {
    return null;
  }
  // Days from Unix epoch 1970-01-01 using Hinnant's civil math (zero TZ drift).
  const epochDays = use1904Epoch
    ? daysFromCivil(1904, 1, 1) + wholeDays
    : daysFromCivil(1899, 12, 31) +
      (wholeDays > 60 ? wholeDays - 1 : wholeDays);

  // Inverse of daysFromCivil (Howard Hinnant's civil_from_days).
  const z = epochDays + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = y + (month <= 2 ? 1 : 0);

  if (!isValidCivilDate(year, month, day)) {
    return null;
  }
  return formatIsoDate(year, month, day);
}

function parseSharedStrings(xml: string): string[] {
  const result: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    // Strip phonetic ruby guides (<rPh>...</rPh>) so JP/VN IME metadata isn't concatenated.
    const body = (siMatch[1] ?? '').replace(
      /<rPh\b[^>]*>[\s\S]*?<\/rPh>/gi,
      ''
    );
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
    let combined = '';
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(body)) !== null) {
      combined += decodeXmlEntities(tMatch[1] ?? '');
    }
    result.push(combined);
  }
  return result;
}

function parseDateStyleIndices(xml: string): Set<number> {
  const customDateFmtIds = new Set<number>(BUILTIN_DATE_NUMFMT_IDS);
  const nfRe = /<numFmt\b([^>]*?)\/>/gi;
  let nfMatch: RegExpExecArray | null;
  while ((nfMatch = nfRe.exec(xml)) !== null) {
    const tag = nfMatch[1] ?? '';
    const idRaw = getAttr(tag, 'numFmtId');
    const codeRaw = getAttr(tag, 'formatCode');
    if (idRaw && codeRaw && isDateFormatCode(codeRaw)) {
      const id = Number.parseInt(idRaw, 10);
      if (Number.isFinite(id)) {
        customDateFmtIds.add(id);
      }
    }
  }

  const dateStyleIndices = new Set<number>();
  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i.exec(xml);
  if (!cellXfsMatch) {
    return dateStyleIndices;
  }
  const xfRe = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/gi;
  let xfIdx = 0;
  let xfMatch: RegExpExecArray | null;
  while ((xfMatch = xfRe.exec(cellXfsMatch[1] ?? '')) !== null) {
    const numFmtIdRaw = getAttr(xfMatch[1] ?? '', 'numFmtId');
    if (numFmtIdRaw) {
      const numFmtId = Number.parseInt(numFmtIdRaw, 10);
      if (customDateFmtIds.has(numFmtId)) {
        dateStyleIndices.add(xfIdx);
      }
    }
    xfIdx += 1;
  }
  return dateStyleIndices;
}

function parseWorkbookRels(xml: string): Map<string, string> {
  const rels = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/>/gi;
  let m: RegExpExecArray | null;
  while ((m = relRe.exec(xml)) !== null) {
    const tag = m[1] ?? '';
    const id = getAttr(tag, 'Id');
    const target = getAttr(tag, 'Target');
    if (!id || !target) {
      continue;
    }
    const normalized = target.startsWith('/')
      ? target.slice(1)
      : target.startsWith('xl/')
        ? target
        : `xl/${target}`;
    rels.set(id, normalized);
  }
  return rels;
}

interface SheetMeta extends ExcelSheetSummary {
  readonly rId: string;
}

function parseWorkbook(xml: string): {
  sheets: SheetMeta[];
  use1904Epoch: boolean;
} {
  const wbPr = /<workbookPr\b([^>]*?)\/>/i.exec(xml);
  const date1904Attr = wbPr ? getAttr(wbPr[1] ?? '', 'date1904') : undefined;
  const use1904Epoch = date1904Attr === '1' || date1904Attr === 'true';

  const sheets: SheetMeta[] = [];
  const sheetRe = /<sheet\b([^>]*?)\/>/gi;
  let m: RegExpExecArray | null;
  let index = 0;
  while ((m = sheetRe.exec(xml)) !== null) {
    const tag = m[1] ?? '';
    const name = getAttr(tag, 'name') ?? `Sheet${index + 1}`;
    const rId = getAttr(tag, 'r:id') ?? getAttr(tag, 'id') ?? `rId${index + 1}`;
    const state = getAttr(tag, 'state');
    const hidden = state === 'hidden' || state === 'veryHidden';
    sheets.push({ name, index, hidden, rId });
    index += 1;
  }

  return { sheets, use1904Epoch };
}

function parseWorksheetXml(
  xml: string,
  sharedStrings: readonly string[],
  dateStyles: ReadonlySet<number>,
  use1904Epoch: boolean,
  maxRows: number
): ParsedWorksheetRow[] {
  const rows: ParsedWorksheetRow[] = [];
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gi;
  let rowMatch: RegExpExecArray | null;
  let fallbackRowNum = 1;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    if (rows.length >= maxRows) {
      break;
    }
    const rowAttrs = rowMatch[1] ?? '';
    const rowBody = rowMatch[2] ?? '';
    const rAttr = getAttr(rowAttrs, 'r');
    const rowNumber = rAttr ? Number.parseInt(rAttr, 10) : fallbackRowNum;
    fallbackRowNum = rowNumber + 1;
    if (!rowBody) {
      continue;
    }

    const cells: (ParsedCell | undefined)[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cellMatch: RegExpExecArray | null;
    let nextCol = 0;

    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const cAttrs = cellMatch[1] ?? '';
      const cBody = cellMatch[2] ?? '';
      const ref = getAttr(cAttrs, 'r');
      const colIdx = ref ? colLettersToIndex(ref) : nextCol;
      nextCol = colIdx + 1;

      if (!cBody) {
        continue;
      }

      const cellType = getAttr(cAttrs, 't') ?? 'n';
      const styleRaw = getAttr(cAttrs, 's');
      const styleIdx = styleRaw ? Number.parseInt(styleRaw, 10) : -1;

      if (cellType === 'inlineStr') {
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
        let text = '';
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(cBody)) !== null) {
          text += decodeXmlEntities(tMatch[1] ?? '');
        }
        cells[colIdx] = { raw: text, isDateSerial: false };
        continue;
      }

      const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i.exec(cBody);
      if (!vMatch) {
        continue;
      }
      const vText = decodeXmlEntities(vMatch[1] ?? '');

      if (cellType === 's') {
        const sIdx = Number.parseInt(vText, 10);
        const value = Number.isFinite(sIdx) ? (sharedStrings[sIdx] ?? '') : '';
        cells[colIdx] = { raw: value, isDateSerial: false };
      } else if (cellType === 'str' || cellType === 'e') {
        cells[colIdx] = { raw: vText, isDateSerial: false };
      } else if (cellType === 'b') {
        cells[colIdx] = {
          raw: vText === '1' ? 'TRUE' : 'FALSE',
          isDateSerial: false,
        };
      } else {
        const num = Number(vText);
        const isDate = Number.isFinite(num) && dateStyles.has(styleIdx);
        if (isDate) {
          const iso = excelSerialToIsoDate(num, use1904Epoch);
          cells[colIdx] = {
            raw: iso ?? vText,
            isDateSerial: true,
            ...(iso ? { dateIso: iso } : {}),
          };
        } else {
          // Format plain integer IDs cleanly without scientific notation if possible.
          const raw =
            Number.isFinite(num) &&
            Number.isInteger(num) &&
            Math.abs(num) < 1e15 &&
            /[eE]/.test(vText)
              ? String(num)
              : vText;
          cells[colIdx] = { raw, isDateSerial: false };
        }
      }
    }

    if (cells.some((c) => c !== undefined && c.raw.trim().length > 0)) {
      rows.push({ rowNumber, cells });
    }
  }

  return rows;
}

function isTargetEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === 'xl/workbook.xml' ||
    lower === 'xl/_rels/workbook.xml.rels' ||
    lower === 'xl/sharedstrings.xml' ||
    lower === 'xl/styles.xml' ||
    (lower.startsWith('xl/worksheets/') && lower.endsWith('.xml'))
  );
}

/**
 * Decodes a `.xlsx` ZIP buffer into worksheet rows using `fflate`.
 * Strictly rejects legacy `.xls` (OLE2 CDF magic), password-protected files,
 * and oversized archives (zip-bomb protection).
 */
export function decodeXlsxWorkbook(
  bytes: Uint8Array,
  opts?: {
    sheet?: string | number;
    maxRows?: number;
    maxUncompressedBytes?: number;
    maxEntries?: number;
    includeHiddenSheets?: boolean;
  }
): DecodedWorkbook {
  if (bytes.byteLength < 4) {
    throw new XlsxReadError('INVALID_XLSX', 'Input buffer is too small.');
  }

  // Legacy binary Excel (.xls) / encrypted OLE2 CDF header: D0 CF 11 E0.
  if (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    throw new XlsxReadError(
      'UNSUPPORTED_LEGACY_XLS',
      'Legacy binary .xls or encrypted OOXML files are not supported. Save as .xlsx.'
    );
  }

  // Standard ZIP local file header: PK\x03\x04
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new XlsxReadError('INVALID_XLSX', 'Not a valid .xlsx ZIP archive.');
  }

  const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
  const maxBytes = opts?.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxEntries = opts?.maxEntries ?? DEFAULT_MAX_ENTRIES;

  let entryCount = 0;
  let declaredBytes = 0;
  let guardTripped = false;

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(file) {
        entryCount += 1;
        if (entryCount > maxEntries) {
          guardTripped = true;
          return false;
        }
        if (!isTargetEntry(file.name)) {
          return false;
        }
        const origSize = file.originalSize ?? 0;
        if (origSize > maxBytes || declaredBytes + origSize > maxBytes) {
          guardTripped = true;
          return false;
        }
        declaredBytes += origSize;
        return true;
      },
    });
  } catch (err) {
    throw new XlsxReadError(
      'INVALID_XLSX',
      err instanceof Error ? err.message : 'Failed to unzip .xlsx archive.'
    );
  }

  if (guardTripped) {
    throw new XlsxReadError(
      'ZIP_BOMB_GUARD_TRIGGERED',
      'Archive exceeded safety limits (entries or uncompressed size).'
    );
  }

  let actualBytes = 0;
  const byLowerName = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(files)) {
    actualBytes += v.byteLength;
    if (actualBytes > maxBytes) {
      throw new XlsxReadError(
        'ZIP_BOMB_GUARD_TRIGGERED',
        'Decompressed XML payload exceeded safety size limit.'
      );
    }
    byLowerName.set(k.toLowerCase(), v);
  }

  const wbBuf = byLowerName.get('xl/workbook.xml');
  const relsBuf = byLowerName.get('xl/_rels/workbook.xml.rels');
  if (!wbBuf) {
    throw new XlsxReadError(
      'INVALID_XLSX',
      'Missing xl/workbook.xml in .xlsx archive.'
    );
  }

  const { sheets, use1904Epoch } = parseWorkbook(strFromU8(wbBuf));
  const summaries: ExcelSheetSummary[] = sheets.map(
    ({ name, index, hidden }) => ({
      name,
      index,
      hidden,
    })
  );

  if (sheets.length === 0) {
    throw new XlsxReadError('SHEET_NOT_FOUND', 'Workbook contains no sheets.');
  }

  let selected: SheetMeta | undefined;
  if (typeof opts?.sheet === 'number') {
    selected = sheets[opts.sheet];
  } else if (typeof opts?.sheet === 'string') {
    selected = sheets.find((s) => s.name === opts.sheet);
  } else if (opts?.includeHiddenSheets) {
    selected = sheets[0];
  } else {
    selected = sheets.find((s) => !s.hidden) ?? sheets[0];
  }

  if (!selected) {
    throw new XlsxReadError(
      'SHEET_NOT_FOUND',
      `Worksheet "${String(opts?.sheet)}" was not found.`,
      summaries
    );
  }

  const rels = relsBuf
    ? parseWorkbookRels(strFromU8(relsBuf))
    : new Map<string, string>();
  const targetPath = (
    rels.get(selected.rId) ?? `xl/worksheets/sheet${selected.index + 1}.xml`
  ).toLowerCase();
  const sheetBuf = byLowerName.get(targetPath);
  if (!sheetBuf) {
    throw new XlsxReadError(
      'SHEET_NOT_FOUND',
      `Worksheet XML "${targetPath}" missing from archive.`,
      summaries
    );
  }

  const ssBuf = byLowerName.get('xl/sharedstrings.xml');
  const sharedStrings = ssBuf ? parseSharedStrings(strFromU8(ssBuf)) : [];

  const stylesBuf = byLowerName.get('xl/styles.xml');
  const dateStyles = stylesBuf
    ? parseDateStyleIndices(strFromU8(stylesBuf))
    : new Set<number>();

  const rows = parseWorksheetXml(
    strFromU8(sheetBuf),
    sharedStrings,
    dateStyles,
    use1904Epoch,
    maxRows
  );

  return {
    sheets: summaries,
    sheetName: selected.name,
    rows,
  };
}
