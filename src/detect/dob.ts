/**
 * Non-destructive DOB & non-DOB date candidate detector.
 * Validates strictly in UTC (fixes local-TZ bug in legacy utils.ts).
 */

import {
  DOB_LABEL_WORDS,
  EXPIRY_LABEL_WORDS,
  FLIGHT_LABEL_WORDS,
  MONTH_MAP,
  VIETNAMESE_DAY_WORD,
  VIETNAMESE_MONTH_WORD,
  VIETNAMESE_YEAR_WORD,
  VN_MIDDLE_WORDS,
} from '../lexicon.ts';
import type { Token } from '../tokenize.ts';
import type { ReasonCode, Span } from '../types.ts';

export interface DateCandidate {
  readonly kind: 'dob' | 'non_dob';
  readonly isoDate?: string; // Civil 'YYYY-MM-DD'
  readonly rawText: string;
  readonly span: Span;
  readonly tokenStart: number;
  readonly tokenEnd: number; // exclusive
  readonly hasCue: boolean;
  readonly confidence: number;
  readonly reasons: readonly ReasonCode[];
}

export function isValidCivilDate(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function formatCivilDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseCivilDate(iso: string): { y: number; m: number; d: number } | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!isValidCivilDate(y, mo, d)) return null;
  return { y, m: mo, d };
}

function expandTwoDigitYear(yy: number, referenceYear: number): number {
  const curCentury = Math.floor(referenceYear / 100) * 100;
  const candidate = curCentury + yy;
  // If candidate is in the future relative to reference year, pick previous century.
  return candidate > referenceYear ? candidate - 100 : candidate;
}

/**
 * Requires review for 2-digit birth years >= 2000 OR near-future expiry-like years
 * (`2027..2041` when `refYear=2026`, folded to `1927..1941`) so passport expiry
 * dates like `15/03/30` / `15MAR30` are never silently auto-accepted as 1930 DOBs.
 */
function shouldReviewTwoDigitYear(expandedYear: number, referenceYear: number): boolean {
  return expandedYear >= 2000 || expandedYear + 100 <= referenceYear + 15;
}

/** Parses Vietnamese "2k" year shorthand: `2k`->2000, `2k1`->2001, `2k10`->2010 (bounded <= refYear). */
function parseTwoKYear(raw: string, referenceYear: number): number | null {
  const m = raw.match(/^2[kK](\d{0,2})$/);
  if (!m) return null;
  const suffix = m[1] ? Number(m[1]) : 0;
  const y = 2000 + suffix;
  return y <= referenceYear ? y : null;
}

function isDateSep(t: Token | undefined): boolean {
  return !!t && t.kind === 'punct' && (t.clean === '/' || t.clean === '-' || t.clean === '.');
}

