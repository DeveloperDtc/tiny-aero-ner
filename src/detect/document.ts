/**
 * Non-destructive document, phone, flight-number, and PNR candidate detector.
 * Eliminates the two biggest legacy bugs:
 *  - Names starting with 'P' (PHUONG, PHUC, ...) are NEVER classified as Passport (requires digit).
 *  - Stray 2-7 digit numbers are NEVER classified as CCCD without an explicit document cue.
 */

import {
  AIRLINE_CODES,
  AIRPORT_CODES,
  DOC_LABEL_WORDS,
  isValidVnProvinceCode,
  PHONE_LABEL_WORDS,
} from '../lexicon.ts';
import type { Token } from '../tokenize.ts';
import type { DocTypeCode, GenderCode, ReasonCode, Span } from '../types.ts';

export interface DocumentCandidate {
  readonly kind: 'document' | 'phone' | 'flight' | 'pnr';
  readonly docType?: DocTypeCode;
  readonly code?: string;
  readonly alternatives?: readonly string[];
  readonly span: Span;
  readonly tokenStart: number;
  readonly tokenEnd: number; // exclusive
  readonly hasDocCue: boolean;
  readonly hasPassportCue: boolean;
  readonly hasIdCue: boolean;
  readonly cccdCenturyGender?: GenderCode;
  readonly cccdBirthYear?: number;
  readonly provinceValid?: boolean;
  readonly confidence: number;
  readonly reasons: readonly ReasonCode[];
}

const VN_MOBILE_RE = /^(?:0[35789]\d{8}|84[35789]\d{8})$/;
const VN_LANDLINE_RE = /^(?:02\d{9}|842\d{9})$/;

function getCueContext(tokens: readonly Token[], startIdx: number): {
  hasPassportCue: boolean;
  hasIdCue: boolean;
  hasPhoneCue: boolean;
} {
  let hasPassportCue = false;
  let hasIdCue = false;
  let hasPhoneCue = false;
  const minIdx = Math.max(0, startIdx - 4);
  const words: string[] = [];
  for (let k = startIdx - 1; k >= minIdx; k--) {
    const tk = tokens[k];
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') break;
    if (tk.kind === 'punct' && (tk.clean === ',' || tk.clean === ';' || tk.clean === '|')) break;
    if (tk.kind === 'word' || tk.kind === 'alnum') words.unshift(tk.fold);
  }
  const joined = words.join('');
  const last1 = words[words.length - 1] ?? '';
  const last2 = words.slice(-2).join('');

  if (
    last1 === 'hc' ||
    last1 === 'pp' ||
    last1 === 'passport' ||
    last1 === 'shc' ||
    last2 === 'hochieu' ||
    joined.includes('hochieu') ||
    joined.includes('passport')
  ) {
    hasPassportCue = true;
  }
  if (
    last1 === 'cccd' ||
    last1 === 'cmnd' ||
    last1 === 'cmt' ||
    last1 === 'cc' ||
    last1 === 'ccdc' ||
    last1 === 'id' ||
    last1 === 'socccd' ||
    last1 === 'socmnd' ||
    last1 === 'socc' ||
    last2 === 'idcard' ||
    last2 === 'idno' ||
    last2 === 'giayto' ||
    joined.includes('cccd') ||
    joined.includes('cmnd')
  ) {
    hasIdCue = true;
  }
  if (
    PHONE_LABEL_WORDS.has(last1) ||
    PHONE_LABEL_WORDS.has(last2) ||
    joined.includes('dienthoai') ||
    joined.includes('lienhe') ||
    joined.includes('sodienthoai')
  ) {
    hasPhoneCue = true;
  }
  // Handle generic "so:" only if immediately preceded by doc/phone already checked
  if (!hasPassportCue && !hasIdCue && !hasPhoneCue && DOC_LABEL_WORDS.has(last1) && last1 === 'doc') {
    hasPassportCue = true;
  }
  return { hasPassportCue, hasIdCue, hasPhoneCue };
}

function decodeVnCccdMeta(code12: string): {
  gender?: GenderCode;
  birthYear?: number;
  provinceValid: boolean;
} {
  const provinceValid = isValidVnProvinceCode(code12.slice(0, 3));
  const centuryDigit = Number(code12[3]);
  const yy = Number(code12.slice(4, 6));
  if (centuryDigit >= 0 && centuryDigit <= 3) {
    const century = centuryDigit <= 1 ? 1900 : 2000;
    return {
      gender: centuryDigit % 2 === 0 ? 'M' : 'F',
      birthYear: century + yy,
      provinceValid,
    };
  }
  return { provinceValid };
}

function isFlightNumber(upper: string): boolean {
  const m = upper.match(/^([A-Z0-9]{2})(\d{1,4})$/);
  if (!m) return false;
  return AIRLINE_CODES.has(m[1].toLowerCase()) && m[2].length <= 4;
}

