import { foldAsciiUpper } from '../id-doc/normalize';
import type { ParsedWorksheetRow } from './xlsx';
import type {
  ExcelColumnCandidate,
  ExcelColumnMapping,
  ExcelColumnRole,
  ExcelReasonCode,
} from './types';

const CONTACT_OR_NON_PAX_KEYWORDS = [
  'LIEN HE',
  'NGUOI DAT',
  'NGUOI GUI',
  'NGUOI MUA',
  'PHU TRACH',
  'NHAN VIEN',
  'CONTACT',
  'BOOKER',
  'AGENT',
  'DAI LY',
  'SALE',
  'SALES',
  'EMAIL',
  'MAIL',
  'DIEN THOAI',
  'SO DIEN THOAI',
  'SDT',
  'PHONE',
  'TEL',
  'MOBILE',
  'GHI CHU',
  'NOTE',
  'REMARK',
  'DIA CHI',
  'ADDRESS',
  'CONG TY',
  'COMPANY',
  'MST',
  'MA SO THUE',
  'NOI SINH',
  'QUE QUAN',
  'NGAY CAP',
  'CAP NGAY',
  'NOI CAP',
  'NGAY HET HAN',
  'HET HAN',
  'EXPIRY',
  'ISSUE DATE',
  'STT',
  'NO',
  'HANH TRINH',
  'ROUTE',
  'CHUYEN BAY',
  'FLIGHT',
  'PNR',
  'GIA',
  'PRICE',
];

const HEADER_MATCHERS: ReadonlyArray<{
  role: ExcelColumnRole;
  exact: readonly string[];
  contains: readonly string[];
}> = [
  {
    role: 'fullName',
    exact: [
      'HO TEN',
      'HO VA TEN',
      'TEN HANH KHACH',
      'HANH KHACH',
      'TEN KHACH',
      'KHACH HANG',
      'FULL NAME',
      'FULLNAME',
      'PASSENGER NAME',
      'PASSENGER',
      'PAX NAME',
      'NAME',
    ],
    contains: [
      'HO VA TEN',
      'HO TEN',
      'FULL NAME',
      'PASSENGER NAME',
      'PAX NAME',
    ],
  },
  {
    role: 'surname',
    exact: ['HO', 'SURNAME', 'LAST NAME', 'LASTNAME', 'FAMILY NAME'],
    contains: ['SURNAME', 'LAST NAME', 'FAMILY NAME'],
  },
  {
    role: 'middleName',
    exact: ['DEM', 'TEN DEM', 'MIDDLE NAME', 'MIDDLENAME', 'LOT'],
    contains: ['TEN DEM', 'MIDDLE NAME'],
  },
  {
    role: 'givenName',
    exact: ['TEN', 'GIVEN NAME', 'FIRST NAME', 'FIRSTNAME', 'TEN GOI'],
    contains: ['GIVEN NAME', 'FIRST NAME'],
  },
  {
    role: 'birthday',
    exact: [
      'NGAY SINH',
      'NAM SINH',
      'SINH NGAY',
      'DOB',
      'DATE OF BIRTH',
      'BIRTHDAY',
      'BIRTH DATE',
      'BIRTHDATE',
    ],
    contains: ['NGAY SINH', 'DATE OF BIRTH', 'BIRTHDAY', 'BIRTHDATE'],
  },
  {
    role: 'documentCode',
    exact: [
      'CCCD',
      'CMND',
      'SO CCCD',
      'SO CMND',
      'CCCD CMND',
      'HO CHIEU',
      'SO HO CHIEU',
      'PASSPORT',
      'PASSPORT NO',
      'PASSPORT NUMBER',
      'SO GIAY TO',
      'GIAY TO',
      'ID NUMBER',
      'ID NO',
      'DOC NO',
      'DOCUMENT',
      'DOCUMENT CODE',
      'DOCUMENT NUMBER',
      'SO DINH DANH',
      'CAN CUOC',
    ],
    contains: [
      'CCCD',
      'CMND',
      'PASSPORT',
      'HO CHIEU',
      'GIAY TO',
      'SO DINH DANH',
      'CAN CUOC',
      'ID NUMBER',
      'DOCUMENT',
    ],
  },
  {
    role: 'gender',
    exact: [
      'GIOI TINH',
      'GIOI',
      'GENDER',
      'SEX',
      'TITLE',
      'DANH XUNG',
      'XUNG HO',
    ],
    contains: ['GIOI TINH', 'GENDER', 'DANH XUNG', 'XUNG HO'],
  },
  {
    role: 'passengerType',
    exact: [
      'LOAI KHACH',
      'LOAI HK',
      'DOI TUONG',
      'PTC',
      'PAX TYPE',
      'PASSENGER TYPE',
      'TYPE',
    ],
    contains: ['LOAI KHACH', 'PASSENGER TYPE', 'PAX TYPE'],
  },
];

