/**
 * Dual-view Unicode-safe tokenizer (v0.2).
 * - Never uses JS `\b` on Vietnamese characters.
 * - Preserves explicit `tab`, `nl`, and `blank_nl` tokens so Excel/table layouts stay intact.
 * - Prevents GDS line-number prefixes (`1.1NGUYEN`, `NM1NGUYEN`, `1NGUYEN`) from fusing into names.
 */

import { foldAscii, hasVietnameseAccent, normalizeText, toRawSpan } from './normalize.ts';
import type { NormalizedText } from './normalize.ts';

export type TokenKind = 'word' | 'digits' | 'alnum' | 'punct' | 'tab' | 'nl' | 'blank_nl';

export interface Token {
  readonly index: number;
  readonly raw: string;
  readonly clean: string;
  readonly fold: string;
  readonly kind: TokenKind;
  readonly start: number; // raw UTF-16 start (inclusive)
  readonly end: number; // raw UTF-16 end (exclusive)
  readonly lineIdx: number;
  readonly colIdx: number;
  readonly tabColIdx: number;
  readonly hasAccent: boolean;
  readonly casing: 'upper' | 'lower' | 'title' | 'mixed' | 'none';
  readonly spaceBefore: boolean;
  readonly spaceAfter: boolean;
}

export interface TokenizedDoc {
  readonly norm: NormalizedText;
  readonly tokens: readonly Token[];
  readonly lines: readonly string[];
}

// Note: no `/v` flag (verified compatible with LBA hermesc).
const TOKEN_RE =
  /\n+|\t+|[\p{L}\p{M}]+|\d+|\p{Emoji_Presentation}|[^\s\p{L}\p{M}\d]/gu;

function detectCasing(s: string): Token['casing'] {
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (!letters) return 'none';
  const upper = letters.toUpperCase();
  const lower = letters.toLowerCase();
  if (letters === upper && letters !== lower) return 'upper';
  if (letters === lower && letters !== upper) return 'lower';
  if (
    letters[0] === upper[0] &&
    letters.slice(1) === lower.slice(1) &&
    letters.length > 1
  ) {
    return 'title';
  }
  return 'mixed';
}

function classifyRaw(raw: string): TokenKind {
  if (raw[0] === '\n') {
    return raw.length >= 2 ? 'blank_nl' : 'nl';
  }
  if (raw[0] === '\t') return 'tab';
  if (/^\d+$/.test(raw)) return 'digits';
  if (/^[\p{L}\p{M}]+$/u.test(raw)) return 'word';
  return 'punct';
}

interface RawPiece {
  clean: string;
  cStart: number;
  cEnd: number;
  kind: TokenKind;
}

/**
 * Merge immediately-adjacent word+digit pieces (`VN210`, `P1234567`, `15MAR1995`, `CCCD001095123456`)
 * into `alnum` tokens, EXCEPT GDS passenger prefixes (`1NGUYEN`, `1.1NGUYEN`, `NM1NGUYEN`).
 */
function mergeAlnumPieces(pieces: RawPiece[], clean: string): RawPiece[] {
  const merged: RawPiece[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const cur = pieces[i];
    if (cur.kind === 'word' || cur.kind === 'digits') {
      let endIdx = i;
      let hasLetter = cur.kind === 'word';
      let hasDigit = cur.kind === 'digits';
      while (endIdx + 1 < pieces.length) {
        const next = pieces[endIdx + 1];
        const adjacent = next.cStart === pieces[endIdx].cEnd;
        if (!adjacent || (next.kind !== 'word' && next.kind !== 'digits')) {
          break;
        }
        hasLetter = hasLetter || next.kind === 'word';
        hasDigit = hasDigit || next.kind === 'digits';
        endIdx++;
      }
      if (endIdx > i && hasLetter && hasDigit) {
        const cStart = cur.cStart;
        const cEnd = pieces[endIdx].cEnd;
        const combined = clean.slice(cStart, cEnd);
        // Keep GDS prefixes separate: "1NGUYEN", "1.1TRAN" (digit-before-letter), or "NM1NGUYEN"
        const isLineStart =
          merged.length === 0 ||
          merged[merged.length - 1].kind === 'nl' ||
          merged[merged.length - 1].kind === 'blank_nl' ||
          merged[merged.length - 1].kind === 'tab';
        if (isLineStart && /^(?:NM\d+|\d+)[A-Za-zÀ-ỹ]{2,}$/u.test(combined)) {
          // Do NOT merge: emit separate pieces
          merged.push(cur);
          continue;
        }
        merged.push({
          clean: combined,
          cStart,
          cEnd,
          kind: 'alnum',
        });
        i = endIdx;
        continue;
      }
    }
    merged.push(cur);
  }
  return merged;
}

export function tokenize(rawInput: string): TokenizedDoc {
  const norm = normalizeText(rawInput);
  const { clean } = norm;
  const rawPieces: RawPiece[] = [];

  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(clean)) !== null) {
    const text = m[0];
    const kind = classifyRaw(text);
    rawPieces.push({
      clean: text,
      cStart: m.index,
      cEnd: m.index + text.length,
      kind,
    });
  }

  // Collapse whitespace-only lines into blank_nl
  const collapsedPieces: RawPiece[] = [];
  for (let i = 0; i < rawPieces.length; i++) {
    const p = rawPieces[i];
    if (
      p.kind === 'nl' &&
      collapsedPieces.length > 0 &&
      (collapsedPieces[collapsedPieces.length - 1].kind === 'nl' ||
        collapsedPieces[collapsedPieces.length - 1].kind === 'blank_nl')
    ) {
      const prev = collapsedPieces[collapsedPieces.length - 1];
      collapsedPieces[collapsedPieces.length - 1] = {
        clean: '\n\n',
        cStart: prev.cStart,
        cEnd: p.cEnd,
        kind: 'blank_nl',
      };
      continue;
    }
    collapsedPieces.push(p);
  }

  const pieces = mergeAlnumPieces(collapsedPieces, clean);
  const tokens: Token[] = [];
  let lineIdx = 0;
  let colIdx = 0;
  let tabColIdx = 0;

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const prev = i > 0 ? pieces[i - 1] : null;
    const next = i + 1 < pieces.length ? pieces[i + 1] : null;
    const [rStart, rEnd] = toRawSpan(norm, p.cStart, p.cEnd);
    const spaceBefore = prev ? p.cStart > prev.cEnd : false;
    const spaceAfter = next ? next.cStart > p.cEnd : false;

    tokens.push({
      index: i,
      raw: norm.raw.slice(rStart, rEnd),
      clean: p.clean,
      fold: p.kind === 'nl' || p.kind === 'blank_nl' || p.kind === 'tab' ? p.clean : foldAscii(p.clean),
      kind: p.kind,
      start: rStart,
      end: rEnd,
      lineIdx,
      colIdx,
      tabColIdx,
      hasAccent: p.kind === 'word' || p.kind === 'alnum' ? hasVietnameseAccent(p.clean) : false,
      casing: p.kind === 'word' || p.kind === 'alnum' ? detectCasing(p.clean) : 'none',
      spaceBefore,
      spaceAfter,
    });

    if (p.kind === 'nl') {
      lineIdx += 1;
      colIdx = 0;
      tabColIdx = 0;
    } else if (p.kind === 'blank_nl') {
      lineIdx += 2;
      colIdx = 0;
      tabColIdx = 0;
    } else if (p.kind === 'tab') {
      tabColIdx += 1;
      colIdx += 1;
    } else {
      colIdx += 1;
    }
  }

  return {
    norm,
    tokens,
    lines: clean.split('\n'),
  };
}
