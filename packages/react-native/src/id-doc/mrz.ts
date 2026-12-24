import {
  foldAsciiLettersUpper,
  foldAsciiUpper,
  formatIsoDate,
  inspectCccdNumber,
  isValidCivilDate,
} from './normalize';
import type { IdDocGender, IdDocReasonCode, IdDocSource } from './types';

export interface ParsedMrz {
  readonly source: Extract<IdDocSource, 'mrz-td1' | 'mrz-td3'>;
  readonly documentType: 'CCCD' | 'PASSPORT';
  readonly documentCode: string;
  readonly issuingCountry: string;
  readonly nationality?: string;
  readonly fullName: string;
  readonly surname?: string;
  readonly givenName?: string;
  readonly birthday?: string;
  readonly gender?: IdDocGender;
  readonly expiryDate?: string;
  readonly indefiniteExpiry: boolean;
  readonly nameTruncated: boolean;
  readonly nameMalformed: boolean;
  readonly repaired: boolean;
  readonly checkDigitFailed: boolean;
  readonly reasons: readonly IdDocReasonCode[];
}

const CHECK_WEIGHTS = [7, 3, 1];

// Strict 1-character OCR repair maps (Round 2 consensus).
// NOTE: `G` <-> `6` and `1` <-> `L` are intentionally omitted because their
// mod-10 delta is a multiple of 10 (mathematically invisible to ICAO 9303 check digits).
const DIGIT_REPAIRS: Readonly<Record<string, string>> = {
  O: '0',
  I: '1',
  B: '8',
  S: '5',
  Z: '2',
};

const ALPHA_REPAIRS: Readonly<Record<string, string>> = {
  '0': 'O',
  '1': 'I',
  '8': 'B',
  '5': 'S',
  '2': 'Z',
};

const PRINTED_NAME_LABELS = [
  'HO CHU DEM VA TEN',
  'HO VA TEN',
  'HO TEN',
  'FULL NAME',
  'SURNAME',
  'GIVEN NAMES',
  'GIVEN NAME',
  'FAMILY NAME',
  'FIRST NAME',
  'LAST NAME',
  'NAME',
  'NOM',
  'PRENOMS',
];

function mrzCharValue(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) {
    return code - 48; // 0-9
  }
  if (code >= 65 && code <= 90) {
    return code - 55; // A-Z -> 10-35
  }
  if (ch === '<') {
    return 0;
  }
  return -1;
}

export function computeMrzCheckDigit(field: string): number {
  let sum = 0;
  for (let i = 0; i < field.length; i += 1) {
    const val = mrzCharValue(field[i] ?? '');
    if (val < 0) {
      return -1;
    }
    const weight = CHECK_WEIGHTS[i % 3] ?? 1;
    sum += val * weight;
  }
  return sum % 10;
}

function checkDigitMatches(field: string, checkChar: string): boolean {
  if (!/^[0-9]$/.test(checkChar)) {
    return false;
  }
  const computed = computeMrzCheckDigit(field);
  return computed >= 0 && computed === Number(checkChar);
}

interface RepairResult {
  readonly value: string;
  readonly check: string;
  readonly ok: boolean;
  readonly repaired: boolean;
}

/**
 * Verifies an ICAO 9303 field + check digit. If invalid, attempts AT MOST ONE
 * single-character OCR substitution and accepts it ONLY if there is a UNIQUE
 * valid solution. Callers MUST mark repaired results as `review`.
 */
function verifyOrRepairField(
  field: string,
  checkChar: string,
  mode: 'alnum' | 'digits'
): RepairResult {
  const allExpectedDigits = mode === 'digits';
  const formatOk = !allExpectedDigits || /^[0-9]+$/.test(field);
  if (formatOk && checkDigitMatches(field, checkChar)) {
    return { value: field, check: checkChar, ok: true, repaired: false };
  }

  const solutions: Array<{ value: string; check: string }> = [];

  for (let i = 0; i < field.length; i += 1) {
    const ch = field[i] ?? '';
    const candidate = DIGIT_REPAIRS[ch] ?? ALPHA_REPAIRS[ch];
    if (!candidate) {
      continue;
    }
    if (allExpectedDigits && !/^[0-9]$/.test(candidate)) {
      continue;
    }
    const patched = field.slice(0, i) + candidate + field.slice(i + 1);
    if (allExpectedDigits && !/^[0-9]+$/.test(patched)) {
      continue;
    }
    if (checkDigitMatches(patched, checkChar)) {
      solutions.push({ value: patched, check: checkChar });
    }
  }

  const patchedCheck = DIGIT_REPAIRS[checkChar];
  if (patchedCheck && formatOk && checkDigitMatches(field, patchedCheck)) {
    solutions.push({ value: field, check: patchedCheck });
  }

  if (solutions.length === 1) {
    const only = solutions[0]!;
    return { value: only.value, check: only.check, ok: true, repaired: true };
  }

  return { value: field, check: checkChar, ok: false, repaired: false };
}