function isContactOrExcludedHeader(normHeader: string): boolean {
  if (!normHeader) {
    return false;
  }
  for (const kw of CONTACT_OR_NON_PAX_KEYWORDS) {
    if (normHeader === kw) {
      return true;
    }
    if (kw.length >= 4 && normHeader.includes(kw)) {
      return true;
    }
  }
  return false;
}

function matchHeaderRoles(rawHeader: string): ExcelColumnRole[] {
  const norm = foldAsciiUpper(rawHeader);
  if (!norm || isContactOrExcludedHeader(norm)) {
    return [];
  }
  const roles: ExcelColumnRole[] = [];
  for (const m of HEADER_MATCHERS) {
    if (m.exact.includes(norm) || m.contains.some((kw) => norm.includes(kw))) {
      roles.push(m.role);
    }
  }
  return roles;
}

function looksLikeDateValue(raw: string, isDateSerial: boolean): boolean {
  if (isDateSerial) {
    return true;
  }
  const t = raw.trim();
  return (
    /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(t) ||
    /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(t)
  );
}

function looksLikeDocValue(raw: string): boolean {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d{9,12}$/.test(cleaned)) {
    return true;
  }
  if (/^[A-Z]{1,2}\d{6,9}$/.test(cleaned)) {
    return true;
  }
  return false;
}

function looksLikeGenderValue(raw: string): boolean {
  const norm = foldAsciiUpper(raw);
  return (
    norm === 'NAM' ||
    norm === 'NU' ||
    norm === 'M' ||
    norm === 'F' ||
    norm === 'MR' ||
    norm === 'MS' ||
    norm === 'MRS' ||
    norm === 'MALE' ||
    norm === 'FEMALE' ||
    norm === 'ANH' ||
    norm === 'CHI' ||
    norm === 'ONG' ||
    norm === 'BA'
  );
}

function looksLikePaxTypeValue(raw: string): boolean {
  const norm = foldAsciiUpper(raw);
  return (
    norm === 'ADT' ||
    norm === 'CHD' ||
    norm === 'INF' ||
    norm === 'ADULT' ||
    norm === 'CHILD' ||
    norm === 'INFANT' ||
    norm === 'NGUOI LON' ||
    norm === 'TRE EM' ||
    norm === 'EM BE'
  );
}

function looksLikeNameValue(raw: string): boolean {
  const t = raw.trim();
  if (t.length < 3 || t.length > 60 || /\d/.test(t) || t.includes('@')) {
    return false;
  }
  const words = foldAsciiUpper(t).split(' ').filter(Boolean);
  return words.length >= 2 && words.length <= 6;
}

