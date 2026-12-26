import {
  foldAsciiLettersUpper,
  genderFromCccd,
  getDefaultTodayIso,
  inferPassengerType,
  parseIsoDate,
} from './normalize';
import { parseMrzFromTextLines, type ParsedMrz } from './mrz';
import {
  extractPrintedCardMetadata,
  parsePrintedVietnameseBackMetadata,
  parsePrintedVietnameseId,
  type ParsedPrintedVietnameseId,
  type PrintedCardMetadata,
} from './printed';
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

type OptionalMetaKey =
  'issueDate' | 'issuePlace' | 'expiryDate' | 'placeOfOrigin';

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

/**
 * Returns true ONLY when `mrzFullName` can be formed from `printedFullName` by
 * misreading word-separator `<` chevrons as `K` (or dropping spaces between words)
 * — e.g. `NGO<<MINH<HAI` misread as `NGOK MINHKHAI` vs printed `NGO MINH HAI`.
 * Never matches genuinely different names.
 */
function isMrzChevronNoiseMatch(
  mrzFullName: string,
  printedFullName: string
): boolean {
  const words = printedFullName.split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    return false;
  }
  const mrzCompact = mrzFullName.replace(/\s+/g, '');
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`^${escaped.join('K{0,2}')}$`);
  return re.test(mrzCompact);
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

function sanitizePrintedDates(
  meta: PrintedCardMetadata,
  birthday: string | undefined,
  todayIso: string
): PrintedCardMetadata {
  let issueDate = meta.issueDate;
  let expiryDate = meta.expiryDate;

  if (issueDate) {
    if (issueDate > todayIso) {
      issueDate = undefined;
    } else if (birthday && issueDate <= birthday) {
      issueDate = undefined;
    }
  }
  if (expiryDate && birthday && expiryDate <= birthday) {
    expiryDate = undefined;
  }
  if (issueDate && expiryDate && issueDate >= expiryDate) {
    // Contradictory printed dates cannot be trusted; drop both rather than guess.
    issueDate = undefined;
    expiryDate = undefined;
  }

  return {
    ...meta,
    ...(issueDate !== undefined ? { issueDate } : {}),
    ...(expiryDate !== undefined ? { expiryDate } : {}),
  };
}

interface FieldProvenanceOptions {
  readonly printedMetaFields?: ReadonlySet<keyof IdDocPassengerFields>;
  readonly printedExpiryExpired?: boolean;
}

function buildFields(
  passengerData: Omit<IdDocPassenger, 'fields'>,
  allReasons: readonly IdDocReasonCode[],
  provenance?: FieldProvenanceOptions
): IdDocPassengerFields {
  const isPrintedFallback = allReasons.includes('PRINTED_TEXT_FALLBACK');
  const printedSet = provenance?.printedMetaFields;

  const withProvenance = (
    key: keyof IdDocPassengerFields,
    base: readonly IdDocReasonCode[]
  ): readonly IdDocReasonCode[] => {
    const out = [...base];
    if (isPrintedFallback || printedSet?.has(key)) {
      out.push('PRINTED_TEXT_FALLBACK');
    }
    if (key === 'expiryDate' && provenance?.printedExpiryExpired) {
      out.push('MRZ_EXPIRED');
    }
    return uniqueReasons(out);
  };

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

  const issueReasons = allReasons.filter((r) => r === 'QR_FORMAT_UNKNOWN');

  const expiryReasons = allReasons.filter(
    (r) =>
      r === 'MRZ_EXPIRY_INVALID' ||
      r === 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED' ||
      r === 'MRZ_EXPIRED' ||
      r === 'MRZ_CHECK_DIGIT_FAILED' ||
      r === 'MRZ_OCR_REPAIRED'
  );

  return {
    fullName: makeField(
      passengerData.fullName,
      withProvenance('fullName', nameReasons)
    ),
    surname: makeField(
      passengerData.surname,
      withProvenance('surname', nameReasons)
    ),
    givenName: makeField(
      passengerData.givenName,
      withProvenance('givenName', nameReasons)
    ),
    gender: makeField(
      passengerData.gender,
      withProvenance('gender', genderReasons)
    ),
    passengerType: makeField(
      passengerData.passengerType,
      withProvenance('passengerType', typeReasons)
    ),
    birthday: makeField(
      passengerData.birthday,
      withProvenance('birthday', dobReasons)
    ),
    documentType: makeField(
      passengerData.documentType,
      withProvenance('documentType', docReasons)
    ),
    documentCode: makeField(
      passengerData.documentCode,
      withProvenance('documentCode', docReasons)
    ),
    nationality: makeField(
      passengerData.nationality,
      withProvenance('nationality', natReasons)
    ),
    issueDate: makeField(
      passengerData.issueDate,
      withProvenance('issueDate', issueReasons)
    ),
    issuePlace: makeField(
      passengerData.issuePlace,
      withProvenance('issuePlace', [])
    ),
    expiryDate: makeField(
      passengerData.expiryDate,
      withProvenance('expiryDate', expiryReasons)
    ),
    placeOfOrigin: makeField(
      passengerData.placeOfOrigin,
      withProvenance('placeOfOrigin', [])
    ),
  };
}