function normalizeMrzLine(rawLine: string): string {
  return rawLine
    .toUpperCase()
    .replace(/[«‹]/g, '<')
    .replace(/[\s\u00A0]+/g, '')
    .replace(/^[^A-Z0-9<]+|[^A-Z0-9<]+$/g, '');
}

/**
 * Tolerates minor Vision/ML Kit trailing `<` filler drift (e.g., 42–46 chars
 * on TD3 name line 1 or 28–32 chars on TD1 name line 3) by trimming/padding
 * ONLY trailing `<` characters.
 */
function normalizeMrzNameLineLength(
  line: string,
  targetLen: number
): string | null {
  if (line.length === targetLen) {
    return line;
  }
  if (Math.abs(line.length - targetLen) > 4) {
    return null;
  }
  if (line.length < targetLen && line.endsWith('<')) {
    return line.padEnd(targetLen, '<');
  }
  if (line.length > targetLen) {
    const trimmed = line.slice(0, targetLen);
    const excess = line.slice(targetLen);
    if (/^<+$/.test(excess)) {
      return trimmed;
    }
  }
  return null;
}

function parseMrzNameField(field: string): {
  fullName: string;
  surname?: string;
  givenName?: string;
  truncated: boolean;
  malformed: boolean;
} {
  const truncated =
    field.length > 0 &&
    field[field.length - 1] !== '<' &&
    /[A-Z]/.test(field[field.length - 1] ?? '');

  // Strip trailing filler `<` first so a dropped internal `<<` (`NGUYEN<VAN<AN<<<<`)
  // cannot falsely split on the trailing filler and leave `givenName` empty.
  const withoutTrailingFiller = field.replace(/<+$/, '');
  const sepIdx = withoutTrailingFiller.indexOf('<<');
  const malformed =
    !truncated && sepIdx === -1 && withoutTrailingFiller.includes('<');

  const rawSurname =
    sepIdx >= 0
      ? withoutTrailingFiller.slice(0, sepIdx)
      : withoutTrailingFiller;
  const rawGiven = sepIdx >= 0 ? withoutTrailingFiller.slice(sepIdx + 2) : '';

  const surname = rawSurname.replace(/<+/g, ' ').replace(/\s+/g, ' ').trim();
  const givenName = rawGiven.replace(/<+/g, ' ').replace(/\s+/g, ' ').trim();

  const fullName = [surname, givenName].filter(Boolean).join(' ').trim();
  return {
    fullName,
    ...(surname ? { surname } : {}),
    ...(givenName ? { givenName } : {}),
    truncated,
    malformed,
  };
}

function parseMrzDob(raw6: string, todayIso: string): string | undefined {
  if (!/^\d{6}$/.test(raw6)) {
    return undefined;
  }
  const todayYear = Number(todayIso.slice(0, 4));
  const yy = Number(raw6.slice(0, 2));
  const mm = Number(raw6.slice(2, 4));
  const dd = Number(raw6.slice(4, 6));
  const century = Math.floor(todayYear / 100) * 100;
  let year = century + yy;
  if (!isValidCivilDate(year, mm, dd)) {
    // Handle Feb 29 century check cleanly.
    const prev = year - 100;
    return isValidCivilDate(prev, mm, dd)
      ? formatIsoDate(prev, mm, dd)
      : undefined;
  }
  let iso = formatIsoDate(year, mm, dd);
  if (iso > todayIso) {
    year -= 100;
    if (!isValidCivilDate(year, mm, dd)) {
      return undefined;
    }
    iso = formatIsoDate(year, mm, dd);
  }
  return iso;
}