function normalizeCueWindow(tokens: readonly Token[], startIdx: number): {
  isDobCue: boolean;
  isExpiryCue: boolean;
  isFlightCue: boolean;
} {
  let isDobCue = false;
  let isExpiryCue = false;
  let isFlightCue = false;
  const minIdx = Math.max(0, startIdx - 5);
  const words: string[] = [];
  const rawWords: string[] = [];
  for (let k = startIdx - 1; k >= minIdx; k--) {
    const tk = tokens[k];
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') break;
    if (tk.kind === 'punct' && (tk.clean === ',' || tk.clean === ';' || tk.clean === '|')) break;
    if (tk.kind === 'word' || tk.kind === 'alnum') {
      words.unshift(tk.fold);
      rawWords.unshift(tk.clean.toLowerCase());
    }
  }
  const joined = words.join('');
  const last1 = words[words.length - 1] ?? '';
  const last1Raw = rawWords[rawWords.length - 1] ?? '';
  const last2 = words.slice(-2).join('');
  const last3 = words.slice(-3).join('');
  const prev2 = words.length >= 2 ? words[words.length - 2] : '';

  if (
    DOB_LABEL_WORDS.has(last1) ||
    DOB_LABEL_WORDS.has(last2) ||
    DOB_LABEL_WORDS.has(last3) ||
    joined.includes('ngaysinh') ||
    joined.includes('ngaysih') ||
    joined.includes('ngysinh') ||
    joined.includes('namsinh') ||
    last1 === 'dob' ||
    last1 === 'sn' ||
    last1 === 'ns' ||
    last1 === 'sinh'
  ) {
    isDobCue = true;
  }
  // IMPORTANT: "Hân" (Vietnamese given name!) folds to "han" — ONLY treat "han" as expiry cue when
  // raw word is "hạn" (dot below) OR preceded by "het"/"thoi"/"qua"/"den"!
  const isHanExpiry =
    last1 === 'han' &&
    (last1Raw === 'hạn' ||
      (!/[âàáảã]/.test(last1Raw) && (prev2 === 'het' || prev2 === 'thoi' || prev2 === 'qua' || prev2 === 'den')));
  // IMPORTANT: "Cáp" (Vietnamese given name!) folds to "cap" — ONLY treat "cap" as expiry cue when
  // raw word is "cấp" OR preceded by "ngay"/"noi"/"duoc"!
  const isCapExpiry =
    last1 === 'cap' &&
    (last1Raw === 'cấp' ||
      (!/[áàảãạ]/.test(last1Raw) && (prev2 === 'ngay' || prev2 === 'noi' || prev2 === 'duoc')));
  if (
    (last1 !== 'han' && last1 !== 'cap' && EXPIRY_LABEL_WORDS.has(last1)) ||
    isHanExpiry ||
    isCapExpiry ||
    EXPIRY_LABEL_WORDS.has(last2) ||
    joined.includes('hethan') ||
    joined.includes('ngaycap') ||
    joined.includes('hieuluc') ||
    last1 === 'exp' ||
    last1 === 'expiry' ||
    last1 === 'hh' ||
    last1 === 'nc'
  ) {
    isExpiryCue = true;
  }
  // IMPORTANT: "Bảy"/"Bẩy" (Vietnamese given name!) folds to "bay" — NOT a flight cue!
  // Also skip unaccented "bay" right after ANY Vietnamese middle name ("nguyen phuong bay 15/03/1995").
  const isBayFlight =
    last1 === 'bay' &&
    !/[ảẩ]/.test(last1Raw) &&
    !VN_MIDDLE_WORDS.has(prev2);
  if (
    (last1 !== 'bay' && FLIGHT_LABEL_WORDS.has(last1)) ||
    isBayFlight ||
    FLIGHT_LABEL_WORDS.has(last2) ||
    joined.includes('ngaybay') ||
    joined.includes('ngaydi') ||
    joined.includes('ngayve') ||
    joined.includes('khoihanh') ||
    joined.includes('xuatphat') ||
    last1 === 'di' ||
    last1 === 've'
  ) {
    isFlightCue = true;
  }

  return { isDobCue, isExpiryCue, isFlightCue };
}