function isLikelyBaggageOrSeat(upper: string): boolean {
  return /^\d{1,3}KG$/i.test(upper) || /^\d{1,2}[A-F]$/i.test(upper);
}

/** Check if a span of tokens forms a spaced 12-digit CCCD (e.g., 001 095 123 456) or phone (090 123 4567). */
function trySpacedDigits(
  tokens: readonly Token[],
  startIdx: number,
): { digits: string; endIdx: number } | null {
  if (tokens[startIdx].kind !== 'digits') return null;
  let digits = tokens[startIdx].clean;
  let endIdx = startIdx + 1;
  while (endIdx < tokens.length && digits.length < 13) {
    const t = tokens[endIdx];
    if (t.kind === 'digits' && tokens[endIdx - 1].kind === 'digits') {
      digits += t.clean;
      endIdx++;
    } else if (
      t.kind === 'punct' &&
      (t.clean === '-' || t.clean === '.') &&
      endIdx + 1 < tokens.length &&
      tokens[endIdx + 1].kind === 'digits' &&
      tokens[endIdx - 1].clean.length <= 4 &&
      tokens[endIdx + 1].clean.length <= 4
    ) {
      digits += tokens[endIdx + 1].clean;
      endIdx += 2;
    } else {
      break;
    }
  }
  if (endIdx <= startIdx + 1) return null;
  if (digits.length === 12 || digits.length === 10 || digits.length === 11 || digits.length === 9) {
    return { digits, endIdx };
  }
  return null;
}