function parseMrzExpiry(
  raw6: string,
  todayYear: number
): { date?: string; indefinite: boolean; invalid: boolean } {
  if (raw6 === '<<<<<<' || raw6 === '999999') {
    return { indefinite: true, invalid: false };
  }
  if (!/^\d{6}$/.test(raw6)) {
    return { indefinite: false, invalid: true };
  }
  const yy = Number(raw6.slice(0, 2));
  const mm = Number(raw6.slice(2, 4));
  const dd = Number(raw6.slice(4, 6));
  const century = Math.floor(todayYear / 100) * 100;
  let year = century + yy;
  if (year < todayYear - 40) {
    year += 100;
  } else if (year > todayYear + 60) {
    year -= 100;
  }
  if (!isValidCivilDate(year, mm, dd)) {
    return { indefinite: false, invalid: true };
  }
  return {
    date: formatIsoDate(year, mm, dd),
    indefinite: false,
    invalid: false,
  };
}

function parseMrzSex(ch: string): IdDocGender | undefined {
  if (ch === 'M') {
    return 'M';
  }
  if (ch === 'F') {
    return 'F';
  }
  return undefined;
}

function cleanCountry(raw: string): string {
  return raw.replace(/<+/g, '').trim();
}

function addReason(list: IdDocReasonCode[], code: IdDocReasonCode): void {
  if (!list.includes(code)) {
    list.push(code);
  }
}

function stripPrintedLabel(line: string): string {
  let out = line.trim();
  for (const label of PRINTED_NAME_LABELS) {
    if (out === label) {
      return '';
    }
    if (out.startsWith(`${label} `)) {
      out = out.slice(label.length + 1).trim();
    }
  }
  return out;
}