function detectHeaderRowIndex(rows: readonly ParsedWorksheetRow[]): number {
  const scanLimit = Math.min(rows.length, 10);
  let bestIdx = -1;
  let bestScore = 0;

  for (let i = 0; i < scanLimit; i += 1) {
    const row = rows[i]!;
    let score = 0;
    for (const cell of row.cells) {
      if (!cell || !cell.raw.trim()) {
        continue;
      }
      if (matchHeaderRoles(cell.raw).length > 0) {
        score += 2;
      } else if (isContactOrExcludedHeader(foldAsciiUpper(cell.raw))) {
        score += 1;
      }
    }
    if (score > bestScore && score >= 2) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export interface InferredColumns {
  readonly headerRowIdx: number;
  readonly mapping: ExcelColumnMapping;
  readonly candidates: readonly ExcelColumnCandidate[];
  readonly reasons: readonly ExcelReasonCode[];
  readonly needsMapping: boolean;
}

/**
 * Pure-TS column inference using header dictionary + contact denylist +
 * adjacent split-name detection (`Họ | Đệm | Tên` / `First | Last`) +
 * value-validity ratio fallback. Zero model calls.
 */
export function inferExcelColumns(
  rows: readonly ParsedWorksheetRow[]
): InferredColumns {
  const headerRowIdx = detectHeaderRowIndex(rows);
  const headerRow = headerRowIdx >= 0 ? rows[headerRowIdx] : undefined;
  const dataStart = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  const sampleRows = rows.slice(dataStart, dataStart + 24);

  let maxCols = 0;
  for (const r of rows.slice(0, dataStart + 24)) {
    if (r.cells.length > maxCols) {
      maxCols = r.cells.length;
    }
  }

  const candidates: ExcelColumnCandidate[] = [];
  const fullNameCols: number[] = [];
  const surnameCols: number[] = [];
  const middleNameCols: number[] = [];
  const givenNameCols: number[] = [];
  const dobCols: number[] = [];
  const docCols: number[] = [];
  const genderCols: number[] = [];
  const typeCols: number[] = [];

  for (let col = 0; col < maxCols; col += 1) {
    const rawHeader = headerRow?.cells[col]?.raw.trim() ?? '';
    const normHeader = foldAsciiUpper(rawHeader);
    const excluded = isContactOrExcludedHeader(normHeader);
    let roles = matchHeaderRoles(rawHeader);

    if (!excluded && roles.length === 0 && sampleRows.length > 0) {
      let nonEmpty = 0;
      let nDate = 0;
      let nDoc = 0;
      let nGender = 0;
      let nType = 0;
      let nName = 0;

      for (const r of sampleRows) {
        const c = r.cells[col];
        if (!c || !c.raw.trim()) {
          continue;
        }
        nonEmpty += 1;
        if (looksLikeDateValue(c.raw, c.isDateSerial)) nDate += 1;
        if (looksLikeDocValue(c.raw)) nDoc += 1;
        if (looksLikeGenderValue(c.raw)) nGender += 1;
        if (looksLikePaxTypeValue(c.raw)) nType += 1;
        if (looksLikeNameValue(c.raw)) nName += 1;
      }

      if (nonEmpty > 0) {
        const inferred: ExcelColumnRole[] = [];
        if (nDate / nonEmpty >= 0.6) inferred.push('birthday');
        else if (nDoc / nonEmpty >= 0.6) inferred.push('documentCode');
        else if (nGender / nonEmpty >= 0.7) inferred.push('gender');
        else if (nType / nonEmpty >= 0.7) inferred.push('passengerType');
        else if (nName / nonEmpty >= 0.6) inferred.push('fullName');
        roles = inferred;
      }
    }

    if (roles.length > 0) {
      candidates.push({ column: col, header: rawHeader, roles });
    }
    if (roles.includes('fullName')) fullNameCols.push(col);
    if (roles.includes('surname')) surnameCols.push(col);
    if (roles.includes('middleName')) middleNameCols.push(col);
    if (roles.includes('givenName')) givenNameCols.push(col);
    if (roles.includes('birthday')) dobCols.push(col);
    if (roles.includes('documentCode')) docCols.push(col);
    if (roles.includes('gender')) genderCols.push(col);
    if (roles.includes('passengerType')) typeCols.push(col);
  }

  const reasons: ExcelReasonCode[] = [];
  const birthday = dobCols[0];
  const documentCode = docCols[0];
  const gender = genderCols[0];
  const passengerType = typeCols[0];

  // Helper to measure column proximity to DOB/DOC columns for tie-breaking.
  const avgAnchorDist = (col: number): number => {
    const anchors = [birthday, documentCode].filter(
      (v): v is number => v !== undefined
    );
    if (anchors.length === 0) {
      return col;
    }
    let sum = 0;
    for (const a of anchors) {
      sum += Math.abs(col - a);
    }
    return sum / anchors.length;
  };

  let fullName: number | undefined;
  let nameParts: readonly number[] | undefined;
  let nameOrder: 'surname-first' | 'given-first' | undefined;
  let needsMapping = false;

  // Prefer explicit split name columns when `surname` + `givenName` are adjacent.
  if (surnameCols.length > 0 && givenNameCols.length > 0) {
    const sCol = surnameCols[0]!;
    const gCol = givenNameCols[0]!;
    const mCol = middleNameCols.find(
      (c) => (c > sCol && c < gCol) || (c > gCol && c < sCol)
    );
    if (Math.abs(sCol - gCol) <= 2) {
      if (sCol < gCol) {
        nameParts = mCol !== undefined ? [sCol, mCol, gCol] : [sCol, gCol];
        nameOrder = 'surname-first';
      } else {
        nameParts = mCol !== undefined ? [gCol, mCol, sCol] : [gCol, sCol];
        nameOrder = 'given-first';
      }
    }
  }

  if (!nameParts) {
    if (fullNameCols.length === 1) {
      fullName = fullNameCols[0];
    } else if (fullNameCols.length > 1) {
      // Pick closest to DOB/DOC as suggestion, but flag ambiguous for UI mapping.
      const sorted = [...fullNameCols].sort(
        (a, b) => avgAnchorDist(a) - avgAnchorDist(b)
      );
      fullName = sorted[0];
      reasons.push('AMBIGUOUS_NAME_COLUMN');
      needsMapping = true;
    } else {
      reasons.push('NEEDS_COLUMN_MAPPING');
      needsMapping = true;
    }
  }

  const mapping: ExcelColumnMapping = {
    ...(fullName !== undefined ? { fullName } : {}),
    ...(nameParts !== undefined ? { nameParts, nameOrder } : {}),
    ...(birthday !== undefined ? { birthday } : {}),
    ...(documentCode !== undefined ? { documentCode } : {}),
    ...(gender !== undefined ? { gender } : {}),
    ...(passengerType !== undefined ? { passengerType } : {}),
  };

  return {
    headerRowIdx,
    mapping,
    candidates,
    reasons,
    needsMapping,
  };
}
