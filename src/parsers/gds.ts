/**
 * Deterministic GDS / PNR parser (Amadeus / Sabre / Galileo).
 * Handles:
 *  - `1.1SURNAME/GIVEN MR` / `1.1NGUYEN/VAN ANMR`
 *  - `NM1SURNAME/GIVEN MR` / `NM1NGUYEN/VAN AN(INF/MINH/15NOV25)`
 *  - `1NGUYEN/VAN AN MR`
 *  - `SSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN`
 * Never emits phantom passengers for SRDOCS/SSR lines — attaches document/DOB/gender to matching passenger!
 */

import { cleanNameAscii } from '../normalize.ts';
import { isValidCivilDate, formatCivilDate } from '../detect/dob.ts';
import { MONTH_MAP } from '../lexicon.ts';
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
} from '../types.ts';
import { inferPaxTypeFromDob } from '../validate.ts';

interface GdsDraft {
  fullName: string;
  surname?: string;
  givenName?: string;
  gender?: GenderCode;
  paxType?: PaxTypeCode;
  legacyAmbiguousChild?: boolean;
  dob?: string;
  dobReasons: ReasonCode[];
  docType?: DocTypeCode;
  docCode?: string;
  docReasons: ReasonCode[];
  span: Span;
  gluedTitle?: boolean;
}

const GDS_TITLES: readonly { token: string; gender?: GenderCode; paxType?: PaxTypeCode; legacyChild?: boolean }[] = [
  { token: 'MSTR', gender: 'M', paxType: 'CHD', legacyChild: true },
  { token: 'MISS', gender: 'F', paxType: 'CHD', legacyChild: true },
  { token: 'MRS', gender: 'F', paxType: 'ADT' },
  { token: 'MR', gender: 'M', paxType: 'ADT' },
  { token: 'MS', gender: 'F', paxType: 'ADT' },
  { token: 'ADT', paxType: 'ADT' },
  { token: 'CHD', paxType: 'CHD' },
  { token: 'INF', paxType: 'INF' },
];

function parseGdsDate(s: string, refYear: number): { iso?: string; twoDigit?: boolean } {
  const m = s.toUpperCase().match(/^(\d{1,2})([A-Z]{3})(\d{2,4})$/);
  if (!m) return {};
  const mo = MONTH_MAP[m[2].toLowerCase()];
  if (!mo) return {};
  const d = Number(m[1]);
  let y = Number(m[3]);
  const twoDigit = m[3].length === 2;
  if (twoDigit) {
    const century = Math.floor(refYear / 100) * 100;
    y = century + y > refYear ? century - 100 + y : century + y;
  }
  if (!isValidCivilDate(y, mo, d)) return {};
  return { iso: formatCivilDate(y, mo, d), twoDigit };
}

function stripTrailingTitle(givenRaw: string): {
  given: string;
  gender?: GenderCode;
  paxType?: PaxTypeCode;
  legacyChild?: boolean;
  glued?: boolean;
} {
  let g = givenRaw.trim();
  // Remove trailing DOB like " 15MAR1995" handled elsewhere
  // Check standalone trailing title word first
  const words = g.split(/\s+/);
  if (words.length >= 2) {
    const last = words[words.length - 1].toUpperCase().replace(/\.$/, '');
    const hit = GDS_TITLES.find(t => t.token === last);
    if (hit) {
      return {
        given: words.slice(0, -1).join(' '),
        gender: hit.gender,
        paxType: hit.paxType,
        legacyChild: hit.legacyChild,
      };
    }
  }
  // Check glued title suffix (e.g. "VAN ANMR", "THI BINHMS")
  const upper = g.toUpperCase();
  for (const t of GDS_TITLES) {
    if (['MSTR', 'MISS', 'MRS', 'MR', 'MS'].includes(t.token) && upper.endsWith(t.token) && upper.length - t.token.length >= 2) {
      return {
        given: g.slice(0, g.length - t.token.length).trim(),
        gender: t.gender,
        paxType: t.paxType,
        legacyChild: t.legacyChild,
        glued: true,
      };
    }
  }
  return { given: g };
}

function missingField<T>(): FieldResult<T> {
  return { status: 'missing', reasons: [] };
}

function makeField<T>(
  value: T,
  status: 'accepted' | 'review',
  source: 'rule' | 'derived',
  reasons: readonly ReasonCode[],
  span: Span,
): FieldResult<T> {
  return {
    status,
    value,
    source,
    confidence: status === 'accepted' ? 0.98 : 0.68,
    span,
    reasons: [...new Set(reasons)],
  };
}

