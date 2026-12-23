/**
 * Text normalization and dual-view accent/case folding with exact raw offset map.
 * Preserves original text untouched so every extracted span maps back to raw offsets.
 */

export interface NormalizedText {
  /** Original input string (not stripped of accents or case). */
  readonly raw: string;
  /** NFC-normalized version with invisible/NBSP whitespace normalized. */
  readonly clean: string;
  /** Maps index in `clean` -> UTF-16 code unit index in `raw`. */
  readonly cleanToRaw: Int32Array;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060]/;

/**
 * Strip Vietnamese diacritics and explicitly map Đ/đ -> D/d, preserving length where possible.
 */
export function foldAscii(input: string): string {
  return input
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Uppercase ASCII form matching LBA `rxFullName = /^[a-zA-Z]+(?: [a-zA-Z]+)+$/`. */
export function toAsciiUpper(input: string): string {
  return input
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

/** Returns true if string contains any non-ASCII Latin diacritic or Đ/đ. */
export function hasVietnameseAccent(input: string): boolean {
  if (/[Đđ]/.test(input)) return true;
  return input !== input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normalize line endings, NBSP, smart quotes/dashes, and zero-width chars while tracking
 * exact UTF-16 offsets back into `raw`.
 */
export function normalizeText(raw: string): NormalizedText {
  const chars: string[] = [];
  const map: number[] = [];

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ZERO_WIDTH_RE.test(ch)) {
      continue;
    }
    if (ch === '\r') {
      if (raw[i + 1] === '\n') {
        continue;
      }
      chars.push('\n');
      map.push(i);
      continue;
    }
    if (ch === '\u00A0' || ch === '\u2002' || ch === '\u2003' || ch === '\u2009') {
      chars.push(' ');
      map.push(i);
      continue;
    }
    if (ch === '\u2013' || ch === '\u2014' || ch === '\u2212') {
      chars.push('-');
      map.push(i);
      continue;
    }
    if (ch === '\u2018' || ch === '\u2019' || ch === '\u02BC') {
      chars.push("'");
      map.push(i);
      continue;
    }
    // Check if combining mark attaches to previous char for NFC accuracy
    const code = ch.charCodeAt(0);
    if (code >= 0x0300 && code <= 0x036f && chars.length > 0) {
      const combined = (chars[chars.length - 1] + ch).normalize('NFC');
      if (combined.length === 1) {
        chars[chars.length - 1] = combined;
        continue;
      }
    }
    chars.push(ch);
    map.push(i);
  }

  // Sentinel end offset
  map.push(raw.length);

  return {
    raw,
    clean: chars.join(''),
    cleanToRaw: Int32Array.from(map),
  };
}

/** Convert a clean [start, end) span back into raw UTF-16 offsets. */
export function toRawSpan(norm: NormalizedText, cleanStart: number, cleanEnd: number): readonly [number, number] {
  const max = norm.cleanToRaw.length - 1;
  const s = Math.max(0, Math.min(cleanStart, max));
  const e = Math.max(s, Math.min(cleanEnd, max));
  return [norm.cleanToRaw[s], norm.cleanToRaw[e]] as const;
}

/** Collapse whitespace and strip stray punctuation around a name string. */
export function cleanNameAscii(input: string): string {
  return toAsciiUpper(input)
    .replace(/['’`-]/g, ' ')
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
