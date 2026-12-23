/**
 * Context-aware title, gender, and passenger-type candidate detector.
 * Distinguishes true titles (`Anh Nguyễn Văn An`, `MR`) from Vietnamese name-internal words
 * (`Nguyễn Hoàng Anh`, `Lê Văn Nam`, `Phạm Thanh Nữ`, `Trần Thị Bé`).
 */

import { GENDER_LABEL_WORDS, VN_MIDDLE_WORDS, VN_SURNAMES } from '../lexicon.ts';
import type { Token } from '../tokenize.ts';
import type { GenderCode, PaxTypeCode, ReasonCode, Span } from '../types.ts';

export interface TitleCandidate {
  readonly span: Span;
  readonly tokenStart: number;
  readonly tokenEnd: number; // exclusive
  readonly gender?: GenderCode;
  readonly paxType?: PaxTypeCode;
  readonly strength: 'strong' | 'weak';
  readonly isLegacyAmbiguousChild: boolean; // MSTR / MISS can mean CHD or INF
  readonly confidence: number;
  readonly reasons: readonly ReasonCode[];
}

const STRONG_TITLE_MAP: Readonly<
  Record<string, { gender?: GenderCode; paxType?: PaxTypeCode; legacyChild?: boolean }>
> = {
  mr: { gender: 'M', paxType: 'ADT' },
  ms: { gender: 'F', paxType: 'ADT' },
  mrs: { gender: 'F', paxType: 'ADT' },
  mstr: { gender: 'M', paxType: 'CHD', legacyChild: true },
  miss: { gender: 'F', paxType: 'CHD', legacyChild: true },
  male: { gender: 'M' },
  female: { gender: 'F' },
  adt: { paxType: 'ADT' },
  adult: { paxType: 'ADT' },
  chd: { paxType: 'CHD' },
  child: { paxType: 'CHD' },
  inf: { paxType: 'INF' },
  infant: { paxType: 'INF' },
};

const GLUED_SUFFIXES: readonly { suffix: string; gender: GenderCode; paxType: PaxTypeCode; legacyChild?: boolean }[] = [
  { suffix: 'mstr', gender: 'M', paxType: 'CHD', legacyChild: true },
  { suffix: 'miss', gender: 'F', paxType: 'CHD', legacyChild: true },
  { suffix: 'mrs', gender: 'F', paxType: 'ADT' },
  { suffix: 'mr', gender: 'M', paxType: 'ADT' },
  { suffix: 'ms', gender: 'F', paxType: 'ADT' },
];

function isPrecededByGenderLabel(tokens: readonly Token[], idx: number): boolean {
  for (let k = idx - 1; k >= Math.max(0, idx - 3); k--) {
    const tk = tokens[k];
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') return false;
    if (tk.kind === 'punct' && tk.clean === ':') continue;
    if (tk.kind === 'word') {
      if (GENDER_LABEL_WORDS.has(tk.fold)) return true;
      if (k > 0 && tokens[k - 1].fold === 'gioi' && tk.fold === 'tinh') return true;
      if (k > 0 && tokens[k - 1].fold === 'loai' && (tk.fold === 'khach' || tk.fold === 've')) return true;
      return false;
    }
    return false;
  }
  return false;
}