function draftToResult(d: GdsDraft, flightDateIso: string, todayIso: string): PassengerResult {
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

  const nameReasons: ReasonCode[] = d.gluedTitle ? ['GLUED_TITLE'] : [];
  const nameStatus = d.gluedTitle ? 'review' : 'accepted';
  fields.fullName = makeField(d.fullName, nameStatus, 'rule', nameReasons, d.span);
  if (d.surname) fields.surname = makeField(d.surname, nameStatus, 'rule', nameReasons, d.span);
  if (d.givenName) fields.givenName = makeField(d.givenName, nameStatus, 'rule', nameReasons, d.span);

  if (d.gender) {
    fields.gender = makeField(d.gender, 'accepted', 'rule', [], d.span);
  }
  if (d.dob) {
    fields.birthday = makeField(d.dob, d.dobReasons.length ? 'review' : 'accepted', 'rule', d.dobReasons, d.span);
  }
  if (d.docType && d.docCode) {
    const st = d.docReasons.length ? 'review' : 'accepted';
    fields.documentType = makeField(d.docType, st, 'rule', d.docReasons, d.span);
    fields.documentCode = makeField(d.docCode, st, 'rule', d.docReasons, d.span);
  }

  const ageType = d.dob ? inferPaxTypeFromDob(d.dob, flightDateIso, todayIso) : null;
  if (ageType && ageType !== 'OUT_OF_RANGE') {
    const mismatch =
      d.paxType &&
      d.paxType !== ageType &&
      !(d.legacyAmbiguousChild && (ageType === 'CHD' || ageType === 'INF'));
    fields.type = makeField(
      ageType,
      mismatch || d.dobReasons.length ? 'review' : 'accepted',
      'derived',
      mismatch ? ['PAX_TYPE_AGE_MISMATCH'] : d.dobReasons,
      d.span,
    );
  } else if (d.paxType) {
    fields.type = makeField(
      d.paxType,
      d.legacyAmbiguousChild ? 'review' : 'accepted',
      'rule',
      d.legacyAmbiguousChild ? ['CHD_OR_INF_AMBIGUOUS'] : [],
      d.span,
    );
  }

  const data: PassengerData = {};
  const warnings = new Set<ReasonCode>();
  let needsReview = false;
  for (const k of Object.keys(fields) as (keyof PassengerFields)[]) {
    const f = fields[k];
    for (const r of f.reasons) warnings.add(r);
    if (f.status === 'review') needsReview = true;
    else if (f.status === 'accepted' && f.value !== undefined) {
      (data as Record<string, unknown>)[k] = f.value;
    }
  }

  return {
    fields,
    data,
    needsReview,
    sourceSpan: d.span,
    warnings: [...warnings],
  };
}

/**
 * Returns parsed GDS passengers if the input contains GDS passenger records (`NM1`, `1.1`, `SSR DOCS`, `SR DOCS`).
 * Returns `null` if the input does not match GDS format.
 */
export interface GdsParseOutput {
  passengers: PassengerResult[];
  leftoverLines: string[];
}