function buildPassengerFromQrAndMrz(
  qr: ParsedCccdQr | null,
  mrz: ParsedMrz | null,
  rawPrintedMeta: PrintedCardMetadata,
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
  // The missing-sex reason stays, so a gender taken from the number is still `review`.
  const gender =
    qr?.gender ??
    mrz?.gender ??
    (documentType === 'CCCD' ? genderFromCccd(documentCode) : undefined);
  const issuingCountry = mrz?.issuingCountry;

  const printedMeta = sanitizePrintedDates(rawPrintedMeta, birthday, todayIso);
  const printedMetaFields = new Set<keyof IdDocPassengerFields>();

  const verifiedNat = qr ? qr.nationality : mrz!.nationality;
  const nationality = verifiedNat ?? printedMeta.nationality;
  if (!verifiedNat && printedMeta.nationality) {
    printedMetaFields.add('nationality');
  }

  const verifiedIssueDate = qr?.issueDate;
  const issueDate = verifiedIssueDate ?? printedMeta.issueDate;
  if (!verifiedIssueDate && printedMeta.issueDate) {
    printedMetaFields.add('issueDate');
  }

  const issuePlace = printedMeta.issuePlace;
  if (issuePlace) {
    printedMetaFields.add('issuePlace');
  }

  // Never expose an unverified expiry date when MRZ check digit failed.
  const verifiedExpiry =
    mrz && !mrz.checkDigitFailed ? mrz.expiryDate : undefined;
  const allowPrintedExpiry = !mrz?.checkDigitFailed;
  const expiryDate =
    verifiedExpiry ?? (allowPrintedExpiry ? printedMeta.expiryDate : undefined);
  let printedExpiryExpired = false;
  if (!verifiedExpiry && expiryDate) {
    printedMetaFields.add('expiryDate');
    if (expiryDate < flightDateIso) {
      printedExpiryExpired = true;
    }
  }

  const placeOfOrigin = printedMeta.placeOfOrigin;
  if (placeOfOrigin) {
    printedMetaFields.add('placeOfOrigin');
  }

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
    ...(issueDate !== undefined ? { issueDate } : {}),
    ...(issuePlace !== undefined ? { issuePlace } : {}),
    ...(expiryDate !== undefined ? { expiryDate } : {}),
    ...(placeOfOrigin !== undefined ? { placeOfOrigin } : {}),
  };

  // Document-level `status` reflects verified identity (QR/MRZ); any optional
  // fields enriched from unverified printed OCR carry field-level `status: 'review'`.
  const fields = buildFields(passengerData, finalReasons, {
    printedMetaFields,
    printedExpiryExpired,
  });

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