function parseTd3Pair(
  line1: string,
  line2: string,
  todayIso: string,
  referenceDate: string
): ParsedMrz | null {
  if (line1.length !== 44 || line2.length !== 44) {
    return null;
  }
  if (line1[0] !== 'P') {
    return null;
  }

  const todayYear = Number(todayIso.slice(0, 4));
  const issuingCountry = cleanCountry(line1.slice(2, 5));
  const nameInfo = parseMrzNameField(line1.slice(5, 44));
  if (!nameInfo.fullName) {
    return null;
  }

  const docCheck = verifyOrRepairField(
    line2.slice(0, 9),
    line2[9] ?? '',
    'alnum'
  );
  const nationality = cleanCountry(line2.slice(10, 13));
  const dobCheck = verifyOrRepairField(
    line2.slice(13, 19),
    line2[19] ?? '',
    'digits'
  );
  const gender = parseMrzSex(line2[20] ?? '');

  const rawExpiry = line2.slice(21, 27);
  const expCheckChar = line2[27] ?? '';
  const isIndefinite = rawExpiry === '<<<<<<' || rawExpiry === '999999';
  const expCheck = isIndefinite
    ? { value: rawExpiry, check: expCheckChar, ok: true, repaired: false }
    : verifyOrRepairField(rawExpiry, expCheckChar, 'digits');

  const personalRaw = line2.slice(28, 42);
  const personalCheckChar = line2[42] ?? '';
  const personalEmpty = /^<+$/.test(personalRaw);
  const personalCheckOk = personalEmpty
    ? personalCheckChar === '<' || personalCheckChar === '0'
    : checkDigitMatches(personalRaw, personalCheckChar);

  const compositeInput =
    docCheck.value +
    docCheck.check +
    dobCheck.value +
    dobCheck.check +
    expCheck.value +
    expCheck.check +
    personalRaw +
    personalCheckChar;
  const compositeOk = checkDigitMatches(compositeInput, line2[43] ?? '');

  const reasons: IdDocReasonCode[] = [];
  const repaired = docCheck.repaired || dobCheck.repaired || expCheck.repaired;
  const checkDigitFailed =
    !docCheck.ok ||
    !dobCheck.ok ||
    !expCheck.ok ||
    !personalCheckOk ||
    !compositeOk;

  if (repaired) {
    addReason(reasons, 'MRZ_OCR_REPAIRED');
  }
  if (checkDigitFailed) {
    addReason(reasons, 'MRZ_CHECK_DIGIT_FAILED');
  }
  if (nameInfo.truncated) {
    addReason(reasons, 'MRZ_NAME_TRUNCATED');
  }
  if (nameInfo.malformed) {
    addReason(reasons, 'MRZ_NAME_MALFORMED');
  }
  if (!gender) {
    addReason(reasons, 'MRZ_SEX_UNVERIFIED');
  }

  const birthday = parseMrzDob(dobCheck.value, todayIso);
  if (!birthday) {
    addReason(reasons, 'DOB_INVALID');
  }

  const expiry = parseMrzExpiry(expCheck.value, todayYear);
  if (expiry.invalid) {
    addReason(reasons, 'MRZ_EXPIRY_INVALID');
  } else if (expiry.indefinite) {
    addReason(reasons, 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED');
  } else if (expiry.date && expiry.date < referenceDate) {
    addReason(reasons, 'MRZ_EXPIRED');
  }

  const documentCode = docCheck.value.replace(/<+/g, '');
  if (!documentCode) {
    return null;
  }

  return {
    source: 'mrz-td3',
    documentType: 'PASSPORT',
    documentCode,
    issuingCountry,
    ...(nationality ? { nationality } : {}),
    fullName: nameInfo.fullName,
    ...(nameInfo.surname ? { surname: nameInfo.surname } : {}),
    ...(nameInfo.givenName ? { givenName: nameInfo.givenName } : {}),
    ...(birthday ? { birthday } : {}),
    ...(gender ? { gender } : {}),
    ...(expiry.date ? { expiryDate: expiry.date } : {}),
    indefiniteExpiry: expiry.indefinite,
    nameTruncated: nameInfo.truncated,
    nameMalformed: nameInfo.malformed,
    repaired,
    checkDigitFailed,
    reasons,
  };
}

/**
 * Tolerates minor Vision/ML Kit `<` filler drift on TD1 line 1 (`IDVNM...<<8` -> 29–31 chars)
 * and line 2 (`...VNM<<<<<<<<<<<0` -> 27–33 chars) by adjusting ONLY the `<+` filler run
 * right before the final check digit. Also flags leading `1DVNM`/`LDVNM` confusion.
 */
function normalizeTd1Line1(
  line: string
): { value: string; repairedPrefix: boolean } | null {
  let candidate = line;
  let repairedPrefix = false;
  if (/^[1L]DVNM/.test(candidate)) {
    candidate = `I${candidate.slice(1)}`;
    repairedPrefix = true;
  }
  if (candidate.length === 30) {
    return { value: candidate, repairedPrefix };
  }
  if (Math.abs(candidate.length - 30) > 2) {
    return null;
  }
  // Real VN CCCD TD1 line 1 ends with trailing `<` filler (`IDVNM...033098007583<<<`).
  if (candidate.endsWith('<')) {
    if (candidate.length < 30) {
      return { value: candidate.padEnd(30, '<'), repairedPrefix };
    }
    const excess = candidate.slice(30);
    if (/^<+$/.test(excess)) {
      return { value: candidate.slice(0, 30), repairedPrefix };
    }
  }
  // Also tolerate `<+` filler drift right before a trailing check digit (`...<<8`).
  const m = candidate.match(/^([A-Z0-9<]+?)(<+)([A-Z0-9])$/);
  if (!m) {
    return null;
  }
  const head = m[1]!;
  const check = m[3]!;
  const needed = 30 - head.length - check.length;
  if (needed < 0 || needed > 18) {
    return null;
  }
  return { value: `${head}${'<'.repeat(needed)}${check}`, repairedPrefix };
}

function normalizeTd1Line2(line: string): string | null {
  if (line.length === 30) {
    return line;
  }
  if (Math.abs(line.length - 30) > 3) {
    return null;
  }
  // Adjust `<+` filler run between nationality and final composite check digit.
  const m = line.match(/^([0-9A-Z<]{18})(<+)([0-9A-Z])$/);
  if (!m) {
    return null;
  }
  const head = m[1]!;
  const check = m[3]!;
  const needed = 30 - head.length - check.length;
  if (needed < 0 || needed > 15) {
    return null;
  }
  return `${head}${'<'.repeat(needed)}${check}`;
}

/**
 * Reassembles MRZ lines split across two adjacent Vision/ML Kit observations
 * (e.g. `9805092M3805094VNM` followed immediately by `<<<<<<<<<<<0`).
 */
function buildMrzCandidateLines(normalized: readonly string[]): Array<{
  text: string;
  indices: number[];
}> {
  const out: Array<{ text: string; indices: number[] }> = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const cur = normalized[i] ?? '';
    if (!cur) {
      continue;
    }
    out.push({ text: cur, indices: [i] });
    const next = normalized[i + 1] ?? '';
    if (
      next &&
      cur.length >= 6 &&
      cur.length < 30 &&
      next.length >= 2 &&
      next.length < 28 &&
      /^[A-Z0-9<]+$/.test(cur) &&
      /^[A-Z0-9<]+$/.test(next) &&
      (cur.includes('<') || next.includes('<') || /^[I1LAC]DVNM/.test(cur))
    ) {
      const joined = cur + next;
      if (joined.length >= 27 && joined.length <= 46) {
        out.push({ text: joined, indices: [i, i + 1] });
      }
    }
  }
  return out;
}

