/**
 * O(1) static Factored Character Embedding decomposition for Vietnamese + international names.
 * Zero `.normalize('NFD')` calls at inference time (preserves Vietnamese tones like `Hân` vs `hạn`
 * while sharing base letters across uppercase / lowercase / unaccented variants).
 */

import type { Token } from '../tokenize.ts';
import { MAX_CHARS_PER_TOKEN, TOKEN_META_DIM } from './types.ts';

// Packed factor code: base | (case << 6) | (mod << 8) | (tone << 11) | (script << 14)
const CHAR_TABLE = new Map<number, number>();

function pack(base: number, caze: number, mod: number, tone: number, script: number): number {
  return base | (caze << 6) | (mod << 8) | (tone << 11) | (script << 14);
}

function register(ch: string, base: number, caze: number, mod: number, tone: number, script: number): void {
  CHAR_TABLE.set(ch.charCodeAt(0), pack(base, caze, mod, tone, script));
}

// ASCII a-z / A-Z
for (let i = 0; i < 26; i++) {
  register(String.fromCharCode(97 + i), 1 + i, 1, 0, 0, 0);
  register(String.fromCharCode(65 + i), 1 + i, 2, 0, 0, 0);
}
// Digits 0-9
for (let i = 0; i < 10; i++) {
  register(String.fromCharCode(48 + i), 27 + i, 0, 0, 0, 0);
}
// Key structural punctuation & whitespace
const PUNCT_MAP: readonly [string, number][] = [
  ['/', 37], ['-', 38], ["'", 39], ['’', 39], [':', 40], [',', 41],
  ['.', 42], ['|', 43], ['\t', 44], ['\n', 45], ['(', 46], [')', 46],
  ['@', 47],
];
for (const [ch, id] of PUNCT_MAP) register(ch, id, 0, 0, 0, 0);

// Complete Vietnamese precomposed Latin table (base, mod, tone)
// mod: 0=none, 1=ă, 2=â/ê/ô, 3=ơ/ư, 4=đ
// tone: 0=none, 1=huyền, 2=sắc, 3=hỏi, 4=ngã, 5=nặng
const VN_ROWS: readonly [string, number, number][] = [
  ['aàáảãạ', 1, 0],
  ['ăằắẳẵặ', 1, 1],
  ['âầấẩẫậ', 1, 2],
  ['eèéẻẽẹ', 5, 0],
  ['êềếểễệ', 5, 2],
  ['iìíỉĩị', 9, 0],
  ['oòóỏõọ', 15, 0],
  ['ôồốổỗộ', 15, 2],
  ['ơờớởỡợ', 15, 3],
  ['uùúủũụ', 21, 0],
  ['ưừứửữự', 21, 3],
  ['yỳýỷỹỵ', 25, 0],
];
for (const [chars, base, mod] of VN_ROWS) {
  for (let tone = 0; tone < chars.length; tone++) {
    const lo = chars[tone];
    const hi = lo.toUpperCase();
    // Skip plain ASCII letters already registered with script=0 (tones=0, mod=0)
    if (mod === 0 && tone === 0) continue;
    register(lo, base, 1, mod, tone, 1);
    register(hi, base, 2, mod, tone, 1);
  }
}
// Vietnamese Đ / đ
register('đ', 4, 1, 4, 0, 1);
register('Đ', 4, 2, 4, 0, 1);

// Common European Latin extensions (fallback script=2)
const LATIN_EXT: readonly [string, number][] = [
  ['ä', 1], ['ë', 5], ['ï', 9], ['ö', 15], ['ü', 21],
  ['å', 1], ['æ', 1], ['ç', 3], ['ñ', 14], ['ø', 15],
  ['ł', 12], ['ß', 19], ['š', 19], ['ž', 26], ['č', 3],
];
for (const [lo, base] of LATIN_EXT) {
  register(lo, base, 1, 0, 0, 2);
  const hi = lo.toUpperCase();
  if (hi.length === 1) register(hi, base, 2, 0, 0, 2);
}

const UNKNOWN_PACKED = pack(47, 0, 0, 0, 0);

/** Return packed factor for a single Unicode code point (O(1) Map lookup). */
export function lookupCharFactor(codePoint: number): number {
  return CHAR_TABLE.get(codePoint) ?? UNKNOWN_PACKED;
}

export interface EncodedTokenChars {
  readonly base: Uint8Array;
  readonly caze: Uint8Array;
  readonly mod: Uint8Array;
  readonly tone: Uint8Array;
  readonly script: Uint8Array;
  readonly length: number;
}

// Reusable scratch array for code-point extraction (zero per-token allocations for typical tokens).
const cpScratch: number[] = [];

