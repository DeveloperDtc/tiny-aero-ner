/**
 * Business validator & FieldResult builder.
 * Matches exact LBA age rules from `src/features/flight/utils.ts:getMaxMinPassengerBirthday`:
 *  - ADT: [flightDate - 108y, flightDate - 12y]
 *  - CHD: [flightDate - 12y + 1d, flightDate - 2y]
 *  - INF: [flightDate - 2y + 1d, today - 7d]
 */

import { parseCivilDate } from './detect/dob.ts';
import type { RawPassengerGroup } from './segment.ts';
import type {
  DocTypeCode,
  FieldResult,
  GenderCode,
  PassengerData,
  PassengerFields,
  PassengerResult,
  PaxTypeCode,
  ReasonCode,
  Span,
} from './types.ts';

function addYearsUtc(base: { y: number; m: number; d: number }, years: number, extraDays = 0): number {
  const dt = new Date(Date.UTC(base.y + years, base.m - 1, base.d + extraDays));
  return dt.getTime();
}

function toUtcMs(iso: string): number | null {
  const p = parseCivilDate(iso);
  if (!p) return null;
  return Date.UTC(p.y, p.m - 1, p.d);
}

/** Infer passenger type from DOB relative to `flightDate` and `today` using LBA's exact bounds. */
export function inferPaxTypeFromDob(
  dobIso: string,
  flightDateIso: string,
  todayIso: string,
): PaxTypeCode | 'OUT_OF_RANGE' | null {
  const dobMs = toUtcMs(dobIso);
  const flt = parseCivilDate(flightDateIso);
  const tod = parseCivilDate(todayIso);
  if (dobMs === null || !flt || !tod) return null;

  const adtMin = addYearsUtc(flt, -108);
  const adtMax = addYearsUtc(flt, -12);
  if (dobMs >= adtMin && dobMs <= adtMax) return 'ADT';

  const chdMin = addYearsUtc(flt, -12, 1);
  const chdMax = addYearsUtc(flt, -2);
  if (dobMs >= chdMin && dobMs <= chdMax) return 'CHD';

  const infMin = addYearsUtc(flt, -2, 1);
  const infMax = addYearsUtc(tod, 0, -7);
  if (dobMs >= infMin && dobMs <= infMax) return 'INF';

  return 'OUT_OF_RANGE';
}

/** True when DOB sits within ±1 year of the 2y or 12y boundary and caller omitted `flightDate`. */
export function isFlightDateBoundaryRisk(dobIso: string, todayIso: string): boolean {
  const dobMs = toUtcMs(dobIso);
  const tod = parseCivilDate(todayIso);
  if (dobMs === null || !tod) return false;
  const b2Lo = addYearsUtc(tod, -3);
  const b2Hi = addYearsUtc(tod, -1);
  const b12Lo = addYearsUtc(tod, -13);
  const b12Hi = addYearsUtc(tod, -11);
  return (dobMs >= b2Lo && dobMs <= b2Hi) || (dobMs >= b12Lo && dobMs <= b12Hi);
}

/**
 * True when EVERY calendar day in `cccdBirthYear` maps to the exact same `ageType`
 * (e.g. `1989` vs `2000` are both unambiguously `ADT` on `2026-06-15`).
 */
function cccdYearMatchesAgeType(
  cccdBirthYear: number | undefined,
  ageType: PaxTypeCode,
  flightDateIso: string,
  todayIso: string,
): boolean {
  if (!cccdBirthYear) return false;
  const lo = inferPaxTypeFromDob(`${cccdBirthYear}-01-01`, flightDateIso, todayIso);
  const hi = inferPaxTypeFromDob(`${cccdBirthYear}-12-31`, flightDateIso, todayIso);
  return lo === ageType && hi === ageType;
}

function missingField<T>(): FieldResult<T> {
  return { status: 'missing', reasons: [] };
}