function parseTd1Triple(
  line1: string,
  line2: string,
  line3: string,
  todayIso: string,
  referenceDate: string,
  repairedPrefix = false
): ParsedMrz | null {
  if (line1.length !== 30 || line2.length !== 30 || line3.length !== 30) {
    return null;
  }
  const firstChar = line1[0] ?? '';
  if (firstChar !== 'I' && firstChar !== 'A' && firstChar !== 'C') {
    return null;
  }

  const todayYear = Number(todayIso.slice(0, 4));
  const issuingCountry = cleanCountry(line1.slice(2, 5));
  const docCheck = verifyOrRepairField(
    line1.slice(5, 14),
    line1[14] ?? '',
    'alnum'
  );
  const optional1 = line1.slice(15, 30);

  const dobCheck = verifyOrRepairField(
    line2.slice(0, 6),
    line2[6] ?? '',
    'digits'
  );
  const gender = parseMrzSex(line2[7] ?? '');
  const rawExpiry = line2.slice(8, 14);
  const expCheckChar = line2[14] ?? '';
  const isIndefinite = rawExpiry === '<<<<<<' || rawExpiry === '999999';
  const expCheck = isIndefinite
    ? { value: rawExpiry, check: expCheckChar, ok: true, repaired: false }
    : verifyOrRepairField(rawExpiry, expCheckChar, 'digits');

  const nationality = cleanCountry(line2.slice(15, 18));
  const optional2 = line2.slice(18, 29);

  const compositeInput =
    docCheck.value +
    docCheck.check +
    optional1 +
    dobCheck.value +
    dobCheck.check +
    expCheck.value +
    expCheck.check +
    optional2;
  const compositeOk = checkDigitMatches(compositeInput, line2[29] ?? '');

  const nameInfo = parseMrzNameField(line3);
  if (!nameInfo.fullName) {
    return null;
  }

  const reasons: IdDocReasonCode[] = [];
  const repaired =
    repairedPrefix ||
    docCheck.repaired ||
    dobCheck.repaired ||
    expCheck.repaired;
  const checkDigitFailed =
    !docCheck.ok || !dobCheck.ok || !expCheck.ok || !compositeOk;

  if (repaired) {
    addReason(reasons, 'MRZ_OCR_REPAIRED');
  }
  if (checkDigitFailed) {
    addReason(reasons, 'MRZ_CHECK_DIGIT_FAILED');
  }
  if (nameInfo.truncated) {
    addReason(reasons, 'MRZ_NAME_TRUNCATED');
  }
  if (nameInfo.malformed) {
    addReason(reasons, 'MRZ_NAME_MALFORMED');
  }
  if (!gender) {
    addReason(reasons, 'MRZ_SEX_UNVERIFIED');
  }

  const birthday = parseMrzDob(dobCheck.value, todayIso);
  if (!birthday) {
    addReason(reasons, 'DOB_INVALID');
  }

  const expiry = parseMrzExpiry(expCheck.value, todayYear);
  if (expiry.invalid) {
    addReason(reasons, 'MRZ_EXPIRY_INVALID');
  } else if (expiry.indefinite) {
    addReason(reasons, 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED');
  } else if (expiry.date && expiry.date < referenceDate) {
    addReason(reasons, 'MRZ_EXPIRED');
  }

  const baseDocCode = docCheck.value.replace(/<+/g, '');
  const opt1Digits = optional1.replace(/<+/g, '');
  let documentCode = baseDocCode;

  if (issuingCountry !== 'VNM') {
    // Only Vietnamese TD1 CCCD/Căn cước cards are supported for domestic flights.
    addReason(reasons, 'UNSUPPORTED_DOCUMENT_TYPE');
  } else {
    if (
      /^\d{9}$/.test(baseDocCode) &&
      /^\d{12}$/.test(opt1Digits) &&
      opt1Digits.endsWith(baseDocCode)
    ) {
      documentCode = opt1Digits;
    } else if (
      /^\d{9}$/.test(baseDocCode) &&
      /^\d{12}$/.test(opt1Digits.slice(0, 12)) &&
      opt1Digits.slice(0, 12).endsWith(baseDocCode)
    ) {
      documentCode = opt1Digits.slice(0, 12);
    } else {
      // Prevent silent `6->G` or 9-digit CCCD fallback from ever returning `accepted`.
      addReason(reasons, 'MRZ_CHECK_DIGIT_FAILED');
    }
  }

  if (!documentCode) {
    return null;
  }

  if (issuingCountry === 'VNM' && /^\d{12}$/.test(documentCode)) {
    const inspection = inspectCccdNumber(documentCode);
    if (!inspection.validProvince) {
      addReason(reasons, 'CCCD_UNKNOWN_PROVINCE');
    }
    if (
      inspection.birthYear !== undefined &&
      birthday !== undefined &&
      Number(birthday.slice(0, 4)) !== inspection.birthYear
    ) {
      addReason(reasons, 'CCCD_DOB_MISMATCH');
    }
    if (
      inspection.gender !== undefined &&
      gender !== undefined &&
      gender !== inspection.gender
    ) {
      addReason(reasons, 'CCCD_GENDER_MISMATCH');
    }
  }

  return {
    source: 'mrz-td1',
    documentType: 'CCCD',
    documentCode,
    issuingCountry,
    ...(nationality ? { nationality } : {}),
    fullName: nameInfo.fullName,
    ...(nameInfo.surname ? { surname: nameInfo.surname } : {}),
    ...(nameInfo.givenName ? { givenName: nameInfo.givenName } : {}),
    ...(birthday ? { birthday } : {}),
    ...(gender ? { gender } : {}),
    ...(expiry.date ? { expiryDate: expiry.date } : {}),
    indefiniteExpiry: expiry.indefinite,
    nameTruncated: nameInfo.truncated,
    nameMalformed: nameInfo.malformed,
    repaired,
    checkDigitFailed,
    reasons,
  };
}

/**
 * Parses TD1 (3×30) or TD3 (2×44) MRZ from OCR text lines, and cross-checks:
 * - MRZ name against non-MRZ printed OCR text (supports both single-line and
 *   split Surname / Given-names lines; rejects shortened prefixes).
 * - TD3 passport document number against non-MRZ printed OCR text (guards
 *   against ALL mod-10 blind spots including `G↔6` and `1↔L`).
 */
export function parseMrzFromTextLines(
  textLines: readonly string[],
  todayIso: string,
  referenceDate: string
): ParsedMrz | null {
  const normalized = textLines.map(normalizeMrzLine);

  let best: { parsed: ParsedMrz; mrzIndices: Set<number> } | null = null;

  const consider = (candidate: ParsedMrz | null, indices: number[]): void => {
    if (!candidate) {
      return;
    }
    if (!best) {
      best = { parsed: candidate, mrzIndices: new Set(indices) };
      return;
    }
    const candScore =
      (candidate.checkDigitFailed ? 0 : 2) + (candidate.repaired ? 0 : 1);
    const bestScore =
      (best.parsed.checkDigitFailed ? 0 : 2) + (best.parsed.repaired ? 0 : 1);
    if (candScore > bestScore) {
      best = { parsed: candidate, mrzIndices: new Set(indices) };
    }
  };

  // TD3 (2×44) — tolerate small trailing `<` filler drift on line 1 and up to 2 noise lines gap.
  for (let i = 0; i < normalized.length; i += 1) {
    const raw1 = normalized[i] ?? '';
    if (!raw1.startsWith('P')) {
      continue;
    }
    const l1 = normalizeMrzNameLineLength(raw1, 44);
    if (!l1) {
      continue;
    }
    for (let j = i + 1; j <= Math.min(i + 3, normalized.length - 1); j += 1) {
      const l2 = normalized[j] ?? '';
      if (l2.length === 44) {
        consider(parseTd3Pair(l1, l2, todayIso, referenceDate), [i, j]);
        break;
      }
    }
  }

  // TD1 (3×30) — join split adjacent fragments, tolerate `<+` filler drift on all 3 lines.
  const td1Candidates = buildMrzCandidateLines(normalized);
  for (let i = 0; i < td1Candidates.length; i += 1) {
    const c1 = td1Candidates[i]!;
    const n1 = normalizeTd1Line1(c1.text);
    if (!n1) {
      continue;
    }
    const last1 = c1.indices[c1.indices.length - 1]!;
    for (let j = i + 1; j < td1Candidates.length; j += 1) {
      const c2 = td1Candidates[j]!;
      const first2 = c2.indices[0]!;
      if (first2 <= last1) {
        continue;
      }
      if (first2 - last1 > 3) {
        break;
      }
      const l2 = normalizeTd1Line2(c2.text);
      if (!l2) {
        continue;
      }
      const last2 = c2.indices[c2.indices.length - 1]!;
      let matchedTriple = false;
      for (let k = j + 1; k < td1Candidates.length; k += 1) {
        const c3 = td1Candidates[k]!;
        const first3 = c3.indices[0]!;
        if (first3 <= last2) {
          continue;
        }
        if (first3 - last2 > 3) {
          break;
        }
        const l3 = normalizeMrzNameLineLength(c3.text, 30);
        if (l3) {
          consider(
            parseTd1Triple(
              n1.value,
              l2,
              l3,
              todayIso,
              referenceDate,
              n1.repairedPrefix
            ),
            [...c1.indices, ...c2.indices, ...c3.indices]
          );
          matchedTriple = true;
          break;
        }
      }
      if (matchedTriple) {
        break;
      }
    }
  }

  if (!best) {
    return null;
  }

  const chosen: { parsed: ParsedMrz; mrzIndices: Set<number> } = best;
  const nonMrzRawLines = textLines.filter(
    (_, idx) => !chosen.mrzIndices.has(idx)
  );
  const nonMrzPrinted = nonMrzRawLines
    .map(foldAsciiLettersUpper)
    .map(stripPrintedLabel)
    .filter(Boolean);
  const nonMrzAlnumTokens = nonMrzRawLines
    .map(foldAsciiUpper)
    .join(' ')
    .split(' ')
    .filter(Boolean);

  const reasons = [...chosen.parsed.reasons];

  if (nonMrzPrinted.length === 0) {
    addReason(reasons, 'MRZ_NAME_UNVERIFIED_WITH_OCR');
  } else {
    const fullExactMatch = nonMrzPrinted.some(
      (ln) => ln === chosen.parsed.fullName
    );
    const splitMatch =
      chosen.parsed.surname !== undefined &&
      chosen.parsed.givenName !== undefined &&
      (() => {
        const sIdx = nonMrzPrinted.indexOf(chosen.parsed.surname!);
        if (sIdx < 0) return false;
        return nonMrzPrinted.some(
          (ln, idx) => idx !== sIdx && ln === chosen.parsed.givenName
        );
      })();
    if (!fullExactMatch && !splitMatch) {
      addReason(reasons, 'MRZ_NAME_MISMATCH_OCR');
    }
  }

  // On TD3 passports, require verbatim printed document number confirmation so
  // mod-10 blind spots (`G↔6`, `1↔L`, `0↔O/K`, etc.) can never silently accept.
  if (
    chosen.parsed.source === 'mrz-td3' &&
    !nonMrzAlnumTokens.includes(chosen.parsed.documentCode)
  ) {
    addReason(reasons, 'MRZ_DOC_NUMBER_UNVERIFIED');
  }

  return {
    ...chosen.parsed,
    reasons,
  };
}