function classifyDateCandidate(
  tokens: readonly Token[],
  raw: string,
  tStart: number,
  tEnd: number,
  y: number,
  m: number,
  d: number,
  extraReasons: ReasonCode[],
  todayIso: string,
): DateCandidate {
  const cue = normalizeCueWindow(tokens, tStart);
  const reasons: ReasonCode[] = [...extraReasons];
  const span: Span = [tokens[tStart].start, tokens[tEnd - 1].end];
  const rawText = raw.slice(span[0], span[1]);

  if (!isValidCivilDate(y, m, d)) {
    return {
      kind: 'non_dob',
      rawText,
      span,
      tokenStart: tStart,
      tokenEnd: tEnd,
      hasCue: cue.isDobCue,
      confidence: 0,
      reasons: ['INVALID_DOB'],
    };
  }

  const iso = formatCivilDate(y, m, d);

  if (cue.isExpiryCue) {
    return {
      kind: 'non_dob',
      isoDate: iso,
      rawText,
      span,
      tokenStart: tStart,
      tokenEnd: tEnd,
      hasCue: true,
      confidence: 0.9,
      reasons: ['DOC_EXPIRED_OR_EXPIRY_CUE'],
    };
  }
  if (cue.isFlightCue && !cue.isDobCue) {
    return {
      kind: 'non_dob',
      isoDate: iso,
      rawText,
      span,
      tokenStart: tStart,
      tokenEnd: tEnd,
      hasCue: true,
      confidence: 0.9,
      reasons: ['FLIGHT_NO_REJECTED'],
    };
  }
  // Any date strictly after `todayIso` (same year OR future year) without an explicit DOB cue
  // is a flight/departure/expiry date, NEVER a birthday! (Fixes Opus & Neon P0-1!)
  if (iso > todayIso && !cue.isDobCue) {
    return {
      kind: 'non_dob',
      isoDate: iso,
      rawText,
      span,
      tokenStart: tStart,
      tokenEnd: tEnd,
      hasCue: false,
      confidence: 0.9,
      reasons: ['DOC_EXPIRED_OR_EXPIRY_CUE'],
    };
  }

  const conf = reasons.length > 0 ? 0.65 : cue.isDobCue ? 0.99 : 0.95;
  return {
    kind: 'dob',
    isoDate: iso,
    rawText,
    span,
    tokenStart: tStart,
    tokenEnd: tEnd,
    hasCue: cue.isDobCue,
    confidence: conf,
    reasons,
  };
}