export function tryParseGds(
  raw: string,
  flightDateIso: string,
  todayIso: string,
): GdsParseOutput | null {
  const lines = raw.split(/\r?\n/);
  const gdsLineRe = /^\s*(?:NM\d+|1\.\d+|\d+\.)\s*([A-Za-zÀ-ỹ' -]+\/[A-Za-zÀ-ỹ'0-9 ()-]+)\s*$/u;
  const ssrRe = /^\s*(?:SSR|SR)\s*DOCS\b/i;

  let gdsCount = 0;
  for (const l of lines) {
    if (gdsLineRe.test(l) || ssrRe.test(l)) gdsCount++;
  }
  if (gdsCount === 0) return null;

  const refYear = Number(todayIso.slice(0, 4)) || 2026;
  const drafts: GdsDraft[] = [];
  const leftoverLines: string[] = [];
  let cursor = 0;

  for (const rawLine of lines) {
    const lineStart = raw.indexOf(rawLine, cursor);
    const lineEnd = lineStart + rawLine.length;
    cursor = lineEnd + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 1. SSR DOCS / SR DOCS line: P/VNM/C1234567/VNM/15MAR95/M/15MAR30/SURNAME/GIVEN
    if (ssrRe.test(trimmed)) {
      const mDoc = trimmed.match(/\b([PI])\/[A-Z]{2,3}\/([A-Z0-9]+)\/[A-Z]{2,3}\/(\d{2}[A-Z]{3}\d{2,4})\/([MF]I?)\/(\d{2}[A-Z]{3}\d{2,4})\/([^/]+)\/([^\s/]+(?:\s+[^\s/]+)*)/i);
      if (mDoc) {
        const docType: DocTypeCode = mDoc[1].toUpperCase() === 'I' ? 'CCCD' : 'PASSPORT';
        const docCode = mDoc[2].toUpperCase();
        const dobParsed = parseGdsDate(mDoc[3], refYear);
        const isFutureDob = !!dobParsed.iso && dobParsed.iso > todayIso;
        const gRaw = mDoc[4].toUpperCase();
        const gender: GenderCode = gRaw.startsWith('F') ? 'F' : 'M';
        const isInf = gRaw.endsWith('I');
        const sur = cleanNameAscii(mDoc[6]);
        const giv = cleanNameAscii(mDoc[7]);
        const fullName = `${sur} ${giv}`.trim();

        // Match an existing passenger with same name who does NOT yet have a document (prevents overwriting!)
        const target = drafts.find(d => d.fullName === fullName && !d.docCode);
        const dobReasons: ReasonCode[] = [];
        if (dobParsed.twoDigit) dobReasons.push('TWO_DIGIT_YEAR');
        if (isFutureDob) dobReasons.push('DOB_OUT_OF_RANGE');
        if (target) {
          target.docType = docType;
          target.docCode = docCode;
          if (dobParsed.iso) {
            target.dob = dobParsed.iso;
            target.dobReasons.push(...dobReasons);
          }
          if (!target.gender) target.gender = gender;
          if (isInf) target.paxType = 'INF';
        } else {
          drafts.push({
            fullName,
            surname: sur,
            givenName: giv,
            gender,
            paxType: isInf ? 'INF' : undefined,
            dob: dobParsed.iso,
            dobReasons,
            docType,
            docCode,
            docReasons: [],
            span: [lineStart, lineEnd],
          });
        }
      }
      continue;
    }

    // 2. GDS name line (`NM1NGUYEN/VAN AN MR(INF/MINH/15NOV25)` or `1.1TRAN/THI BINHMS 15MAR1995`)
    const mName = trimmed.match(/^(?:NM\d+|\d+\.\d+|\d+\.)\s*([^(\r\n]+)(?:\(([^)]+)\))?/i);
    if (!mName) {
      // Preserve non-GDS lines so mixed inputs (`NM1...` + normal line) never drop passengers!
      leftoverLines.push(rawLine);
      continue;
    }
    const body = mName[1].trim();
    const paren = mName[2]?.trim();
    if (!body.includes('/')) {
      leftoverLines.push(rawLine);
      continue;
    }

    const slashParts = body.split('/');
    const surname = cleanNameAscii(slashParts[0]);
    let rest = slashParts.slice(1).join(' ').trim();

    // Extract optional trailing DOB inside body
    let dobIso: string | undefined;
    const dobReasons: ReasonCode[] = [];
    const mDob = rest.match(/\b(\d{1,2}[A-Z]{3}\d{2,4})\b/i);
    if (mDob) {
      const pd = parseGdsDate(mDob[1], refYear);
      if (pd.iso) {
        dobIso = pd.iso;
        if (pd.twoDigit) dobReasons.push('TWO_DIGIT_YEAR');
      }
      rest = rest.replace(mDob[0], '').trim();
    }

    // Extract optional trailing passport/CCCD inside body
    let docType: DocTypeCode | undefined;
    let docCode: string | undefined;
    const mCccd = rest.match(/\b(\d{12})\b/);
    if (mCccd) {
      docType = 'CCCD';
      docCode = mCccd[1];
      rest = rest.replace(mCccd[0], '').trim();
    }

    const tInfo = stripTrailingTitle(rest);
    const givenName = cleanNameAscii(tInfo.given);
    const fullName = `${surname} ${givenName}`.trim();
    if (!fullName) continue;

    drafts.push({
      fullName,
      surname,
      givenName,
      gender: tInfo.gender,
      paxType: tInfo.paxType,
      legacyAmbiguousChild: tInfo.legacyChild,
      dob: dobIso,
      dobReasons,
      docType,
      docCode,
      docReasons: [],
      gluedTitle: tInfo.glued,
      span: [lineStart, lineEnd],
    });

    // Optional infant inside parentheses: `(INF/MINH/15NOV25)` or `(INF/NGUYEN/MINH/15NOV25)`
    if (paren && /^INF\//i.test(paren)) {
      const infParts = paren.split('/').map(s => s.trim()).filter(Boolean);
      let infDob: string | undefined;
      let infTwoDigit = false;
      const lastPart = infParts[infParts.length - 1];
      const pd = parseGdsDate(lastPart, refYear);
      if (pd.iso) {
        infDob = pd.iso;
        infTwoDigit = !!pd.twoDigit;
        infParts.pop();
      }
      const nameParts = infParts.slice(1); // drop INF
      let infSur = surname;
      let infGiv = '';
      if (nameParts.length >= 2) {
        infSur = cleanNameAscii(nameParts[0]);
        infGiv = cleanNameAscii(nameParts.slice(1).join(' '));
      } else if (nameParts.length === 1) {
        infGiv = cleanNameAscii(nameParts[0]);
      }
      const infFull = `${infSur} ${infGiv}`.trim();
      drafts.push({
        fullName: infFull,
        surname: infSur,
        givenName: infGiv,
        paxType: 'INF',
        dob: infDob,
        dobReasons: infTwoDigit ? ['TWO_DIGIT_YEAR'] : [],
        docReasons: [],
        span: [lineStart, lineEnd],
      });
    }
  }

  return drafts.length > 0
    ? { passengers: drafts.map(d => draftToResult(d, flightDateIso, todayIso)), leftoverLines }
    : null;
}