function extractCodePoints(clean: string): number {
  cpScratch.length = 0;
  const n = clean.length;
  for (let i = 0; i < n; ) {
    const cp = clean.codePointAt(i)!;
    cpScratch.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return cpScratch.length;
}

/** Count Unicode code points without allocating a string/array (matches Python `len()`). */
export function countCodePoints(s: string): number {
  let count = 0;
  const n = s.length;
  for (let i = 0; i < n; ) {
    const cp = s.codePointAt(i)!;
    count++;
    i += cp > 0xffff ? 2 : 1;
  }
  return count;
}

/**
 * Zero-allocation variant of `encodeTokenChars` (matches Python code-point indexing exactly,
 * fixing astral-plane emoji skew where UTF-16 `.length` differs from Python `len()`).
 * Longer tokens keep 12 leading + 4 trailing code points so glued suffixes (`NGUYENMR`) survive.
 */
export function encodeTokenCharsInto(
  clean: string,
  base: Uint8Array,
  caze: Uint8Array,
  mod: Uint8Array,
  tone: Uint8Array,
  script: Uint8Array,
): number {
  base.fill(0);
  caze.fill(0);
  mod.fill(0);
  tone.fill(0);
  script.fill(0);

  const n = extractCodePoints(clean);
  if (n <= MAX_CHARS_PER_TOKEN) {
    for (let i = 0; i < n; i++) {
      const p = lookupCharFactor(cpScratch[i]);
      base[i] = p & 63;
      caze[i] = (p >> 6) & 3;
      mod[i] = (p >> 8) & 7;
      tone[i] = (p >> 11) & 7;
      script[i] = (p >> 14) & 3;
    }
    return n;
  }
  for (let i = 0; i < 12; i++) {
    const p = lookupCharFactor(cpScratch[i]);
    base[i] = p & 63;
    caze[i] = (p >> 6) & 3;
    mod[i] = (p >> 8) & 7;
    tone[i] = (p >> 11) & 7;
    script[i] = (p >> 14) & 3;
  }
  for (let i = 0; i < 4; i++) {
    const p = lookupCharFactor(cpScratch[n - 4 + i]);
    const idx = 12 + i;
    base[idx] = p & 63;
    caze[idx] = (p >> 6) & 3;
    mod[idx] = (p >> 8) & 7;
    tone[idx] = (p >> 11) & 7;
    script[idx] = (p >> 14) & 3;
  }
  return MAX_CHARS_PER_TOKEN;
}

export function encodeTokenChars(clean: string): EncodedTokenChars {
  const base = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const caze = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const mod = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const tone = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const script = new Uint8Array(MAX_CHARS_PER_TOKEN);
  const length = encodeTokenCharsInto(clean, base, caze, mod, tone, script);
  return { base, caze, mod, tone, script, length };
}

const KIND_IDX: Readonly<Record<Token['kind'], number>> = {
  word: 0,
  digits: 1,
  alnum: 2,
  punct: 3,
  tab: 4,
  nl: 5,
  blank_nl: 6,
};

const CASE_IDX: Readonly<Record<Token['casing'], number>> = {
  none: 0,
  lower: 1,
  upper: 2,
  title: 3,
  mixed: 4,
};

/**
 * Dictionary-free 16-dim token structural metadata vector:
 *  [0..6]   kind one-hot (7)
 *  [7..11]  casing one-hot (5)
 *  [12]     log1p(len) / 3
 *  [13]     digit ratio
 *  [14]     spaceBefore (0/1)
 *  [15]     spaceAfter (0/1)
 */
export function encodeTokenMeta(t: Token, out: Float32Array, offset: number): void {
  for (let i = 0; i < TOKEN_META_DIM; i++) out[offset + i] = 0;
  out[offset + KIND_IDX[t.kind]] = 1;
  out[offset + 7 + CASE_IDX[t.casing]] = 1;
  const len = countCodePoints(t.clean);
  out[offset + 12] = Math.min(1.5, Math.log1p(len) / 3);
  let digits = 0;
  for (let i = 0; i < t.clean.length; i++) {
    const c = t.clean.charCodeAt(i);
    if (c >= 48 && c <= 57) digits++;
  }
  out[offset + 13] = len > 0 ? digits / len : 0;
  out[offset + 14] = t.spaceBefore ? 1 : 0;
  out[offset + 15] = t.spaceAfter ? 1 : 0;
}

/**
 * Pairwise geometric feature vector `f_pair(attrSpan, nameSpan)` (10 dims) for Biaffine Head 3:
 *  [0] same_line
 *  [1] delta_line clamped/scaled [-1..1]
 *  [2] delta_tok_signed clamped/scaled [-1..1]
 *  [3] same_tab_col
 *  [4] ordinal_match (nth attr of same kind === nth name)
 *  [5] is_before (attr starts before name)
 *  [6] attr_kind == TITLE
 *  [7] attr_kind == DOB
 *  [8] attr_kind == DOC
 *  [9] has_blank_line_between
 */
export function computePairFeatures(
  attrLine: number,
  attrTokStart: number,
  attrTabCol: number,
  attrOrdinal: number,
  attrKind: 0 | 1 | 2,
  nameLine: number,
  nameTokStart: number,
  nameTabCol: number,
  nameOrdinal: number,
  hasBlankBetween: boolean,
  out: Float32Array,
  offset: number,
): void {
  const dLine = attrLine - nameLine;
  const dTok = attrTokStart - nameTokStart;
  out[offset + 0] = dLine === 0 ? 1 : 0;
  out[offset + 1] = Math.max(-1, Math.min(1, dLine / 8));
  out[offset + 2] = Math.max(-1, Math.min(1, dTok / 16));
  out[offset + 3] = attrTabCol === nameTabCol ? 1 : 0;
  out[offset + 4] = attrOrdinal === nameOrdinal ? 1 : 0;
  out[offset + 5] = dTok < 0 ? 1 : 0;
  out[offset + 6] = attrKind === 0 ? 1 : 0;
  out[offset + 7] = attrKind === 1 ? 1 : 0;
  out[offset + 8] = attrKind === 2 ? 1 : 0;
  out[offset + 9] = hasBlankBetween ? 1 : 0;
}