export function detectDates(
  tokens: readonly Token[],
  raw: string,
  todayIso = '2026-01-10',
): DateCandidate[] {
  const refYear = Number(todayIso.slice(0, 4)) || 2026;
  const results: DateCandidate[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t0 = tokens[i];

    // 1. Vietnamese prose: "[ngày] D tháng M năm YYYY | YY | 2k*"
    if (
      t0.kind === 'digits' &&
      i + 4 < tokens.length &&
      tokens[i + 1].fold === VIETNAMESE_MONTH_WORD &&
      tokens[i + 2].kind === 'digits' &&
      tokens[i + 3].fold === VIETNAMESE_YEAR_WORD &&
      (tokens[i + 4].kind === 'digits' || tokens[i + 4].kind === 'alnum')
    ) {
      const yTok = tokens[i + 4];
      const twoKY = yTok.kind === 'alnum' ? parseTwoKYear(yTok.clean, refYear) : null;
      const is4d = yTok.kind === 'digits' && yTok.clean.length === 4;
      const is2d = yTok.kind === 'digits' && yTok.clean.length === 2;
      if (twoKY !== null || is4d || is2d) {
        const start = i > 0 && tokens[i - 1].fold === VIETNAMESE_DAY_WORD ? i - 1 : i;
        const d = Number(t0.clean);
        const m = Number(tokens[i + 2].clean);
        const reasons: ReasonCode[] = [];
        let y = twoKY !== null ? twoKY : Number(yTok.clean);
        if (is2d) {
          y = expandTwoDigitYear(y, refYear);
          if (shouldReviewTwoDigitYear(y, refYear)) reasons.push('TWO_DIGIT_YEAR');
        }
        results.push(classifyDateCandidate(tokens, raw, start, i + 5, y, m, d, reasons, todayIso));
        i += 4;
        continue;
      }
    }

    // 2.0 OCR/typo date with double separator ("15//03/1995") or letter O/o for 0 ("O1/03/1995")
    if (
      (t0.kind === 'alnum' || t0.kind === 'digits') &&
      i + 4 < tokens.length &&
      /^[Oo0-3]?[Oo0-9]$/.test(t0.clean) &&
      /[Oo]/.test(t0.clean) &&
      isDateSep(tokens[i + 1]) &&
      /^[Oo0-1]?[Oo0-9]$/.test(tokens[i + 2].clean) &&
      isDateSep(tokens[i + 3]) &&
      tokens[i + 4].kind === 'digits' &&
      tokens[i + 4].clean.length === 4
    ) {
      const dStr = t0.clean.replace(/[Oo]/g, '0');
      const mStr = tokens[i + 2].clean.replace(/[Oo]/g, '0');
      const d = Number(dStr), m = Number(mStr), y = Number(tokens[i + 4].clean);
      if (isValidCivilDate(y, m, d)) {
        results.push(classifyDateCandidate(tokens, raw, i, i + 5, y, m, d, ['LOW_CONFIDENCE'], todayIso));
        i += 4;
        continue;
      }
    }
    if (
      t0.kind === 'digits' &&
      i + 5 < tokens.length &&
      tokens[i + 1].clean === '/' &&
      tokens[i + 2].clean === '/' &&
      tokens[i + 3].kind === 'digits' &&
      isDateSep(tokens[i + 4]) &&
      tokens[i + 5].kind === 'digits' &&
      tokens[i + 5].clean.length === 4
    ) {
      const d = Number(t0.clean), m = Number(tokens[i + 3].clean), y = Number(tokens[i + 5].clean);
      if (isValidCivilDate(y, m, d)) {
        results.push(classifyDateCandidate(tokens, raw, i, i + 6, y, m, d, ['LOW_CONFIDENCE'], todayIso));
        i += 5;
        continue;
      }
    }

    // 2. Separated numeric: YYYY-MM-DD / D/M/YYYY / DD.MM.YYYY / D-M-YY
    if (
      t0.kind === 'digits' &&
      i + 4 < tokens.length &&
      isDateSep(tokens[i + 1]) &&
      tokens[i + 2].kind === 'digits' &&
      isDateSep(tokens[i + 3]) &&
      (tokens[i + 4].kind === 'digits' || tokens[i + 4].kind === 'alnum') &&
      tokens[i + 1].clean === tokens[i + 3].clean
    ) {
      const a = t0.clean;
      const b = tokens[i + 2].clean;
      const c = tokens[i + 4].clean;
      // Avoid matching spaced phones/codes with dashes like 090-123-4567
      if (tokens[i + 4].kind === 'digits' && a.length === 4 && b.length <= 2 && c.length <= 2) {
        const y = Number(a);
        const m = Number(b);
        const d = Number(c);
        results.push(classifyDateCandidate(tokens, raw, i, i + 5, y, m, d, [], todayIso));
        i += 4;
        continue;
      }
      const twoKY = tokens[i + 4].kind === 'alnum' ? parseTwoKYear(c, refYear) : null;
      if (a.length <= 2 && b.length <= 2 && (twoKY !== null || (tokens[i + 4].kind === 'digits' && (c.length === 4 || c.length === 2)))) {
        const n1 = Number(a);
        const n2 = Number(b);
        const reasons: ReasonCode[] = [];
        let y = twoKY !== null ? twoKY : Number(c);
        if (twoKY === null && c.length === 2) {
          y = expandTwoDigitYear(y, refYear);
          if (shouldReviewTwoDigitYear(y, refYear)) reasons.push('TWO_DIGIT_YEAR');
        }
        let d = n1;
        let m = n2;
        if (n1 <= 12 && n2 > 12 && n2 <= 31) {
          // Valid only as MM/DD/YYYY -> flag for review rather than silently swapping
          d = n2;
          m = n1;
          reasons.push('AMBIGUOUS_DATE_ORDER');
        }
        results.push(classifyDateCandidate(tokens, raw, i, i + 5, y, m, d, reasons, todayIso));
        i += 4;
        continue;
      }
    }

    // 3. Space-separated "15 03 1995" ONLY when preceded by explicit DOB cue
    if (
      t0.kind === 'digits' &&
      t0.clean.length <= 2 &&
      i + 2 < tokens.length &&
      tokens[i + 1].kind === 'digits' &&
      tokens[i + 1].clean.length <= 2 &&
      tokens[i + 2].kind === 'digits' &&
      tokens[i + 2].clean.length === 4
    ) {
      const cue = normalizeCueWindow(tokens, i);
      if (cue.isDobCue) {
        const d = Number(t0.clean);
        const m = Number(tokens[i + 1].clean);
        const y = Number(tokens[i + 2].clean);
        results.push(classifyDateCandidate(tokens, raw, i, i + 3, y, m, d, [], todayIso));
        i += 2;
        continue;
      }
    }

    // 4. Alphanumeric GDS date: 15MAR1995 or 15MAR95
    if (t0.kind === 'alnum') {
      const gds = t0.fold.match(/^(\d{1,2})([a-z]{3,9})(\d{2,4})$/);
      if (gds && MONTH_MAP[gds[2]]) {
        const d = Number(gds[1]);
        const m = MONTH_MAP[gds[2]];
        const reasons: ReasonCode[] = [];
        let y = Number(gds[3]);
        if (gds[3].length === 2) {
          y = expandTwoDigitYear(y, refYear);
          if (shouldReviewTwoDigitYear(y, refYear)) reasons.push('TWO_DIGIT_YEAR');
        }
        results.push(classifyDateCandidate(tokens, raw, i, i + 1, y, m, d, reasons, todayIso));
        continue;
      }
    }

    // 5. Spaced month name: "15 MAR 1995" / "15 Mar 95"
    if (
      t0.kind === 'digits' &&
      t0.clean.length <= 2 &&
      i + 2 < tokens.length &&
      tokens[i + 1].kind === 'word' &&
      MONTH_MAP[tokens[i + 1].fold] &&
      tokens[i + 2].kind === 'digits' &&
      (tokens[i + 2].clean.length === 4 || tokens[i + 2].clean.length === 2)
    ) {
      const d = Number(t0.clean);
      const m = MONTH_MAP[tokens[i + 1].fold];
      const reasons: ReasonCode[] = [];
      let y = Number(tokens[i + 2].clean);
      if (tokens[i + 2].clean.length === 2) {
        y = expandTwoDigitYear(y, refYear);
        if (shouldReviewTwoDigitYear(y, refYear)) reasons.push('TWO_DIGIT_YEAR');
      }
      results.push(classifyDateCandidate(tokens, raw, i, i + 3, y, m, d, reasons, todayIso));
      i += 2;
      continue;
    }

    // 6. Compact 8-digit DDMMYYYY (valid date & year 1915..refYear+2; never swallow 12-digit CCCD)
    if (t0.kind === 'digits' && t0.clean.length === 8) {
      const s = t0.clean;
      const d = Number(s.slice(0, 2));
      const m = Number(s.slice(2, 4));
      const y = Number(s.slice(4, 8));
      const cue = normalizeCueWindow(tokens, i);
      if (isValidCivilDate(y, m, d) && y >= 1915 && y <= refYear + 5) {
        results.push(classifyDateCandidate(tokens, raw, i, i + 1, y, m, d, [], todayIso));
        continue;
      }
      // Also check YYYYMMDD when cued or unambiguous
      const y2 = Number(s.slice(0, 4));
      const m2 = Number(s.slice(4, 6));
      const d2 = Number(s.slice(6, 8));
      if (cue.isDobCue && isValidCivilDate(y2, m2, d2) && y2 >= 1915 && y2 <= refYear) {
        results.push(classifyDateCandidate(tokens, raw, i, i + 1, y2, m2, d2, [], todayIso));
        continue;
      }
    }

    // 7. Year-only with explicit DOB cue: "sn 1995", "nam sinh 1990", "sn 2k5"
    if (t0.kind === 'digits' && t0.clean.length === 4) {
      const y = Number(t0.clean);
      const cue = normalizeCueWindow(tokens, i);
      if (cue.isDobCue && y >= 1915 && y <= refYear) {
        results.push({
          kind: 'dob',
          rawText: t0.raw,
          span: [t0.start, t0.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasCue: true,
          confidence: 0.4,
          reasons: ['INCOMPLETE_DOB_YEAR_ONLY'],
        });
      }
    } else if (t0.kind === 'alnum' && parseTwoKYear(t0.clean, refYear) !== null) {
      const cue = normalizeCueWindow(tokens, i);
      if (cue.isDobCue) {
        results.push({
          kind: 'dob',
          rawText: t0.raw,
          span: [t0.start, t0.end],
          tokenStart: i,
          tokenEnd: i + 1,
          hasCue: true,
          confidence: 0.4,
          reasons: ['INCOMPLETE_DOB_YEAR_ONLY'],
        });
      }
    }
  }

  return results;
}
