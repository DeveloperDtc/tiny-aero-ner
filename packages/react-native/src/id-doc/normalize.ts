import type { IdDocGender, IdDocPassengerType } from './types';

/**
 * Valid 3-digit Vietnamese CCCD province/municipality codes (Thông tư 07/2016/TT-BCA).
 */
export const VALID_VN_PROVINCE_CODES = new Set<string>([
  '001',
  '002',
  '004',
  '006',
  '008',
  '010',
  '011',
  '012',
  '014',
  '015',
  '017',
  '019',
  '020',
  '022',
  '024',
  '025',
  '026',
  '027',
  '030',
  '031',
  '033',
  '034',
  '035',
  '036',
  '037',
  '038',
  '040',
  '042',
  '044',
  '045',
  '046',
  '048',
  '049',
  '051',
  '052',
  '054',
  '056',
  '058',
  '060',
  '062',
  '064',
  '066',
  '067',
  '068',
  '070',
  '072',
  '074',
  '075',
  '077',
  '079',
  '080',
  '082',
  '083',
  '084',
  '086',
  '087',
  '089',
  '091',
  '092',
  '093',
  '094',
  '095',
  '096',
]);

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Strips Vietnamese diacritics (`Đ`/`đ` -> `D`), keeps only ASCII letters/spaces,
 * collapses whitespace, and uppercases for PNR-ready names.
 */
export function foldAsciiUpper(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[Đđ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips Vietnamese diacritics while keeping letters and spaces only.
 * Apostrophes inside names (`O'CONNOR`) are removed without inserting a space
 * so printed text matches ICAO 9303 MRZ (`OCONNOR`).
 */
export function foldAsciiLettersUpper(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[Đđ]/g, 'D')
    .replace(/['’]/g, '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitName(fullName: string): {
  surname?: string;
  givenName?: string;
} {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return {};
  }
  const spaceIdx = cleaned.indexOf(' ');
  if (spaceIdx === -1) {
    return { surname: cleaned };
  }
  return {
    surname: cleaned.slice(0, spaceIdx),
    givenName: cleaned.slice(spaceIdx + 1),
  };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidCivilDate(
  year: number,
  month: number,
  day: number
): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return false;
  }
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const maxDay =
    month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month] ?? 0);
  return day <= maxDay;
}

export function formatIsoDate(
  year: number,
  month: number,
  day: number
): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(
  iso: string
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCivilDate(year, month, day)) {
    return null;
  }
  return { year, month, day };
}

/**
 * Parses compact `ddMMyyyy` (used in Vietnamese CCCD QR payloads).
 */
export function parseDdMmYyyy(raw: string): string | null {
  const digits = raw.trim();
  if (!/^\d{8}$/.test(digits)) {
    return null;
  }
  const day = Number(digits.slice(0, 2));
  const month = Number(digits.slice(2, 4));
  const year = Number(digits.slice(4, 8));
  if (!isValidCivilDate(year, month, day)) {
    return null;
  }
  return formatIsoDate(year, month, day);
}

/**
 * Howard Hinnant's exact civil-date-to-days algorithm (UTC days since 1970-01-01).
 */
export function daysFromCivil(
  year: number,
  month: number,
  day: number
): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy =
    Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function getDefaultTodayIso(): string {
  const now = new Date();
  return formatIsoDate(
    now.getUTCFullYear(),
    now.getUTCMonth() + 1,
    now.getUTCDate()
  );
}

function addYearsDays(
  year: number,
  month: number,
  day: number,
  delta: number
): number {
  const nextYear = year + delta;
  const nextDay = month === 2 && day === 29 && !isLeapYear(nextYear) ? 28 : day;
  return daysFromCivil(nextYear, month, nextDay);
}

/**
 * Exact UTC airline age classification matching `NativeParser.cpp`:
 * - Newborn minimum: `today - 7d`
 * - Maximum age: `108` years before `flightDate`
 * - `ADT` >= 12y, `CHD` >= 2y, `INF` < 2y on `flightDate`.
 */
export function inferPassengerType(
  dobIso: string,
  flightDateIso: string,
  todayIso: string
): IdDocPassengerType | 'OUT_OF_RANGE' | null {
  const dob = parseIsoDate(dobIso);
  const flight = parseIsoDate(flightDateIso);
  const today = parseIsoDate(todayIso);
  if (!dob || !flight || !today) {
    return null;
  }

  const dobDay = daysFromCivil(dob.year, dob.month, dob.day);
  const todayDay = daysFromCivil(today.year, today.month, today.day);
  const flightDay = daysFromCivil(flight.year, flight.month, flight.day);

  if (dobDay > todayDay - 7) {
    return 'OUT_OF_RANGE';
  }
  if (dobDay < addYearsDays(flight.year, flight.month, flight.day, -108)) {
    return 'OUT_OF_RANGE';
  }
  if (dobDay > flightDay) {
    return 'OUT_OF_RANGE';
  }

  if (flightDay >= addYearsDays(dob.year, dob.month, dob.day, 12)) {
    return 'ADT';
  }
  if (flightDay >= addYearsDays(dob.year, dob.month, dob.day, 2)) {
    return 'CHD';
  }
  return 'INF';
}

export interface CccdInspection {
  readonly validFormat: boolean;
  readonly validProvince: boolean;
  readonly gender?: IdDocGender;
  readonly birthYear?: number;
}

/**
 * Deterministic Vietnamese 12-digit CCCD check (Thông tư 07/2016/TT-BCA).
 */
export function inspectCccdNumber(code: string): CccdInspection {
  if (!/^\d{12}$/.test(code)) {
    return { validFormat: false, validProvince: false };
  }
  const province = code.slice(0, 3);
  const validProvince = VALID_VN_PROVINCE_CODES.has(province);
  const centuryGender = Number(code[3]);
  const yy = Number(code.slice(4, 6));

  const gender: IdDocGender = centuryGender % 2 === 0 ? 'M' : 'F';
  const birthYear = 1900 + Math.floor(centuryGender / 2) * 100 + yy;
  return { validFormat: true, validProvince, gender, birthYear };
}

/**
 * Gender encoded in a 12-digit CCCD number, for documents that do not state it.
 * Century digits 4-9 (people born after 2099) and unknown provinces return `undefined`.
 */
export function genderFromCccd(
  code: string | undefined
): IdDocGender | undefined {
  if (code === undefined || !/^\d{3}[0-3]\d{8}$/.test(code)) return undefined;
  const info = inspectCccdNumber(code);
  return info.validProvince ? info.gender : undefined;
}
