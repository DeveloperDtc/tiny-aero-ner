import {
  foldAsciiLettersUpper,
  foldAsciiUpper,
  inspectCccdNumber,
  parseDdMmYyyy,
  splitName,
} from './normalize';
import type { IdDocGender, IdDocReasonCode } from './types';

export interface ParsedCccdQr {
  readonly documentCode: string;
  readonly originalFullName: string;
  readonly fullName: string;
  readonly surname?: string;
  readonly givenName?: string;
  readonly birthday?: string;
  readonly gender?: IdDocGender;
  readonly nationality: 'VNM';
  readonly issueDate?: string;
  readonly extraFieldsIgnored: boolean;
  readonly reasons: readonly IdDocReasonCode[];
}

function parseQrGender(raw: string): IdDocGender | null {
  const norm = foldAsciiUpper(raw);
  if (norm === 'NAM' || norm === 'MALE' || norm === 'M') {
    return 'M';
  }
  if (norm === 'NU' || norm === 'FEMALE' || norm === 'F') {
    return 'F';
  }
  return null;
}

/**
 * Parses a Vietnamese CCCD (2021) or Thẻ Căn cước (2024, Thông tư 16/2024) QR payload.
 *
 * Critical safety rules:
 * - Preserves empty slots (`||`) — NEVER calls `.filter(Boolean)`.
 * - Accepts `>= 7` pipe-separated fields (2024 cards may append extra fields).
 * - Reads ONLY the first 7 positional fields and NEVER exposes or logs extra fields
 *   or residential address.
 * - Matches gender strictly on slot `[4]`, never on passenger name slot `[2]`.
 */
export function parseCccdQr(rawPayload: string): ParsedCccdQr | null {
  const trimmed = rawPayload.trim();
  if (!trimmed || !trimmed.includes('|')) {
    return null;
  }

  const parts = trimmed.split('|');
  if (parts.length < 7) {
    return null;
  }

  const idRaw = (parts[0] ?? '').replace(/\s+/g, '');
  // parts[1] is legacy CMND number (may be empty `||`); intentionally ignored.
  const nameRaw = (parts[2] ?? '').trim().replace(/\s+/g, ' ');
  const dobRaw = (parts[3] ?? '').trim();
  const genderRaw = (parts[4] ?? '').trim();
  // parts[5] is address — intentionally not returned to minimize PII surface.
  const issueDateRaw = (parts[6] ?? '').trim();

  if (!/^\d{12}$/.test(idRaw)) {
    return null;
  }

  const reasons: IdDocReasonCode[] = [];
  const extraFieldsIgnored = parts.length > 7;
  if (extraFieldsIgnored) {
    reasons.push('QR_EXTRA_FIELDS_IGNORED');
  }

  const fullName = foldAsciiLettersUpper(nameRaw);
  if (!fullName || fullName.length < 2) {
    return null;
  }

  const birthday = parseDdMmYyyy(dobRaw) ?? undefined;
  if (!birthday) {
    reasons.push('DOB_INVALID');
  }

  const gender = parseQrGender(genderRaw) ?? undefined;
  if (!gender) {
    reasons.push('QR_FORMAT_UNKNOWN');
  }

  const issueDate =
    issueDateRaw.length > 0
      ? (parseDdMmYyyy(issueDateRaw) ?? undefined)
      : undefined;
  if (issueDateRaw.length > 0 && !issueDate) {
    reasons.push('QR_FORMAT_UNKNOWN');
  }

  const inspection = inspectCccdNumber(idRaw);
  if (!inspection.validProvince) {
    reasons.push('CCCD_UNKNOWN_PROVINCE');
  }
  if (
    inspection.birthYear !== undefined &&
    birthday !== undefined &&
    Number(birthday.slice(0, 4)) !== inspection.birthYear
  ) {
    reasons.push('CCCD_DOB_MISMATCH');
  }
  if (
    inspection.gender !== undefined &&
    gender !== undefined &&
    gender !== inspection.gender
  ) {
    reasons.push('CCCD_GENDER_MISMATCH');
  }

  const { surname, givenName } = splitName(fullName);

  return {
    documentCode: idRaw,
    originalFullName: nameRaw,
    fullName,
    ...(surname !== undefined ? { surname } : {}),
    ...(givenName !== undefined ? { givenName } : {}),
    ...(birthday !== undefined ? { birthday } : {}),
    ...(gender !== undefined ? { gender } : {}),
    nationality: 'VNM',
    ...(issueDate !== undefined ? { issueDate } : {}),
    extraFieldsIgnored,
    reasons,
  };
}
