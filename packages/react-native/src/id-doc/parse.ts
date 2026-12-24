import {
  foldAsciiLettersUpper,
  getDefaultTodayIso,
  inferPassengerType,
  parseIsoDate,
} from './normalize';
import { parseMrzFromTextLines, type ParsedMrz } from './mrz';
import { parseCccdQr, type ParsedCccdQr } from './qr';
import type {
  DocumentResult,
  DocumentScanInput,
  IdDocField,
  IdDocPassenger,
  IdDocPassengerFields,
  IdDocReasonCode,
  ParseIdDocumentOptions,
} from './types';

const INFO_ONLY_REASONS = new Set<IdDocReasonCode>(['QR_EXTRA_FIELDS_IGNORED']);

function hasReviewReason(reasons: readonly IdDocReasonCode[]): boolean {
  return reasons.some((r) => !INFO_ONLY_REASONS.has(r));
}

function makeField<T>(
  value: T | undefined,
  reasons: readonly IdDocReasonCode[]
): IdDocField<T> {
  if (value === undefined) {
    return { status: 'missing', reasons };
  }
  return {
    status: hasReviewReason(reasons) ? 'review' : 'accepted',
    value,
    reasons,
  };
}

function uniqueReasons(
  list: readonly IdDocReasonCode[]
): readonly IdDocReasonCode[] {
  const out: IdDocReasonCode[] = [];
  for (const r of list) {
    if (!out.includes(r)) {
      out.push(r);
    }
  }
  return out;
}

function detectLegacyCmnd(textLines: readonly string[]): boolean {
  const joined = textLines.map(foldAsciiLettersUpper).join(' ');
  return (
    joined.includes('CHUNG MINH NHAN DAN') ||
    joined.includes('GIAY CHUNG MINH NHAN DAN')
  );
}