export function detectDocuments(
  tokens: readonly Token[],
  dobTokenRanges: readonly (readonly [number, number])[],
): DocumentCandidate[] {
  const isInsideDob = (idx: number): boolean =>
    dobTokenRanges.some(([s, e]) => idx >= s && idx < e);

  const results: DocumentCandidate[] = [];

  for (let i = 0; i < tokens.length; i++) {
    if (isInsideDob(i)) continue;
    const t = tokens[i];
    const cue = getCueContext(tokens, i);
    const hasDocCue = cue.hasPassportCue || cue.hasIdCue;

    // 1. Handle "+84 ..." phone numbers
    if (t.clean === '+' && i + 1 < tokens.length && tokens[i + 1].kind === 'digits') {
      const next = tokens[i + 1];
      let digits = next.clean;
      let endIdx = i + 2;
      while (endIdx < tokens.length && tokens[endIdx].kind === 'digits' && digits.length < 12) {
        digits += tokens[endIdx].clean;
        endIdx++;
      }
      if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
        results.push({
          kind: 'phone',
          code: '+' + digits,
          span: [t.start, tokens[endIdx - 1].end],
          tokenStart: i,
          tokenEnd: endIdx,
          hasDocCue: false,
          hasPassportCue: false,
          hasIdCue: false,
          confidence: 0.99,
          reasons: ['PHONE_REJECTED_AS_DOC'],
        });
        i = endIdx - 1;
        continue;
      }
    }

    // 2. Spaced digit sequences (e.g., "001 095 123 456" or "090 123 4567")
    if (t.kind === 'digits') {
      const spaced = trySpacedDigits(tokens, i);
      if (spaced && !isInsideDob(spaced.endIdx - 1)) {
        const d = spaced.digits;
        if (VN_MOBILE_RE.test(d) || VN_LANDLINE_RE.test(d) || cue.hasPhoneCue) {
          results.push({
            kind: 'phone',
            code: d,
            span: [t.start, tokens[spaced.endIdx - 1].end],
            tokenStart: i,
            tokenEnd: spaced.endIdx,
            hasDocCue: false,
            hasPassportCue: false,
            hasIdCue: false,
            confidence: 0.98,
            reasons: ['PHONE_REJECTED_AS_DOC'],
          });
          i = spaced.endIdx - 1;
          continue;
        }
        if (d.length === 12) {
          const meta = decodeVnCccdMeta(d);
          const reasons: ReasonCode[] = [];
          if (!meta.provinceValid) reasons.push('CCCD_UNKNOWN_PROVINCE');
          results.push({
            kind: 'document',
            docType: 'CCCD',
            code: d,
            span: [t.start, tokens[spaced.endIdx - 1].end],
            tokenStart: i,
            tokenEnd: spaced.endIdx,
            hasDocCue,
            hasPassportCue: cue.hasPassportCue,
            hasIdCue: cue.hasIdCue,
            cccdCenturyGender: meta.gender,
            cccdBirthYear: meta.birthYear,
            provinceValid: meta.provinceValid,
            confidence: reasons.length ? 0.72 : 0.98,
            reasons,
          });
          i = spaced.endIdx - 1;
          continue;
        }
        if (d.length === 9 && hasDocCue) {
          results.push({
            kind: 'document',
            docType: 'CCCD',
            code: d,
            span: [t.start, tokens[spaced.endIdx - 1].end],
            tokenStart: i,
            tokenEnd: spaced.endIdx,
            hasDocCue: true,
            hasPassportCue: cue.hasPassportCue,
            hasIdCue: cue.hasIdCue,
            confidence: 0.95,
            reasons: [],
          });
          i = spaced.endIdx - 1;
          continue;
        }
      }
    }

    // 3. Single numeric token
    if (t.kind === 'digits') {
      const d = t.clean;

      // Phone check ALWAYS beats CCCD unless explicit ID cue overrides (never happens in practice for 09x mobile)
      if ((VN_MOBILE_RE.test(d) || VN_LANDLINE_RE.test(d) || cue.hasPhoneCue) && !cue.hasIdCue && !cue.hasPassportCue) {
        if (d.length >= 9) {
          results.push({
            kind: 'phone',
            code: d,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: false,
            hasPassportCue: false,
            hasIdCue: false,
            confidence: 0.99,
            reasons: ['PHONE_REJECTED_AS_DOC'],
          });
        }
        continue;
      }

      // 12-digit Vietnamese CCCD
      if (d.length === 12) {
        if (cue.hasPassportCue) {
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: d,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: true,
            hasPassportCue: true,
            hasIdCue: false,
            confidence: 0.92,
            reasons: [],
          });
          continue;
        }
        const meta = decodeVnCccdMeta(d);
        const reasons: ReasonCode[] = [];
        if (!meta.provinceValid) reasons.push('CCCD_UNKNOWN_PROVINCE');
        results.push({
          kind: 'document',
          docType: 'CCCD',
          code: d,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue,
          hasPassportCue: false,
          hasIdCue: cue.hasIdCue,
          cccdCenturyGender: meta.gender,
          cccdBirthYear: meta.birthYear,
          provinceValid: meta.provinceValid,
          confidence: reasons.length ? 0.72 : 0.98,
          reasons,
        });
        continue;
      }

      // 9-digit CMND
      if (d.length === 9) {
        if (cue.hasPassportCue) {
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: d,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: true,
            hasPassportCue: true,
            hasIdCue: false,
            confidence: 0.92,
            reasons: [],
          });
        } else {
          results.push({
            kind: 'document',
            docType: 'CCCD',
            code: d,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: cue.hasIdCue,
            hasPassportCue: false,
            hasIdCue: cue.hasIdCue,
            confidence: cue.hasIdCue ? 0.95 : 0.65,
            reasons: cue.hasIdCue ? [] : ['CMND_UNCUED_REVIEW'],
          });
        }
        continue;
      }

      // 10–11 digit non-phone: possible CCCD missing leading zero(s) from Excel
      if (d.length === 10 || d.length === 11) {
        if (cue.hasPassportCue) {
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: d,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: true,
            hasPassportCue: true,
            hasIdCue: false,
            confidence: 0.9,
            reasons: [],
          });
        } else {
          const padded = d.padStart(12, '0');
          const paddedMeta = decodeVnCccdMeta(padded);
          results.push({
            kind: 'document',
            docType: 'CCCD',
            code: d,
            alternatives: [padded],
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue,
            hasPassportCue: false,
            hasIdCue: cue.hasIdCue,
            cccdCenturyGender: paddedMeta.provinceValid ? paddedMeta.gender : undefined,
            cccdBirthYear: paddedMeta.provinceValid ? paddedMeta.birthYear : undefined,
            provinceValid: paddedMeta.provinceValid,
            confidence: 0.55,
            reasons: ['CCCD_LEADING_ZERO_LOST'],
          });
        }
        continue;
      }

      // Fewer than 8 digits or 8-digit non-date: accept ONLY with explicit document cue
      if (hasDocCue && d.length >= 6 && d.length <= 15) {
        results.push({
          kind: 'document',
          docType: cue.hasPassportCue ? 'PASSPORT' : 'CCCD',
          code: d,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue: true,
          hasPassportCue: cue.hasPassportCue,
          hasIdCue: cue.hasIdCue,
          confidence: cue.hasPassportCue ? 0.9 : 0.78,
          reasons: d.length < 8 ? ['UNCUED_PASSPORT_SHORT'] : [],
        });
      }
      continue;
    }

    // 4. Alphanumeric tokens (passports, flight numbers, PNRs, glued labels like "CCCD001095123456")
    if (t.kind === 'alnum') {
      const upper = t.clean.toUpperCase();

      // Glued label + CCCD/passport, e.g. "CCCD001095123456" or "HC1234567"
      const gluedId = upper.match(/^(?:CCCD|CMND|CMT|ID|CC)(\d{9,12})$/);
      if (gluedId) {
        const d = gluedId[1];
        const meta = d.length === 12 ? decodeVnCccdMeta(d) : undefined;
        results.push({
          kind: 'document',
          docType: 'CCCD',
          code: d,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue: true,
          hasPassportCue: false,
          hasIdCue: true,
          cccdCenturyGender: meta?.gender,
          cccdBirthYear: meta?.birthYear,
          provinceValid: meta?.provinceValid,
          confidence: 0.95,
          reasons: meta && !meta.provinceValid ? ['CCCD_UNKNOWN_PROVINCE'] : [],
        });
        continue;
      }

      if (isLikelyBaggageOrSeat(upper)) continue;

      // Airline flight number (VN210, VJ152, QH201...) -> negative unless explicit passport cue
      if (isFlightNumber(upper) && !cue.hasPassportCue) {
        results.push({
          kind: 'flight',
          code: upper,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue: false,
          hasPassportCue: false,
          hasIdCue: false,
          confidence: 0.98,
          reasons: ['FLIGHT_NO_REJECTED'],
        });
        continue;
      }

      // Skip glued titles like "2pax" or "1adt" or dates like "15mar1995"
      if (/^\d+(?:PAX|ADT|CHD|INF|TR|K|M|D|Y|TUOI)$/i.test(upper)) continue;
      if (/^\d{1,2}[A-Z]{3}\d{2,4}$/.test(upper)) continue;

      // Must have at least 1 digit AND length 6..13 for passport
      if (!/\d/.test(upper) || upper.length < 6 || upper.length > 13) {
        // Potential 6-char PNR code (letters+digits mixed, no doc cue)
        if (!hasDocCue && /^[A-Z0-9]{6}$/.test(upper) && /\d/.test(upper) && /[A-Z]/.test(upper)) {
          results.push({
            kind: 'pnr',
            code: upper,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: false,
            hasPassportCue: false,
            hasIdCue: false,
            confidence: 0.6,
            reasons: [],
          });
        }
        continue;
      }

      // Avoid treating airport + digits or price like "2tr500"
      if (/^\d+TR\d*$/i.test(upper)) continue;
      if (AIRPORT_CODES.has(upper.slice(0, 3).toLowerCase()) && !hasDocCue) continue;

      // Passport 'P'-prefix convention (agreed Round 2 rule!)
      if (upper.startsWith('P')) {
        if (cue.hasPassportCue) {
          // Explicit cue ("HC:", "Passport:", "Hộ chiếu:") -> keep VERBATIM!
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: upper,
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: true,
            hasPassportCue: true,
            hasIdCue: false,
            confidence: 0.98,
            reasons: [],
          });
          continue;
        }
        // Ambiguous real VN P-series passport vs LBA prefix: P\d{7,9} or P[A-Z]\d{7} without cue -> REVIEW
        if (/^P\d{7,9}$/.test(upper) || /^P[A-Z]\d{7}$/.test(upper)) {
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: upper.slice(1), // stripped first per legacy doc
            alternatives: [upper], // verbatim as alternative
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: false,
            hasPassportCue: false,
            hasIdCue: false,
            confidence: 0.6,
            reasons: ['BARE_P_PASSPORT_AMBIGUOUS'],
          });
          continue;
        }
        // Other P-prefixed codes (e.g. P321123321111, PE01234567, PB12345678) -> strip P
        if (/^P(?:[A-Z]{0,2}\d{6,12})$/.test(upper)) {
          results.push({
            kind: 'document',
            docType: 'PASSPORT',
            code: upper.slice(1),
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            hasDocCue: hasDocCue,
            hasPassportCue: false,
            hasIdCue: false,
            confidence: 0.95,
            reasons: [],
          });
          continue;
        }
      }

      // Standard passport format: 1–2 uppercase letters + 6–9 digits (e.g. C1234567, E01234567, AB1234567)
      if (/^[A-Z]{1,2}\d{6,9}$/.test(upper)) {
        results.push({
          kind: 'document',
          docType: 'PASSPORT',
          code: upper,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue,
          hasPassportCue: cue.hasPassportCue,
          hasIdCue: cue.hasIdCue,
          confidence: cue.hasPassportCue ? 0.98 : upper.length >= 8 ? 0.93 : 0.78,
          reasons: [],
        });
        continue;
      }

      // Fallback alphanumeric passport only with explicit passport cue
      if (cue.hasPassportCue && /^[A-Z0-9]{6,12}$/.test(upper)) {
        results.push({
          kind: 'document',
          docType: 'PASSPORT',
          code: upper,
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasDocCue: true,
          hasPassportCue: true,
          hasIdCue: false,
          confidence: 0.9,
          reasons: [],
        });
      }
    }
  }

  return results;
}
