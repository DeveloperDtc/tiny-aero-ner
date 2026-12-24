import {
  foldAsciiLettersUpper,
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
  readonly repaired: boolean;
  readonly checkDigitFailed: boolean;
  readonly reasons: readonly IdDocReasonCode[];
}

const CHECK_WEIGHTS = [7, 3, 1];

// Strict 1-character OCR repair maps (Round 2 consensus).
// NOTE: `G` <-> `6` is intentionally omitted because its mod-10 delta is 10
// (mathematically invisible to ICAO 9303 check digits).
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
 * single-character OCR substitution (using `DIGIT_REPAIRS` for digit slots or
 * `ALPHA_REPAIRS` for alpha slots) and accepts it ONLY if there is a UNIQUE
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

  // Try repairing a single character in `field`.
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

  // Try repairing the check digit itself.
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

function parseMrzNameField(field: string): {
  fullName: string;
  surname?: string;
  givenName?: string;
  truncated: boolean;
} {
  const truncated =
    field.length > 0 &&
    field[field.length - 1] !== '<' &&
    /[A-Z]/.test(field[field.length - 1] ?? '');

  const parts = field.split('<<');
  const surname = (parts[0] ?? '')
    .replace(/<+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const givenName = parts
    .slice(1)
    .join(' ')
    .replace(/<+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const fullName = [surname, givenName].filter(Boolean).join(' ').trim();
  return {
    fullName,
    ...(surname ? { surname } : {}),
    ...(givenName ? { givenName } : {}),
    truncated,
  };
}

function parseMrzDob(raw6: string, todayYear: number): string | undefined {
  if (!/^\d{6}$/.test(raw6)) {
    return undefined;
  }
  const yy = Number(raw6.slice(0, 2));
  const mm = Number(raw6.slice(2, 4));
  const dd = Number(raw6.slice(4, 6));
  const century = Math.floor(todayYear / 100) * 100;
  let year = century + yy;
  if (year > todayYear) {
    year -= 100;
  }
  return isValidCivilDate(year, mm, dd)
    ? formatIsoDate(year, mm, dd)
    : undefined;
}

function parseMrzExpiry(
  raw6: string,
  todayYear: number
): { date?: string; indefinite: boolean } {
  if (raw6 === '<<<<<<' || raw6 === '999999') {
    return { indefinite: true };
  }
  if (!/^\d{6}$/.test(raw6)) {
    return { indefinite: false };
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
    return { indefinite: false };
  }
  return { date: formatIsoDate(year, mm, dd), indefinite: false };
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

function parseTd3Pair(
  line1: string,
  line2: string,
  todayYear: number,
  referenceDate: string
): ParsedMrz | null {
  if (line1.length !== 44 || line2.length !== 44) {
    return null;
  }
  if (line1[0] !== 'P') {
    return null;
  }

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

  const birthday = parseMrzDob(dobCheck.value, todayYear);
  if (!birthday) {
    addReason(reasons, 'DOB_INVALID');
  }

  const expiry = parseMrzExpiry(expCheck.value, todayYear);
  if (expiry.indefinite) {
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
    repaired,
    checkDigitFailed,
    reasons,
  };
}

function parseTd1Triple(
  line1: string,
  line2: string,
  line3: string,
  todayYear: number,
  referenceDate: string
): ParsedMrz | null {
  if (line1.length !== 30 || line2.length !== 30 || line3.length !== 30) {
    return null;
  }
  const firstChar = line1[0] ?? '';
  if (firstChar !== 'I' && firstChar !== 'A' && firstChar !== 'C') {
    return null;
  }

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
  const repaired = docCheck.repaired || dobCheck.repaired || expCheck.repaired;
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

  const birthday = parseMrzDob(dobCheck.value, todayYear);
  if (!birthday) {
    addReason(reasons, 'DOB_INVALID');
  }

  const expiry = parseMrzExpiry(expCheck.value, todayYear);
  if (expiry.indefinite) {
    addReason(reasons, 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED');
  } else if (expiry.date && expiry.date < referenceDate) {
    addReason(reasons, 'MRZ_EXPIRED');
  }

  // On Vietnamese CCCD TD1 back side, the full 12-digit ID often sits in optional1.
  const baseDocCode = docCheck.value.replace(/<+/g, '');
  const opt1Digits = optional1.replace(/<+/g, '');
  let documentCode = baseDocCode;
  if (
    issuingCountry === 'VNM' &&
    /^\d{12}$/.test(opt1Digits) &&
    opt1Digits.endsWith(baseDocCode)
  ) {
    documentCode = opt1Digits;
  } else if (
    issuingCountry === 'VNM' &&
    /^\d{12}$/.test(opt1Digits.slice(0, 12)) &&
    opt1Digits.slice(0, 12).endsWith(baseDocCode)
  ) {
    documentCode = opt1Digits.slice(0, 12);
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
    repaired,
    checkDigitFailed,
    reasons,
  };
}

function isTokenSequencePresent(haystack: string, needle: string): boolean {
  const hTokens = haystack.split(' ').filter(Boolean);
  const nTokens = needle.split(' ').filter(Boolean);
  if (nTokens.length === 0 || hTokens.length < nTokens.length) {
    return false;
  }
  for (let i = 0; i <= hTokens.length - nTokens.length; i += 1) {
    let matched = true;
    for (let j = 0; j < nTokens.length; j += 1) {
      if (hTokens[i + j] !== nTokens[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/**
 * Parses TD1 (3×30) or TD3 (2×44) MRZ from OCR text lines, and cross-checks
 * the MRZ name against non-MRZ printed OCR text lines (because ICAO 9303 check
 * digits do NOT cover TD3 names or TD1 composite name fields).
 */
export function parseMrzFromTextLines(
  textLines: readonly string[],
  todayIso: string,
  referenceDate: string
): ParsedMrz | null {
  const todayYear = Number(todayIso.slice(0, 4));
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
    // Prefer candidates with passing check digits, then unrepaired ones.
    const candScore =
      (candidate.checkDigitFailed ? 0 : 2) + (candidate.repaired ? 0 : 1);
    const bestScore =
      (best.parsed.checkDigitFailed ? 0 : 2) + (best.parsed.repaired ? 0 : 1);
    if (candScore > bestScore) {
      best = { parsed: candidate, mrzIndices: new Set(indices) };
    }
  };

  // TD3 (2×44)
  for (let i = 0; i + 1 < normalized.length; i += 1) {
    const l1 = normalized[i] ?? '';
    const l2 = normalized[i + 1] ?? '';
    if (l1.length === 44 && l2.length === 44) {
      consider(parseTd3Pair(l1, l2, todayYear, referenceDate), [i, i + 1]);
    }
  }

  // TD1 (3×30)
  for (let i = 0; i + 2 < normalized.length; i += 1) {
    const l1 = normalized[i] ?? '';
    const l2 = normalized[i + 1] ?? '';
    const l3 = normalized[i + 2] ?? '';
    if (l1.length === 30 && l2.length === 30 && l3.length === 30) {
      consider(parseTd1Triple(l1, l2, l3, todayYear, referenceDate), [
        i,
        i + 1,
        i + 2,
      ]);
    }
  }

  if (!best) {
    return null;
  }

  const chosen: { parsed: ParsedMrz; mrzIndices: Set<number> } = best;
  const nonMrzPrinted = textLines
    .filter((_, idx) => !chosen.mrzIndices.has(idx))
    .map(foldAsciiLettersUpper)
    .filter(Boolean);

  const reasons = [...chosen.parsed.reasons];
  if (nonMrzPrinted.length === 0) {
    addReason(reasons, 'MRZ_NAME_UNVERIFIED_WITH_OCR');
  } else {
    const exactMatch = nonMrzPrinted.some((ln) =>
      isTokenSequencePresent(ln, chosen.parsed.fullName)
    );
    if (!exactMatch) {
      addReason(reasons, 'MRZ_NAME_MISMATCH_OCR');
    }
  }

  return {
    ...chosen.parsed,
    reasons,
  };
}