function makeField<T>(
  value: T,
  status: 'accepted' | 'review',
  source: 'rule' | 'crf' | 'cccd' | 'derived',
  confidence: number,
  reasons: readonly ReasonCode[],
  span?: Span,
  alternatives?: readonly T[],
): FieldResult<T> {
  return {
    status,
    value,
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
    ...(span ? { span } : {}),
    source,
    confidence,
    reasons: [...new Set(reasons)],
  };
}

export function validateAndBuildPassenger(
  group: RawPassengerGroup,
  flightDateIso: string,
  todayIso: string,
  flightDateDefaulted = false,
): PassengerResult {
  const groupReasons = [...new Set(group.reasons)];
  const isColumnPaste = groupReasons.includes('COLUMN_PASTE_REVIEW');
  const isAssignAmb = groupReasons.includes('ASSIGNMENT_AMBIGUOUS');

  const fields: PassengerFields = {
    fullName: missingField<string>(),
    surname: missingField<string>(),
    givenName: missingField<string>(),
    gender: missingField<GenderCode>(),
    type: missingField<PaxTypeCode>(),
    birthday: missingField<string>(),
    documentType: missingField<DocTypeCode>(),
    documentCode: missingField<string>(),
  };

  let minOffset = Number.MAX_SAFE_INTEGER;
  let maxOffset = 0;
  const expandSpan = (sp?: Span): void => {
    if (!sp) return;
    if (sp[0] < minOffset) minOffset = sp[0];
    if (sp[1] > maxOffset) maxOffset = sp[1];
  };

  // --- 1. Name ---
  if (group.name) {
    const n = group.name;
    expandSpan(n.span);
    const nReasons: ReasonCode[] = [...n.reasons];
    if (isColumnPaste) nReasons.push('COLUMN_PASTE_REVIEW');
    const nStatus: 'accepted' | 'review' =
      nReasons.includes('SINGLE_WORD_NAME') ||
      nReasons.includes('GLUED_TITLE') ||
      nReasons.includes('LOW_CONFIDENCE') ||
      nReasons.includes('COLUMN_PASTE_REVIEW')
        ? 'review'
        : 'accepted';
    fields.fullName = makeField(n.fullName, nStatus, n.source ?? 'rule', n.confidence, nReasons, n.span);
    if (n.surname) {
      fields.surname = makeField(n.surname, nStatus, n.source ?? 'rule', n.confidence, nReasons, n.span);
    }
    if (n.givenName) {
      fields.givenName = makeField(n.givenName, nStatus, n.source ?? 'rule', n.confidence, nReasons, n.span);
    }
  }

  // --- 2. DOB ---
  let resolvedDob: string | undefined;
  if (group.dob) {
    const d = group.dob;
    expandSpan(d.span);
    const dReasons: ReasonCode[] = [...d.reasons];
    if (isColumnPaste) dReasons.push('COLUMN_PASTE_REVIEW');
    if (isAssignAmb) dReasons.push('ASSIGNMENT_AMBIGUOUS');

    if (d.isoDate) {
      resolvedDob = d.isoDate;
      const dStatus: 'accepted' | 'review' = dReasons.length > 0 ? 'review' : 'accepted';
      fields.birthday = makeField(d.isoDate, dStatus, 'rule', d.confidence, dReasons, d.span);
    } else if (dReasons.includes('INCOMPLETE_DOB_YEAR_ONLY')) {
      // Never hallucinate Jan 1 for year-only DOB; keep missing and add warning.
      groupReasons.push('INCOMPLETE_DOB_YEAR_ONLY');
    }
  }

  // --- 3. Titles -> Gender & PaxType ---
  let titleGender: GenderCode | undefined;
  let titleGenderSpan: Span | undefined;
  let titleGenderReasons: ReasonCode[] = [];
  let titleGenderConf = 0;

  let titleType: PaxTypeCode | undefined;
  let titleTypeSpan: Span | undefined;
  let titleTypeReasons: ReasonCode[] = [];
  let titleTypeConf = 0;
  let hasLegacyAmbiguousChild = false;

  for (const t of group.titles) {
    expandSpan(t.span);
    if (t.gender && !titleGender) {
      titleGender = t.gender;
      titleGenderSpan = t.span;
      titleGenderReasons = [...t.reasons];
      titleGenderConf = t.confidence;
    }
    if (t.paxType && !titleType) {
      titleType = t.paxType;
      titleTypeSpan = t.span;
      titleTypeReasons = [...t.reasons];
      titleTypeConf = t.confidence;
      hasLegacyAmbiguousChild = t.isLegacyAmbiguousChild;
    }
  }

  // --- 4. Document + CCCD cross-checks ---
  let cccdGenderSuggestion: GenderCode | undefined;
  let cccdBirthYear: number | undefined;
  let docSpan: Span | undefined;

  if (group.doc && group.doc.docType && group.doc.code) {
    const doc = group.doc;
    docSpan = doc.span;
    expandSpan(doc.span);
    cccdGenderSuggestion = doc.cccdCenturyGender;
    cccdBirthYear = doc.cccdBirthYear;

    const docReasons: ReasonCode[] = [...doc.reasons];
    if (isColumnPaste) docReasons.push('COLUMN_PASTE_REVIEW');
    if (isAssignAmb) docReasons.push('ASSIGNMENT_AMBIGUOUS');

    // Cross-validate CCCD birth year vs DOB -> flag BOTH document AND birthday as review!
    if (doc.docType === 'CCCD' && cccdBirthYear && resolvedDob) {
      const dobYear = Number(resolvedDob.slice(0, 4));
      if (dobYear !== cccdBirthYear) {
        docReasons.push('CCCD_DOB_MISMATCH');
        if (fields.birthday.status !== 'missing') {
          const bReasons: ReasonCode[] = [...new Set([...fields.birthday.reasons, 'CCCD_DOB_MISMATCH' as ReasonCode])];
          fields.birthday = makeField(
            resolvedDob,
            'review',
            fields.birthday.source ?? 'rule',
            Math.min(fields.birthday.confidence ?? 0.65, 0.65),
            bReasons,
            fields.birthday.span,
          );
        }
      }
    }

    // Cross-validate CCCD gender vs explicit title gender
    if (doc.docType === 'CCCD' && cccdGenderSuggestion && titleGender && titleGender !== cccdGenderSuggestion) {
      docReasons.push('CCCD_GENDER_MISMATCH');
    }

    const docStatus: 'accepted' | 'review' = docReasons.length > 0 ? 'review' : 'accepted';
    fields.documentType = makeField(doc.docType!, docStatus, 'rule', doc.confidence, docReasons, doc.span);
    fields.documentCode = makeField(
      doc.code!,
      docStatus,
      'rule',
      doc.confidence,
      docReasons,
      doc.span,
      doc.alternatives,
    );
  }

  // Finalize Gender field
  if (titleGender) {
    const gReasons: ReasonCode[] = [...titleGenderReasons];
    if (isColumnPaste) gReasons.push('COLUMN_PASTE_REVIEW');
    if (isAssignAmb) gReasons.push('ASSIGNMENT_AMBIGUOUS');
    if (cccdGenderSuggestion && cccdGenderSuggestion !== titleGender) {
      gReasons.push('CCCD_GENDER_MISMATCH');
    }
    const gStatus: 'accepted' | 'review' = gReasons.length > 0 ? 'review' : 'accepted';
    fields.gender = makeField(titleGender, gStatus, 'rule', titleGenderConf, gReasons, titleGenderSpan);
  } else if (cccdGenderSuggestion) {
    // ADR-010: the CCCD number encodes the gender, so it follows the status of the number itself.
    const docAccepted = fields.documentCode.status === 'accepted';
    fields.gender = makeField(
      cccdGenderSuggestion,
      docAccepted ? 'accepted' : 'review',
      'cccd',
      docAccepted ? (fields.documentCode.confidence ?? 0.7) : 0.7,
      docAccepted ? [] : ['CCCD_INFERRED_GENDER'],
      docSpan,
    );
  }

  // Finalize Passenger Type (priority: DOB+flightDate age bound > explicit title)
  const ageType = resolvedDob ? inferPaxTypeFromDob(resolvedDob, flightDateIso, todayIso) : null;
  // If caller omitted `flightDate`, warn when DOB sits within 1 year of the 2y or 12y age boundary!
  const missingFlightDateBoundaryRisk =
    flightDateDefaulted && resolvedDob && ageType && ageType !== 'OUT_OF_RANGE'
      ? isFlightDateBoundaryRisk(resolvedDob, todayIso)
      : false;
  if (ageType === 'OUT_OF_RANGE') {
    if (fields.birthday.status === 'accepted') {
      fields.birthday = makeField(
        resolvedDob!,
        'review',
        'rule',
        0.55,
        [...fields.birthday.reasons, 'DOB_OUT_OF_RANGE'],
        fields.birthday.span,
      );
    }
    if (titleType) {
      fields.type = makeField(
        titleType,
        'review',
        'rule',
        0.55,
        [...titleTypeReasons, 'DOB_OUT_OF_RANGE'],
        titleTypeSpan,
      );
    }
  } else if (ageType) {
    // If title says MSTR/MISS (`hasLegacyAmbiguousChild`) and DOB resolves to CHD or INF -> accepted cleanly!
    if (titleType && titleType !== ageType && !(hasLegacyAmbiguousChild && (ageType === 'CHD' || ageType === 'INF'))) {
      fields.type = makeField(
        ageType,
        'review',
        'derived',
        0.65,
        [...titleTypeReasons, 'PAX_TYPE_AGE_MISMATCH'],
        titleTypeSpan ?? fields.birthday.span,
        [titleType],
      );
    } else {
      const tReasons: ReasonCode[] = [];
      if (isColumnPaste) tReasons.push('COLUMN_PASTE_REVIEW');
      if (isAssignAmb) tReasons.push('ASSIGNMENT_AMBIGUOUS');
      if (missingFlightDateBoundaryRisk) tReasons.push('LOW_CONFIDENCE');
      if (fields.birthday.status === 'review') {
        const sameAgeType = cccdYearMatchesAgeType(cccdBirthYear, ageType, flightDateIso, todayIso);
        for (const r of fields.birthday.reasons) {
          if (r === 'CCCD_DOB_MISMATCH' && sameAgeType) continue;
          tReasons.push(r);
        }
      }
      fields.type = makeField(
        ageType,
        tReasons.length > 0 ? 'review' : 'accepted',
        'derived',
        tReasons.length > 0 ? 0.65 : 0.98,
        tReasons,
        titleTypeSpan ?? fields.birthday.span,
      );
    }
  } else if (titleType) {
    const tReasons: ReasonCode[] = [...titleTypeReasons];
    if (isAssignAmb) tReasons.push('ASSIGNMENT_AMBIGUOUS');
    if (hasLegacyAmbiguousChild) {
      tReasons.push('CHD_OR_INF_AMBIGUOUS');
      fields.type = makeField(
        titleType,
        'review',
        'rule',
        0.72,
        tReasons,
        titleTypeSpan,
        ['INF'],
      );
    } else {
      fields.type = makeField(
        titleType,
        tReasons.length > 0 ? 'review' : 'accepted',
        'rule',
        titleTypeConf,
        tReasons,
        titleTypeSpan,
      );
    }
  }

  // Build accepted-only `data` object
  const data: PassengerData = {};
  const allWarnings = new Set<ReasonCode>(groupReasons);
  let needsReview = groupReasons.length > 0;

  for (const key of Object.keys(fields) as (keyof PassengerFields)[]) {
    const f = fields[key];
    for (const r of f.reasons) allWarnings.add(r);
    if (f.status === 'review') {
      needsReview = true;
    } else if (f.status === 'accepted' && f.value !== undefined) {
      (data as Record<string, unknown>)[key] = f.value;
    }
  }

  return {
    fields,
    data,
    needsReview,
    sourceSpan: minOffset <= maxOffset ? [minOffset, maxOffset] : [0, 0],
    warnings: [...allWarnings],
  };
}