function isLikelyPartOfName(tokens: readonly Token[], idx: number): boolean {
  const prev = idx > 0 ? tokens[idx - 1] : undefined;
  const prev2 = idx > 1 ? tokens[idx - 2] : undefined;
  const prev3 = idx > 2 ? tokens[idx - 3] : undefined;
  const next = idx + 1 < tokens.length ? tokens[idx + 1] : undefined;
  const curFold = tokens[idx].fold;

  // Hmong / ethnic minority "<Surname> A <Given> Nam/Nu" (already a 3-word name!) -> trailing Nam/Nu is gender!
  if (
    (curFold === 'nam' || curFold === 'nu') &&
    prev2 &&
    prev2.kind === 'word' &&
    prev2.fold === 'a'
  ) {
    return false;
  }

  // Complete 3-word Vietnamese name "<Surname> <Middle> <Given> Nam/Nu" (fixes Opus P0-4 regression: "Nguyễn Thị Lan nữ")!
  // Note: 3-word names ending in Nam/Nu ("Trần Phương Nam", "Lê Bảo Nam", "Nguyễn Nhật Nam") have prev2 in VN_SURNAMES, NOT prev3!
  const precededByComplete3WordVnName =
    (curFold === 'nam' || curFold === 'nu') &&
    !!prev3 &&
    prev3.kind === 'word' &&
    VN_SURNAMES.has(prev3.fold) &&
    !!prev2 &&
    prev2.kind === 'word' &&
    !!prev &&
    prev.kind === 'word';
  if (precededByComplete3WordVnName) {
    return false;
  }

  // "Nguyen Hoang Anh", "Le Van Nam", "Pham Thanh Nu", "Tran Thi Be"
  if (
    prev &&
    prev.kind === 'word' &&
    (VN_MIDDLE_WORDS.has(prev.fold) || VN_SURNAMES.has(prev.fold))
  ) {
    // Wait: "Nguyễn Văn An nam" (gender at end after 3+ word name!) -> NOT part of name!
    if (
      prev2 &&
      prev2.kind === 'word' &&
      (VN_SURNAMES.has(prev2.fold) || VN_MIDDLE_WORDS.has(prev2.fold)) &&
      (curFold === 'nam' || curFold === 'nu')
    ) {
      // Hmong / ethnic minority "<Surname> A <Given> Nam" (3-word name already complete!) -> trailing Nam/Nu is gender!
      if (prev.fold === 'a') {
        return false;
      }
      // If `prev` is a Vietnamese middle name AND no surname sits at prev3 (3-word name like Trần Phương Nam, Lê Bảo Nam, Nguyễn Nhật Nam),
      // then `curFold` ("Nam"/"Nữ") IS part of the passenger's given name!
      if (VN_MIDDLE_WORDS.has(prev.fold) && !(prev3 && prev3.kind === 'word' && VN_SURNAMES.has(prev3.fold))) {
        return true;
      }
      // Otherwise e.g. "Nguyễn Văn An nam" or "Nguyễn Thị Lan nữ" -> gender cue!
      return false;
    }
    // Check if followed by surname (e.g. "Anh Nguyễn Văn An") -> title!
    if (next && next.kind === 'word' && VN_SURNAMES.has(next.fold) && curFold !== 'hoang') {
      return false;
    }
    return true;
  }

  // Case like "Anh Thư" / "Anh Tuấn" at start where next is NOT a VN surname and token is capitalized like name
  // Do NOT treat lowercase "anh" before ethnic prefix "A" / "Y" / "H" / "K" (e.g. "anh A Sủ") or after ":" as a name!
  if (
    curFold === 'anh' &&
    tokens[idx].casing !== 'lower' &&
    (!prev || prev.kind === 'nl' || prev.kind === 'blank_nl' || (prev.kind === 'punct' && prev.clean !== ':')) &&
    next &&
    next.kind === 'word' &&
    !VN_SURNAMES.has(next.fold) &&
    !/^[ayhk]$/i.test(next.clean)
  ) {
    return true;
  }

  // "Nữ" or "Nam" right after a 2+ word name separated by space (no comma/colon)
  if (curFold === 'nam' || curFold === 'nu') {
    if (
      prev &&
      prev.kind === 'word' &&
      !isPrecededByGenderLabel(tokens, idx) &&
      (prev.fold === 'van' || prev.fold === 'thi' || prev.fold === 'quoc' || prev.fold === 'thanh' || prev.fold === 'hoang' || prev.fold === 'minh')
    ) {
      return true;
    }
  }

  // Year word "năm 1995" is NOT male gender!
  if (curFold === 'nam' && next && next.kind === 'digits' && next.clean.length === 4) {
    return true;
  }

  return false;
}