function buildPassengerFromPrinted(
  printed: ParsedPrintedVietnameseId,
  flightDateIso: string,
  todayIso: string,
  extraReasons: readonly IdDocReasonCode[]
): DocumentResult {
  const sanitizedDates = sanitizePrintedDates(
    {
      issueDate: printed.issueDate,
      expiryDate: printed.expiryDate,
    },
    printed.birthday,
    todayIso
  );

  let passengerType: 'ADT' | 'CHD' | 'INF' | undefined;
  const extraTypeReasons: IdDocReasonCode[] = [];
  if (printed.birthday) {
    const inferred = inferPassengerType(
      printed.birthday,
      flightDateIso,
      todayIso
    );
    if (inferred === 'OUT_OF_RANGE') {
      extraTypeReasons.push('DOB_OUT_OF_RANGE');
    } else if (inferred) {
      passengerType = inferred;
    }
  }

  const printedExpiryExpired =
    sanitizedDates.expiryDate !== undefined &&
    sanitizedDates.expiryDate < flightDateIso;

  const finalReasons = uniqueReasons([
    ...extraReasons,
    ...printed.reasons,
    ...extraTypeReasons,
    ...(printedExpiryExpired ? (['MRZ_EXPIRED'] as const) : []),
  ]);

  const gender = printed.gender ?? genderFromCccd(printed.documentCode);

  const passengerData: Omit<IdDocPassenger, 'fields'> = {
    fullName: printed.fullName,
    ...(printed.surname !== undefined ? { surname: printed.surname } : {}),
    ...(printed.givenName !== undefined
      ? { givenName: printed.givenName }
      : {}),
    originalFullName: printed.originalFullName,
    ...(gender !== undefined ? { gender } : {}),
    ...(passengerType !== undefined ? { passengerType } : {}),
    ...(printed.birthday !== undefined ? { birthday: printed.birthday } : {}),
    documentType: 'CCCD',
    documentCode: printed.documentCode,
    ...(printed.nationality !== undefined
      ? { nationality: printed.nationality }
      : {}),
    ...(sanitizedDates.issueDate !== undefined
      ? { issueDate: sanitizedDates.issueDate }
      : {}),
    ...(printed.issuePlace !== undefined
      ? { issuePlace: printed.issuePlace }
      : {}),
    ...(sanitizedDates.expiryDate !== undefined
      ? { expiryDate: sanitizedDates.expiryDate }
      : {}),
    ...(printed.placeOfOrigin !== undefined
      ? { placeOfOrigin: printed.placeOfOrigin }
      : {}),
  };

  return {
    status: 'review',
    source: 'ocr-text',
    passenger: {
      ...passengerData,
      fields: buildFields(passengerData, finalReasons, {
        printedExpiryExpired,
      }),
    },
    reasons: finalReasons,
  };
}

/**
 * Copies missing optional metadata values AND their exact `IdDocField` status
 * from `donor` onto `winner` so unverified `review` values can never be silently
 * promoted to `accepted`.
 */
