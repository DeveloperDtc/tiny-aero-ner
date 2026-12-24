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

const MRZ_ONLY_NAME_OR_DOC_REASONS = new Set<IdDocReasonCode>([
  'MRZ_NAME_UNVERIFIED_WITH_OCR',
  'MRZ_NAME_MISMATCH_OCR',
  'MRZ_NAME_TRUNCATED',
  'MRZ_DOC_NUMBER_UNVERIFIED',
]);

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
  return joined.includes('CHUNG MINH NHAN DAN');
}

function namesAgree(
  qrFullName: string,
  mrzFullName: string,
  mrzTruncated: boolean
): boolean {
  if (qrFullName === mrzFullName) {
    return true;
  }
  if (mrzTruncated && qrFullName.startsWith(mrzFullName)) {
    return true;
  }
  return false;
}

function buildFields(
  passengerData: Omit<IdDocPassenger, 'fields'>,
  allReasons: readonly IdDocReasonCode[]
): IdDocPassengerFields {
  const docReasons = allReasons.filter(
    (r) =>
      r === 'CCCD_UNKNOWN_PROVINCE' ||
      r === 'CCCD_DOB_MISMATCH' ||
      r === 'CCCD_GENDER_MISMATCH' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED' ||
      r === 'MRZ_DOC_NUMBER_UNVERIFIED' ||
      r === 'QR_MRZ_MISMATCH' ||
      r === 'UNSUPPORTED_DOCUMENT_TYPE' ||
      r === 'MULTIPLE_DOCUMENTS' ||
      r === 'QR_EXTRA_FIELDS_IGNORED'
  );

  const nameReasons = allReasons.filter(
    (r) =>
      r === 'MRZ_NAME_UNVERIFIED_WITH_OCR' ||
      r === 'MRZ_NAME_MISMATCH_OCR' ||
      r === 'MRZ_NAME_MALFORMED' ||
      r === 'MRZ_NAME_TRUNCATED' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const dobReasons = allReasons.filter(
    (r) =>
      r === 'DOB_INVALID' ||
      r === 'DOB_OUT_OF_RANGE' ||
      r === 'CCCD_DOB_MISMATCH' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const genderReasons = allReasons.filter(
    (r) =>
      r === 'CCCD_GENDER_MISMATCH' ||
      r === 'MRZ_SEX_UNVERIFIED' ||
      r === 'QR_FORMAT_UNKNOWN' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const typeReasons = allReasons.filter(
    (r) =>
      r === 'DOB_OUT_OF_RANGE' ||
      r === 'INVALID_FLIGHT_DATE' ||
      r === 'DOB_INVALID' ||
      r === 'CCCD_DOB_MISMATCH' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED' ||
      r === 'QR_MRZ_MISMATCH'
  );

  const natReasons = allReasons.filter(
    (r) => r === 'MRZ_CHECK_DIGIT_FAILED' || r === 'UNSUPPORTED_DOCUMENT_TYPE'
  );

  const expiryReasons = allReasons.filter(
    (r) =>
      r === 'MRZ_EXPIRY_INVALID' ||
      r === 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED' ||
      r === 'MRZ_EXPIRED' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED'
  );

  return {
    fullName: makeField(passengerData.fullName, uniqueReasons(nameReasons)),
    surname: makeField(passengerData.surname, uniqueReasons(nameReasons)),
    givenName: makeField(passengerData.givenName, uniqueReasons(nameReasons)),
    gender: makeField(passengerData.gender, uniqueReasons(genderReasons)),
    passengerType: makeField(
      passengerData.passengerType,
      uniqueReasons(typeReasons)
    ),
    birthday: makeField(passengerData.birthday, uniqueReasons(dobReasons)),
    documentType: makeField(
      passengerData.documentType,
      uniqueReasons(docReasons)
    ),
    documentCode: makeField(
      passengerData.documentCode,
      uniqueReasons(docReasons)
    ),
    nationality: makeField(
      passengerData.nationality,
      uniqueReasons(natReasons)
    ),
    expiryDate: makeField(
      passengerData.expiryDate,
      uniqueReasons(expiryReasons)
    ),
  };
}

function buildPassengerFromQrAndMrz(
  qr: ParsedCccdQr | null,
  mrz: ParsedMrz | null,
  flightDateIso: string,
  todayIso: string,
  extraReasons: readonly IdDocReasonCode[]
): DocumentResult {
  const reasons: IdDocReasonCode[] = [...extraReasons];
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
      !namesAgree(qr.fullName, mrz.fullName, mrz.nameTruncated);

    if (qrMrzMismatch) {
      reasons.push('QR_MRZ_MISMATCH');
    }
    if (mrz.checkDigitFailed) {
      reasons.push('MRZ_CHECK_DIGIT_FAILED');
    }
    if (mrz.repaired) {
      reasons.push('MRZ_OCR_REPAIRED');
    }
    if (mrz.reasons.includes('MRZ_EXPIRY_INVALID')) {
      reasons.push('MRZ_EXPIRY_INVALID');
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
  // Never expose an unverified expiry date when MRZ check digit failed.
  const expiryDate = mrz && !mrz.checkDigitFailed ? mrz.expiryDate : undefined;

  let passengerType: 'ADT' | 'CHD' | 'INF' | undefined;
  const extraTypeReasons: IdDocReasonCode[] = [];
  if (birthday) {
    const inferred = inferPassengerType(birthday, flightDateIso, todayIso);
    if (inferred === 'OUT_OF_RANGE') {
      extraTypeReasons.push('DOB_OUT_OF_RANGE');
    } else if (inferred) {
      passengerType = inferred;
    }
  }

  const finalReasons = uniqueReasons([...allReasons, ...extraTypeReasons]);

  const passengerData: Omit<IdDocPassenger, 'fields'> = {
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
  };

  const fields = buildFields(passengerData, finalReasons);

  return {
    status: hasReviewReason(finalReasons) ? 'review' : 'accepted',
    source,
    passenger: {
      ...passengerData,
      fields,
    },
    reasons: finalReasons,
  };
}

/**
 * Pure-TS, zero-model identity document parser for:
 * - Vietnamese CCCD chip (2021) QR
 * - Vietnamese Thẻ Căn cước (2024) QR (`>= 7` fields)
 * - ICAO 9303 MRZ TD1 (back of VN CCCD) & TD3 (passports)
 *
 * Never calls `model.pnr2` and never logs raw QR/MRZ/PII payloads.
 */
export function parseIdDocument(
  input: DocumentScanInput,
  opts?: ParseIdDocumentOptions
): DocumentResult {
  const todayIso =
    opts?.today && parseIsoDate(opts.today) ? opts.today : getDefaultTodayIso();
  const extraReasons: IdDocReasonCode[] = [];

  let flightDateIso = todayIso;
  if (opts?.flightDate !== undefined && opts.flightDate.trim().length > 0) {
    if (parseIsoDate(opts.flightDate)) {
      flightDateIso = opts.flightDate.trim();
    } else {
      extraReasons.push('INVALID_FLIGHT_DATE');
    }
  }

  const qrPayloads = input.qrPayloads ?? [];
  const textLines = input.textLines ?? [];

  const validQrs: ParsedCccdQr[] = [];
  const seenQrCodes = new Set<string>();
  for (const payload of qrPayloads) {
    const candidate = parseCccdQr(payload);
    if (candidate && !seenQrCodes.has(candidate.documentCode)) {
      seenQrCodes.add(candidate.documentCode);
      validQrs.push(candidate);
    }
  }

  if (validQrs.length > 1) {
    extraReasons.push('MULTIPLE_DOCUMENTS');
  }
  const parsedQr = validQrs[0] ?? null;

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
    todayIso,
    extraReasons
  );
}

/**
 * Deduplicates multi-image scan results (e.g., front + back of the same CCCD)
 * keyed by `(documentType, issuingCountry, documentCode)`.
 *
 * - Merges verified `expiryDate` / `issuingCountry` from back MRZ onto front QR.
 * - Drops MRZ-only name/doc verification warnings when the front QR matches
 *   (prefix-aware when the MRZ name was truncated).
 * - Prefers `accepted` over `review` when merging two scans of the same source.
 * - Preserves `sourceIndices` so callers know which input photos map to each result.
 */
export function dedupeIdDocumentResults(
  results: readonly DocumentResult[]
): DocumentResult[] {
  const byKey = new Map<string, DocumentResult>();
  const unkeyed: DocumentResult[] = [];

  for (const res of results) {
    const p = res.passenger;
    if (!p?.documentCode || !p.documentType) {
      unkeyed.push(res);
      continue;
    }
    const key = `${p.documentType}|${p.issuingCountry ?? p.nationality ?? ''}|${p.documentCode}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, res);
      continue;
    }

    const p1 = existing.passenger!;
    const p2 = p;
    const isQrMrzPair =
      (existing.source === 'qr' && res.source !== 'qr') ||
      (res.source === 'qr' && existing.source !== 'qr');

    const qrRes = existing.source === 'qr' ? existing : res;
    const mrzRes = existing.source === 'qr' ? res : existing;

    const mergedIndices = [
      ...(existing.sourceIndices ?? []),
      ...(res.sourceIndices ?? []),
    ];

    if (isQrMrzPair) {
      const qp = qrRes.passenger!;
      const mp = mrzRes.passenger!;
      const mrzTruncated = mrzRes.reasons.includes('MRZ_NAME_TRUNCATED');
      const mrzCheckFailed = mrzRes.reasons.includes('MRZ_CHECK_DIGIT_FAILED');
      const conflict =
        (qp.birthday && mp.birthday && qp.birthday !== mp.birthday) ||
        (qp.gender && mp.gender && qp.gender !== mp.gender) ||
        (qp.fullName &&
          mp.fullName &&
          !namesAgree(qp.fullName, mp.fullName, mrzTruncated));

      const filteredMrzReasons = conflict
        ? mrzRes.reasons
        : mrzRes.reasons.filter((r) => !MRZ_ONLY_NAME_OR_DOC_REASONS.has(r));

      const mergedReasons = uniqueReasons([
        ...qrRes.reasons,
        ...filteredMrzReasons,
        ...(conflict ? (['QR_MRZ_MISMATCH'] as const) : []),
      ]);

      const mergedData: Omit<IdDocPassenger, 'fields'> = {
        ...qp,
        ...(!qp.issuingCountry && mp.issuingCountry
          ? { issuingCountry: mp.issuingCountry }
          : {}),
        ...(!qp.expiryDate && !mrzCheckFailed && mp.expiryDate
          ? { expiryDate: mp.expiryDate }
          : {}),
      };

      byKey.set(key, {
        status: hasReviewReason(mergedReasons) ? 'review' : 'accepted',
        source: 'qr',
        passenger: {
          ...mergedData,
          fields: buildFields(mergedData, mergedReasons),
        },
        reasons: mergedReasons,
        ...(mergedIndices.length > 0 ? { sourceIndices: mergedIndices } : {}),
      });
      continue;
    }

    // Same-source duplicate (e.g., blurry passport #1 + sharp passport #2):
    // prefer the cleaner `accepted` scan instead of poisoning it with older errors.
    const preferNew =
      existing.status !== 'accepted' && res.status === 'accepted';
    const winner = preferNew ? res : existing;
    const conflict =
      (p1.birthday && p2.birthday && p1.birthday !== p2.birthday) ||
      (p1.gender && p2.gender && p1.gender !== p2.gender) ||
      (p1.fullName && p2.fullName && p1.fullName !== p2.fullName);

    const mergedReasons = uniqueReasons([
      ...winner.reasons,
      ...(conflict ? (['QR_MRZ_MISMATCH'] as const) : []),
    ]);

    const wp = winner.passenger!;
    const mergedData: Omit<IdDocPassenger, 'fields'> = { ...wp };
    byKey.set(key, {
      ...winner,
      status: hasReviewReason(mergedReasons) ? 'review' : 'accepted',
      passenger: {
        ...mergedData,
        fields: buildFields(mergedData, mergedReasons),
      },
      reasons: mergedReasons,
      ...(mergedIndices.length > 0 ? { sourceIndices: mergedIndices } : {}),
    });
  }

  return [...byKey.values(), ...unkeyed];
}