function buildPassengerFromQrAndMrz(
  qr: ParsedCccdQr | null,
  mrz: ParsedMrz | null,
  flightDateIso: string,
  todayIso: string
): DocumentResult {
  const reasons: IdDocReasonCode[] = [];
  let source: 'qr' | 'mrz-td1' | 'mrz-td3';

  if (qr && mrz) {
    source = 'qr';
    reasons.push(...qr.reasons);

    const qrMrzMismatch =
      qr.documentCode !== mrz.documentCode ||
      (qr.birthday !== undefined &&
        mrz.birthday !== undefined &&
        qr.birthday !== mrz.birthday) ||
      (qr.gender !== undefined &&
        mrz.gender !== undefined &&
        qr.gender !== mrz.gender) ||
      (!mrz.nameTruncated && qr.fullName !== mrz.fullName);

    if (qrMrzMismatch) {
      reasons.push('QR_MRZ_MISMATCH');
    }
    if (mrz.reasons.includes('MRZ_EXPIRED')) {
      reasons.push('MRZ_EXPIRED');
    }
    if (mrz.reasons.includes('MRZ_INDEFINITE_EXPIRY_UNVERIFIED')) {
      reasons.push('MRZ_INDEFINITE_EXPIRY_UNVERIFIED');
    }
  } else if (qr) {
    source = 'qr';
    reasons.push(...qr.reasons);
  } else if (mrz) {
    source = mrz.source;
    reasons.push(...mrz.reasons);
  } else {
    return { status: 'rejected', reasons: ['NO_QR_OR_MRZ_FOUND'] };
  }

  const allReasons = uniqueReasons(reasons);

  const documentType = qr ? 'CCCD' : mrz!.documentType;
  const documentCode = qr ? qr.documentCode : mrz!.documentCode;
  const fullName = qr ? qr.fullName : mrz!.fullName;
  const surname = qr ? qr.surname : mrz!.surname;
  const givenName = qr ? qr.givenName : mrz!.givenName;
  const originalFullName = qr?.originalFullName;
  const birthday = qr?.birthday ?? mrz?.birthday;
  const gender = qr?.gender ?? mrz?.gender;
  const nationality = qr ? qr.nationality : mrz!.nationality;
  const issuingCountry = mrz?.issuingCountry;
  const expiryDate = mrz?.expiryDate;

  const docReasons = allReasons.filter(
    (r) =>
      r === 'CCCD_UNKNOWN_PROVINCE' ||
      r === 'CCCD_DOB_MISMATCH' ||
      r === 'CCCD_GENDER_MISMATCH' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED' ||
      r === 'QR_MRZ_MISMATCH' ||
      r === 'QR_EXTRA_FIELDS_IGNORED'
  );

  const nameReasons = allReasons.filter(
    (r) =>
      r === 'MRZ_NAME_UNVERIFIED_WITH_OCR' ||
      r === 'MRZ_NAME_MISMATCH_OCR' ||
      r === 'MRZ_NAME_TRUNCATED' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const dobReasons: IdDocReasonCode[] = allReasons.filter(
    (r) =>
      r === 'DOB_INVALID' ||
      r === 'CCCD_DOB_MISMATCH' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const genderReasons = allReasons.filter(
    (r) =>
      r === 'CCCD_GENDER_MISMATCH' ||
      r === 'QR_FORMAT_UNKNOWN' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const expiryReasons = allReasons.filter(
    (r) =>
      r === 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED' ||
      r === 'MRZ_EXPIRED' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED'
  );

  let passengerType: 'ADT' | 'CHD' | 'INF' | undefined;
  const typeReasons: IdDocReasonCode[] = [];
  if (birthday) {
    const inferred = inferPassengerType(birthday, flightDateIso, todayIso);
    if (inferred === 'OUT_OF_RANGE') {
      typeReasons.push('DOB_OUT_OF_RANGE');
      dobReasons.push('DOB_OUT_OF_RANGE');
    } else if (inferred) {
      passengerType = inferred;
      if (hasReviewReason(dobReasons)) {
        typeReasons.push(
          ...dobReasons.filter((r) => !INFO_ONLY_REASONS.has(r))
        );
      }
    }
  }

  const finalReasons = uniqueReasons([...allReasons, ...typeReasons]);

  const fields: IdDocPassengerFields = {
    fullName: makeField(fullName, uniqueReasons(nameReasons)),
    surname: makeField(surname, uniqueReasons(nameReasons)),
    givenName: makeField(givenName, uniqueReasons(nameReasons)),
    gender: makeField(gender, uniqueReasons(genderReasons)),
    passengerType: makeField(passengerType, uniqueReasons(typeReasons)),
    birthday: makeField(birthday, uniqueReasons(dobReasons)),
    documentType: makeField(documentType, uniqueReasons(docReasons)),
    documentCode: makeField(documentCode, uniqueReasons(docReasons)),
    nationality: makeField(nationality, []),
    expiryDate: makeField(expiryDate, uniqueReasons(expiryReasons)),
  };

  const passenger: IdDocPassenger = {
    fullName,
    ...(surname !== undefined ? { surname } : {}),
    ...(givenName !== undefined ? { givenName } : {}),
    ...(originalFullName !== undefined ? { originalFullName } : {}),
    ...(gender !== undefined ? { gender } : {}),
    ...(passengerType !== undefined ? { passengerType } : {}),
    ...(birthday !== undefined ? { birthday } : {}),
    documentType,
    documentCode,
    ...(nationality !== undefined ? { nationality } : {}),
    ...(issuingCountry !== undefined ? { issuingCountry } : {}),
    ...(expiryDate !== undefined ? { expiryDate } : {}),
    fields,
  };

  return {
    status: hasReviewReason(finalReasons) ? 'review' : 'accepted',
    source,
    passenger,
    reasons: finalReasons,
  };
}

/**
 * Pure-TS, zero-model identity document parser for:
 * - Vietnamese CCCD chip (2021) QR
 * - Vietnamese Thẻ Căn cước (2024) QR (`>= 7` fields)
 * - ICAO 9303 MRZ TD1 (back of CCCD) & TD3 (passports)
 *
 * Never calls `model.pnr2` and never logs raw QR/MRZ/PII payloads.
 */
export function parseIdDocument(
  input: DocumentScanInput,
  opts?: ParseIdDocumentOptions
): DocumentResult {
  const todayIso =
    opts?.today && parseIsoDate(opts.today) ? opts.today : getDefaultTodayIso();
  const flightDateIso =
    opts?.flightDate && parseIsoDate(opts.flightDate)
      ? opts.flightDate
      : todayIso;

  const qrPayloads = input.qrPayloads ?? [];
  const textLines = input.textLines ?? [];

  let parsedQr: ParsedCccdQr | null = null;
  for (const payload of qrPayloads) {
    const candidate = parseCccdQr(payload);
    if (candidate) {
      parsedQr = candidate;
      break;
    }
  }

  const parsedMrz =
    textLines.length > 0
      ? parseMrzFromTextLines(textLines, todayIso, flightDateIso)
      : null;

  if (!parsedQr && !parsedMrz) {
    if (detectLegacyCmnd(textLines)) {
      return {
        status: 'rejected',
        reasons: ['CMND_NO_LONGER_VALID'],
      };
    }
    return {
      status: 'rejected',
      reasons: ['NO_QR_OR_MRZ_FOUND'],
    };
  }

  return buildPassengerFromQrAndMrz(
    parsedQr,
    parsedMrz,
    flightDateIso,
    todayIso
  );
}

/**
 * Deduplicates multi-image scan results (e.g., front + back of the same CCCD)
 * by `documentCode`. Prefers `'qr'` over MRZ and marks `'review'` with
 * `'QR_MRZ_MISMATCH'` if two scans of the same ID disagree on key fields.
 */
export function dedupeIdDocumentResults(
  results: readonly DocumentResult[]
): DocumentResult[] {
  const byDoc = new Map<string, DocumentResult>();
  const unkeyed: DocumentResult[] = [];

  for (const res of results) {
    const code = res.passenger?.documentCode;
    if (!code) {
      unkeyed.push(res);
      continue;
    }
    const existing = byDoc.get(code);
    if (!existing) {
      byDoc.set(code, res);
      continue;
    }

    const p1 = existing.passenger!;
    const p2 = res.passenger!;
    const conflict =
      (p1.birthday && p2.birthday && p1.birthday !== p2.birthday) ||
      (p1.gender && p2.gender && p1.gender !== p2.gender) ||
      (p1.fullName && p2.fullName && p1.fullName !== p2.fullName);

    const preferNew = existing.source !== 'qr' && res.source === 'qr';
    const winner = preferNew ? res : existing;
    const mergedReasons = uniqueReasons([
      ...existing.reasons,
      ...res.reasons,
      ...(conflict ? (['QR_MRZ_MISMATCH'] as const) : []),
    ]);

    byDoc.set(code, {
      ...winner,
      status: hasReviewReason(mergedReasons) ? 'review' : 'accepted',
      reasons: mergedReasons,
    });
  }

  return [...byDoc.values(), ...unkeyed];
}