function mergeMissingMetadata(
  winner: DocumentResult,
  donor: DocumentResult,
  options: {
    allowExpiry: boolean;
    extraIndices: readonly number[];
    overrideIndices?: readonly number[];
    overrideReasons?: readonly IdDocReasonCode[];
  }
): DocumentResult {
  const wp = winner.passenger!;
  const dp = donor.passenger!;
  const mergedData: Record<string, unknown> = { ...wp };
  const updatedFields: Partial<Record<keyof IdDocPassengerFields, unknown>> =
    {};
  const keys: OptionalMetaKey[] = [
    'issueDate',
    'issuePlace',
    'expiryDate',
    'placeOfOrigin',
  ];

  for (const key of keys) {
    if (key === 'expiryDate' && !options.allowExpiry) {
      continue;
    }
    if (wp[key] === undefined && dp[key] !== undefined) {
      mergedData[key] = dp[key];
      updatedFields[key] = dp.fields[key];
    }
  }
  if (!wp.issuingCountry && dp.issuingCountry) {
    mergedData.issuingCountry = dp.issuingCountry;
  }
  if (!wp.nationality && dp.nationality) {
    mergedData.nationality = dp.nationality;
    updatedFields.nationality = dp.fields.nationality;
  }

  const typedMerged = mergedData as Omit<IdDocPassenger, 'fields'>;
  const reasons = options.overrideReasons ?? winner.reasons;
  const rebuiltFields = options.overrideReasons
    ? buildFields(typedMerged, reasons)
    : { ...wp.fields };

  // Always preserve the winner's original field statuses when not rebuilding,
  // and overlay donor fields verbatim for newly donated keys.
  const finalFieldsMap: Record<string, unknown> = {
    ...(options.overrideReasons ? rebuiltFields : wp.fields),
    ...updatedFields,
  };

  // When rebuilding due to conflict/override reasons, ensure donated unverified
  // fields keep their donor `review` status AND any winner field that already
  // carried `PRINTED_TEXT_FALLBACK` never silently promotes to `accepted`.
  for (const key of keys) {
    if (key in updatedFields) {
      finalFieldsMap[key] = updatedFields[key];
    } else if (wp[key] !== undefined) {
      const prevField = wp.fields[key];
      if (
        !options.overrideReasons ||
        prevField.reasons.includes('PRINTED_TEXT_FALLBACK')
      ) {
        finalFieldsMap[key] = prevField;
      }
    }
  }

  const mergedIndices = options.overrideIndices ?? [
    ...(winner.sourceIndices ?? []),
    ...options.extraIndices,
  ];

  return {
    ...winner,
    status: hasReviewReason(reasons) ? 'review' : 'accepted',
    passenger: {
      ...typedMerged,
      fields: finalFieldsMap as unknown as IdDocPassengerFields,
    },
    reasons,
    ...(mergedIndices.length > 0 ? { sourceIndices: mergedIndices } : {}),
  };
}

function passengerDedupeKey(p: IdDocPassenger): string {
  if (p.documentType === 'CCCD') {
    // Key CCCDs strictly on document code so an OCR nationality typo never splits one card.
    return `CCCD|${p.documentCode}`;
  }
  return `${p.documentType}|${p.issuingCountry ?? p.nationality ?? ''}|${p.documentCode}`;
}