export function detectTitles(
  tokens: readonly Token[],
  consumedRanges: readonly (readonly [number, number])[],
): TitleCandidate[] {
  const isConsumed = (idx: number): boolean =>
    consumedRanges.some(([s, e]) => idx >= s && idx < e);

  const results: TitleCandidate[] = [];

  for (let i = 0; i < tokens.length; i++) {
    if (isConsumed(i)) continue;
    const t = tokens[i];
    if (t.kind !== 'word') continue;
    const f = t.fold;

    // Skip Vietnamese words whose raw diacritic proves they are NOT the title word!
    if (f === 'nam' && /[ăằắẳẵặ]/i.test(t.clean)) continue; // "năm" (year)
    if (f === 'chau' && t.hasAccent && t.clean.toLowerCase() !== 'cháu') continue; // "Châu" (surname) != "cháu"
    if (f === 'anh' && t.hasAccent && t.clean.toLowerCase() !== 'anh') continue; // "Ánh" != "anh"
    if (f === 'ba' && t.hasAccent && t.clean.toLowerCase() !== 'bà') continue; // "Bá"/"Bảo" != "bà"
    if (f === 'co' && t.hasAccent && t.clean.toLowerCase() !== 'cô') continue; // "Cơ"/"Cổ" != "cô"
    if (f === 'be' && t.hasAccent && t.clean.toLowerCase() !== 'bé') continue;
    if (f === 'ong' && t.hasAccent && t.clean.toLowerCase() !== 'ông') continue;
    if (f === 'chi' && t.hasAccent && t.clean.toLowerCase() !== 'chị') continue; // "Chí"/"Chi" != "chị"
    if (f === 'nu' && t.hasAccent && t.clean.toLowerCase() !== 'nữ') continue;
    // 1. Multi-word Vietnamese phrases first
    const next = i + 1 < tokens.length ? tokens[i + 1] : undefined;
    const next2 = i + 2 < tokens.length ? tokens[i + 2] : undefined;

    // Also skip unaccented "chau" when followed by VN middle word + another word (surname Châu, e.g., "Chau Trong Loc")
    if (f === 'chau' && next && next.kind === 'word' && VN_MIDDLE_WORDS.has(next.fold) && next2 && next2.kind === 'word') {
      continue;
    }

    if ((f === 'be' || f === 'con') && next?.fold === 'trai' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        gender: 'M',
        paxType: 'CHD',
        strength: 'strong',
        isLegacyAmbiguousChild: true,
        confidence: 0.96,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if ((f === 'be' || f === 'con') && next?.fold === 'gai' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        gender: 'F',
        paxType: 'CHD',
        strength: 'strong',
        isLegacyAmbiguousChild: true,
        confidence: 0.96,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'vo' && t.clean.toLowerCase() === 'vợ' && next && next.kind === 'word') {
      results.push({
        span: [t.start, t.end],
        tokenStart: i,
        tokenEnd: i + 1,
        gender: 'F',
        paxType: 'ADT',
        strength: 'weak',
        isLegacyAmbiguousChild: false,
        confidence: 0.9,
        reasons: [],
      });
      continue;
    }
    if (f === 'chong' && t.clean.toLowerCase() === 'chồng' && next && next.kind === 'word') {
      results.push({
        span: [t.start, t.end],
        tokenStart: i,
        tokenEnd: i + 1,
        gender: 'M',
        paxType: 'ADT',
        strength: 'weak',
        isLegacyAmbiguousChild: false,
        confidence: 0.9,
        reasons: [],
      });
      continue;
    }
    if (f === 'chu' && t.clean.toLowerCase() === 'chú' && next && next.kind === 'word' && VN_SURNAMES.has(next.fold)) {
      results.push({
        span: [t.start, t.end],
        tokenStart: i,
        tokenEnd: i + 1,
        gender: 'M',
        paxType: 'ADT',
        strength: 'weak',
        isLegacyAmbiguousChild: false,
        confidence: 0.9,
        reasons: [],
      });
      continue;
    }
    if (f === 'me' && t.clean.toLowerCase() === 'mẹ' && next && next.kind === 'word' && VN_SURNAMES.has(next.fold)) {
      results.push({
        span: [t.start, t.end],
        tokenStart: i,
        tokenEnd: i + 1,
        gender: 'F',
        paxType: 'ADT',
        strength: 'weak',
        isLegacyAmbiguousChild: false,
        confidence: 0.9,
        reasons: [],
      });
      continue;
    }
    if (f === 'bo' && t.clean.toLowerCase() === 'bố' && next && next.kind === 'word' && VN_SURNAMES.has(next.fold)) {
      results.push({
        span: [t.start, t.end],
        tokenStart: i,
        tokenEnd: i + 1,
        gender: 'M',
        paxType: 'ADT',
        strength: 'weak',
        isLegacyAmbiguousChild: false,
        confidence: 0.9,
        reasons: [],
      });
      continue;
    }
    if (f === 'em' && next?.fold === 'gai' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        gender: 'F',
        paxType: 'ADT',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.95,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'em' && next?.fold === 'trai' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        gender: 'M',
        paxType: 'ADT',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.95,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'em' && next?.fold === 'be' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        paxType: 'INF',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.96,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'tre' && next?.fold === 'em' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        paxType: 'CHD',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.95,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'so' && next?.fold === 'sinh' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        paxType: 'INF',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.95,
        reasons: [],
      });
      i += 1;
      continue;
    }
    if (f === 'nguoi' && next?.fold === 'lon' && !isConsumed(i + 1)) {
      results.push({
        span: [t.start, next.end],
        tokenStart: i,
        tokenEnd: i + 2,
        paxType: 'ADT',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.95,
        reasons: [],
      });
      i += 1;
      continue;
    }
    // Skip "trẻ sơ sinh" handled above or as 3-word phrase
    if (f === 'tre' && next?.fold === 'so' && next2?.fold === 'sinh') {
      results.push({
        span: [t.start, next2.end],
        tokenStart: i,
        tokenEnd: i + 3,
        paxType: 'INF',
        strength: 'strong',
        isLegacyAmbiguousChild: false,
        confidence: 0.97,
        reasons: [],
      });
      i += 2;
      continue;
    }

    // 2. Strong unambiguous titles (mr, ms, mrs, mstr, miss, male, female, adt, chd, inf...)
    const strong = STRONG_TITLE_MAP[f];
    if (strong) {
      // Allow trailing dot (e.g. "Mr.", "Ms.") to be included in span
      const hasDot = next && next.kind === 'punct' && next.clean === '.' && !next.spaceBefore;
      results.push({
        span: [t.start, hasDot ? next.end : t.end],
        tokenStart: i,
        tokenEnd: hasDot ? i + 2 : i + 1,
        gender: strong.gender,
        paxType: strong.paxType,
        strength: 'strong',
        isLegacyAmbiguousChild: !!strong.legacyChild,
        confidence: 0.98,
        reasons: [],
      });
      if (hasDot) i += 1;
      continue;
    }

    // 3. Explicit gender/type labels followed by VN words ("Giới tính: Nam", "GT: Nữ")
    const hasGenderLabel = isPrecededByGenderLabel(tokens, i);
    if (hasGenderLabel) {
      if (f === 'nam' || f === 'trai' || f === 'm') {
        results.push({
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          gender: 'M',
          strength: 'strong',
          isLegacyAmbiguousChild: false,
          confidence: 0.98,
          reasons: [],
        });
        continue;
      }
      if (f === 'nu' || f === 'gai' || f === 'f') {
        results.push({
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          gender: 'F',
          strength: 'strong',
          isLegacyAmbiguousChild: false,
          confidence: 0.98,
          reasons: [],
        });
        continue;
      }
    }

    // 4. Contextual Vietnamese titles / genders (check name collision first!)
    if (f === 'anh' || f === 'chi' || f === 'ong' || f === 'ba' || f === 'co' || f === 'be' || f === 'chau' || f === 'nam' || f === 'nu') {
      // Skip requester/greeting pronouns: "chị ơi", "anh ơi", "nhà chị", "đặt giúp em", "nhờ anh", "cho em"
      const prev = i > 0 ? tokens[i - 1] : undefined;
      if (
        (f === 'anh' || f === 'chi') &&
        ((next && next.fold === 'oi') ||
          (prev && (prev.fold === 'giup' || prev.fold === 'nho' || prev.fold === 'gui' || prev.fold === 'chao' || prev.fold === 'a' || prev.fold === 'nha' || prev.fold === 'alo')))
      ) {
        continue;
      }
      // If accented "nữ" -> strong female signal unless clearly name
      if (f === 'nu' && /[ữ]/.test(t.clean) && !isLikelyPartOfName(tokens, i)) {
        results.push({
          span: [t.start, t.end],
          tokenStart: i,
          tokenEnd: i + 1,
          gender: 'F',
          strength: 'strong',
          isLegacyAmbiguousChild: false,
          confidence: 0.94,
          reasons: [],
        });
        continue;
      }
      if (isLikelyPartOfName(tokens, i)) continue;

      if (f === 'anh' || f === 'ong') {
        // Accept either when followed by a word OR when isolated inside delimiters (`| anh |`, `(anh)`, `, anh,`)
        const prevIsDelim = !prev || prev.kind === 'punct' || prev.kind === 'tab' || prev.kind === 'nl' || prev.kind === 'blank_nl';
        const nextIsDelim = !next || next.kind === 'punct' || next.kind === 'tab' || next.kind === 'nl' || next.kind === 'blank_nl';
        if ((next && next.kind === 'word' && (VN_SURNAMES.has(next.fold) || next.casing !== 'none')) || (prevIsDelim && nextIsDelim)) {
          results.push({
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            gender: 'M',
            paxType: 'ADT',
            strength: 'weak',
            isLegacyAmbiguousChild: false,
            confidence: 0.88,
            reasons: [],
          });
        }
        continue;
      }
      if (f === 'chi' || f === 'ba' || f === 'co') {
        const prevIsDelim = !prev || prev.kind === 'punct' || prev.kind === 'tab' || prev.kind === 'nl' || prev.kind === 'blank_nl';
        const nextIsDelim = !next || next.kind === 'punct' || next.kind === 'tab' || next.kind === 'nl' || next.kind === 'blank_nl';
        if ((next && next.kind === 'word' && (VN_SURNAMES.has(next.fold) || next.casing !== 'none')) || (prevIsDelim && nextIsDelim)) {
          results.push({
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            gender: 'F',
            paxType: 'ADT',
            strength: 'weak',
            isLegacyAmbiguousChild: false,
            confidence: 0.88,
            reasons: [],
          });
        }
        continue;
      }
      if (f === 'be' || f === 'chau') {
        const prevIsDelim = !prev || prev.kind === 'punct' || prev.kind === 'tab' || prev.kind === 'nl' || prev.kind === 'blank_nl';
        const nextIsDelim = !next || next.kind === 'punct' || next.kind === 'tab' || next.kind === 'nl' || next.kind === 'blank_nl';
        if ((next && next.kind === 'word') || (prevIsDelim && nextIsDelim)) {
          results.push({
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            paxType: 'CHD',
            strength: 'weak',
            isLegacyAmbiguousChild: true,
            confidence: 0.82,
            reasons: [],
          });
        }
        continue;
      }
      if (f === 'nam' || f === 'nu') {
        // Require comma/colon/newline boundary OR end-of-line after a name
        const boundaryBefore =
          !prev || prev.kind === 'punct' || prev.kind === 'nl' || prev.kind === 'blank_nl' ||
          (prev.kind === 'word' && !VN_MIDDLE_WORDS.has(prev.fold) && !VN_SURNAMES.has(prev.fold));
        const boundaryAfter =
          !next || next.kind === 'punct' || next.kind === 'nl' || next.kind === 'blank_nl' ||
          next.kind === 'digits' || next.kind === 'alnum';
        if (boundaryBefore || boundaryAfter) {
          results.push({
            span: [t.start, t.end],
            tokenStart: i,
            tokenEnd: i + 1,
            gender: f === 'nam' ? 'M' : 'F',
            strength: 'weak',
            isLegacyAmbiguousChild: false,
            confidence: 0.86,
            reasons: [],
          });
        }
        continue;
      }
    }

    // 5. Glued title suffix (e.g., "ANMR", "BINMS", "NGUYENMR") -> mark for review
    if (f.length >= 4 && !t.hasAccent) {
      for (const g of GLUED_SUFFIXES) {
        if (f.endsWith(g.suffix) && f.length - g.suffix.length >= 2) {
          // Avoid common English/VN words ending in "mr"/"ms" (rare in ASCII) or "miss" ("dismiss")
          if (g.suffix === 'miss' && !t.clean.endsWith('MISS') && f.length > 7) continue;
          if (g.suffix === 'ms' && ['items', 'terms', 'forms', 'names', 'rooms', 'teams', 'games', 'times'].includes(f)) continue;
          if (g.suffix === 'mr' || g.suffix === 'ms' || g.suffix === 'mrs' || g.suffix === 'mstr' || g.suffix === 'miss') {
            const prefixLen = t.raw.length - g.suffix.length;
            results.push({
              span: [t.start + prefixLen, t.end],
              tokenStart: i,
              tokenEnd: i + 1,
              gender: g.gender,
              paxType: g.paxType,
              strength: 'weak',
              isLegacyAmbiguousChild: !!g.legacyChild,
              confidence: 0.72,
              reasons: ['GLUED_TITLE'],
            });
            break;
          }
        }
      }
    }
  }

  return results;
}