/**
 * Pure-TS, zero-model identity document parser for:
 * - Vietnamese CCCD chip (2021) QR
 * - Vietnamese Thẻ Căn cước (2024) QR (`>= 7` fields)
 * - ICAO 9303 MRZ TD1 (back of VN CCCD) & TD3 (passports)
 * - Printed-text fallback (`ocr-text`, always `review`) when QR/MRZ fail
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

  const printedMeta =
    textLines.length > 0 ? extractPrintedCardMetadata(textLines) : {};

  if (!parsedQr && !parsedMrz) {
    if (detectLegacyCmnd(textLines)) {
      return {
        status: 'rejected',
        reasons: ['CMND_NO_LONGER_VALID'],
      };
    }
    const printedFallback =
      textLines.length > 0 ? parsePrintedVietnameseId(textLines) : null;
    if (printedFallback) {
      return buildPassengerFromPrinted(
        printedFallback,
        flightDateIso,
        todayIso,
        extraReasons
      );
    }
    const backMeta =
      textLines.length > 0
        ? parsePrintedVietnameseBackMetadata(textLines)
        : null;
    if (backMeta) {
      const sanitizedDates = sanitizePrintedDates(
        { issueDate: backMeta.issueDate, expiryDate: backMeta.expiryDate },
        undefined,
        todayIso
      );
      const reasons = uniqueReasons([...extraReasons, 'PRINTED_TEXT_FALLBACK']);
      const metaData: Omit<IdDocPassenger, 'fields'> = {
        ...(backMeta.nationality !== undefined
          ? { nationality: backMeta.nationality }
          : {}),
        ...(sanitizedDates.issueDate !== undefined
          ? { issueDate: sanitizedDates.issueDate }
          : {}),
        ...(backMeta.issuePlace !== undefined
          ? { issuePlace: backMeta.issuePlace }
          : {}),
        ...(sanitizedDates.expiryDate !== undefined
          ? { expiryDate: sanitizedDates.expiryDate }
          : {}),
        ...(backMeta.placeOfOrigin !== undefined
          ? { placeOfOrigin: backMeta.placeOfOrigin }
          : {}),
      };
      return {
        status: 'review',
        source: 'ocr-text',
        passenger: {
          ...metaData,
          fields: buildFields(metaData, reasons),
        },
        reasons,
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
    printedMeta,
    flightDateIso,
    todayIso,
    extraReasons
  );
}

/**
 * Deduplicates multi-image scan results (e.g., front + back of the same CCCD).
 *
 * - Preserves each field's original trust status (`accepted` vs `review`) when
 *   borrowing optional metadata (`issueDate`, `issuePlace`, `expiryDate`, `placeOfOrigin`).
 * - Merges verified `expiryDate` / `issuingCountry` from back MRZ onto front QR.
 * - Verified sources (`qr`/`mrz-*`) beat `ocr-text` without poisoning `accepted`.
 * - Unkeyed back-side metadata merges ONLY when the entire batch consists of
 *   EXACTLY 1 identified `CCCD` (without MRZ back) + 1 back-metadata result and
 *   0 rejected/other photos.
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
    const key = passengerDedupeKey(p);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, res);
      continue;
    }

    const p1 = existing.passenger!;
    const p2 = p;
    const eSrc = existing.source;
    const rSrc = res.source;

    const isQrMrzPair =
      (eSrc === 'qr' && rSrc?.startsWith('mrz')) ||
      (rSrc === 'qr' && eSrc?.startsWith('mrz'));

    if (isQrMrzPair) {
      const qrRes = eSrc === 'qr' ? existing : res;
      const mrzRes = eSrc === 'qr' ? res : existing;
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

      byKey.set(
        key,
        mergeMissingMetadata(qrRes, mrzRes, {
          allowExpiry: !mrzCheckFailed,
          extraIndices: mrzRes.sourceIndices ?? [],
          overrideIndices: [
            ...(existing.sourceIndices ?? []),
            ...(res.sourceIndices ?? []),
          ],
          overrideReasons: mergedReasons,
        })
      );
      continue;
    }

    const isVerifiedVsOcr =
      (eSrc === 'ocr-text' && rSrc !== 'ocr-text') ||
      (rSrc === 'ocr-text' && eSrc !== 'ocr-text');

    if (isVerifiedVsOcr) {
      const verified = eSrc === 'ocr-text' ? res : existing;
      const ocr = eSrc === 'ocr-text' ? existing : res;
      const vp = verified.passenger!;
      const op = ocr.passenger!;
      const mrzCheckFailed = verified.reasons.includes(
        'MRZ_CHECK_DIGIT_FAILED'
      );
      const idFactsConflict =
        (vp.birthday && op.birthday && vp.birthday !== op.birthday) ||
        (vp.gender && op.gender && vp.gender !== op.gender);

      // Real-world iPhone/Vision fix: when MRZ line 3 misreads `<` chevrons as `K`
      // (`NGO<<MINH<HAI` -> `NGOK MINHKHAI`) while id/DOB/sex all match the front
      // printed card, prefer the clean printed name (still flagged `review`).
      const useOcrNameRepair =
        Boolean(verified.source?.startsWith('mrz')) &&
        !idFactsConflict &&
        vp.fullName !== undefined &&
        op.fullName !== undefined &&
        vp.fullName !== op.fullName &&
        isMrzChevronNoiseMatch(vp.fullName, op.fullName);

      const nameConflict =
        !useOcrNameRepair &&
        Boolean(vp.fullName && op.fullName && vp.fullName !== op.fullName);
      const conflict = idFactsConflict || nameConflict;

      // Preserve verified status unless the printed card contradicts core identity.
      const mergedReasons = conflict
        ? uniqueReasons([...verified.reasons, 'QR_MRZ_MISMATCH'])
        : useOcrNameRepair
          ? uniqueReasons([...verified.reasons, 'PRINTED_TEXT_FALLBACK'])
          : verified.reasons;

      let merged = mergeMissingMetadata(verified, ocr, {
        allowExpiry: !mrzCheckFailed,
        extraIndices: ocr.sourceIndices ?? [],
        overrideIndices: [
          ...(existing.sourceIndices ?? []),
          ...(res.sourceIndices ?? []),
        ],
        ...(conflict ? { overrideReasons: mergedReasons } : {}),
      });

      if (useOcrNameRepair && merged.passenger) {
        const nameFieldReasons = uniqueReasons([
          'PRINTED_TEXT_FALLBACK',
          ...(verified.reasons.includes('MRZ_NAME_MALFORMED')
            ? (['MRZ_NAME_MALFORMED'] as const)
            : []),
        ]);
        const patchedPassenger: IdDocPassenger = {
          ...merged.passenger,
          fullName: op.fullName,
          ...(op.surname !== undefined ? { surname: op.surname } : {}),
          ...(op.givenName !== undefined ? { givenName: op.givenName } : {}),
          ...(op.originalFullName !== undefined
            ? { originalFullName: op.originalFullName }
            : {}),
          fields: {
            ...merged.passenger.fields,
            fullName: makeField(op.fullName, nameFieldReasons),
            surname: makeField(op.surname, nameFieldReasons),
            givenName: makeField(op.givenName, nameFieldReasons),
          },
        };
        merged = {
          ...merged,
          status: 'review',
          passenger: patchedPassenger,
          reasons: mergedReasons,
        };
      }

      byKey.set(key, merged);
      continue;
    }

    // Same-source duplicate (e.g. blurry passport #1 + sharp passport #2).
    const preferNew =
      existing.status !== 'accepted' && res.status === 'accepted';
    const winner = preferNew ? res : existing;
    const loser = preferNew ? existing : res;
    const conflict =
      (p1.birthday && p2.birthday && p1.birthday !== p2.birthday) ||
      (p1.gender && p2.gender && p1.gender !== p2.gender) ||
      (p1.fullName && p2.fullName && p1.fullName !== p2.fullName);

    const mergedReasons = uniqueReasons([
      ...winner.reasons,
      ...(conflict ? (['QR_MRZ_MISMATCH'] as const) : []),
    ]);

    byKey.set(
      key,
      mergeMissingMetadata(winner, loser, {
        allowExpiry: !winner.reasons.includes('MRZ_CHECK_DIGIT_FAILED'),
        extraIndices: loser.sourceIndices ?? [],
        ...(conflict ? { overrideReasons: mergedReasons } : {}),
      })
    );
  }

  // Strict unkeyed back-side merge: ONLY when the entire input batch is literally
  // 2 photos — 1 identified CCCD (without MRZ back already merged) + 1 back-side
  // metadata result, and 0 rejected/unreadable other cards.
  if (results.length === 2 && byKey.size === 1 && unkeyed.length === 1) {
    const onlyEntry = byKey.entries().next().value;
    const extra = unkeyed[0]!;
    const ep = extra.passenger;
    const isBackMeta =
      extra.source === 'ocr-text' &&
      ep !== undefined &&
      !ep.documentCode &&
      Boolean(
        ep.issueDate || ep.issuePlace || ep.expiryDate || ep.placeOfOrigin
      );

    if (onlyEntry && isBackMeta) {
      const [onlyKey, onlyRes] = onlyEntry;
      const op = onlyRes.passenger!;
      const canReceiveBack =
        op.documentType === 'CCCD' &&
        onlyRes.source !== 'mrz-td1' &&
        !op.issuePlace &&
        !onlyRes.reasons.includes('MRZ_CHECK_DIGIT_FAILED');

      if (canReceiveBack) {
        const merged = mergeMissingMetadata(onlyRes, extra, {
          allowExpiry: true,
          extraIndices: extra.sourceIndices ?? [],
        });
        byKey.set(onlyKey, merged);
        return [...byKey.values()];
      }
    }
  }

  return [...byKey.values(), ...unkeyed];
}
