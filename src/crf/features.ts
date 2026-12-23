/**
 * SINGLE-SOURCE-OF-TRUTH CRF feature extractor (v0.2, TypeScript only!).
 * Python (`training/train.py`) trains strictly on features dumped from this module
 * via `scripts/export-features.ts`, guaranteeing 0% train/serve skew.
 */

import {
  DOB_LABEL_WORDS,
  DOC_LABEL_WORDS,
  FLIGHT_LABEL_WORDS,
  GENDER_LABEL_WORDS,
  NAME_LABEL_WORDS,
  PHONE_LABEL_WORDS,
  VN_MIDDLE_WORDS,
  VN_SURNAMES,
} from '../lexicon.ts';
import type { Token } from '../tokenize.ts';

const KINSHIP_WORDS = new Set(['bo', 'me', 'vo', 'chong', 'con', 'ba', 'ong', 'co', 'chu', 'chau', 'be', 'em', 'anh', 'chi']);
const QUOTE_NOISE_WORDS = new Set([
  'dat', 'book', 'booking', 'giup', 'cho', 'voi', 'va', 'check', 'gia', 've', 'bay',
  'alo', 'chao', 'hi', 'hello', 'thanks', 'tks', 'ok', 'oke', 'gui', 'ds', 'danh', 'sach',
  'lien', 'he', 'stk', 'vnd', 'trieu', 'bao', 'nhieu', 'sg', 'hn', 'hcm', 'dn', 'sih', 'ngy', 'chiu',
]);

function sanitizeFeatVal(s: string): string {
  return s
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/ /g, '_')
    .replace(/:/g, '_C_')
    .slice(0, 20);
}

function wordShape(raw: string): string {
  let out = '';
  for (let i = 0; i < Math.min(raw.length, 16); i++) {
    const ch = raw[i];
    if (/\d/.test(ch)) out += 'd';
    else if (/[A-ZĐÀ-Ỹ]/u.test(ch)) out += 'X';
    else if (/[a-zđà-ỹ]/u.test(ch)) out += 'x';
    else out += ch;
  }
  return out.replace(/([dXx])\1{2,}/g, '$1$1+');
}

function tokenHintFlags(t: Token, disableNameLexicon: boolean): string[] {
  const f = t.fold;
  const fs = sanitizeFeatVal(f);
  const feats: string[] = [
    `w=${fs}`,
    `k=${t.kind}`,
    `c=${t.casing}`,
    `sh=${sanitizeFeatVal(wordShape(t.clean))}`,
  ];
  if (t.hasAccent) feats.push('acc=1');
  if (t.kind === 'punct') {
    if (t.clean === '/' || t.clean === '-' || t.clean === "'" || t.clean === '’') {
      feats.push('name_conn=1');
    }
    if (t.clean === ':' || t.clean === ',' || t.clean === '|' || t.clean === ';' || t.clean === '(' || t.clean === ')') {
      feats.push('delim=1');
    }
  }
  if (t.kind === 'word' || t.kind === 'alnum') {
    if (f.length >= 2) {
      feats.push(`p2=${sanitizeFeatVal(f.slice(0, 2))}`);
      feats.push(`s2=${sanitizeFeatVal(f.slice(-2))}`);
    }
    if (f.length >= 3) {
      feats.push(`p3=${sanitizeFeatVal(f.slice(0, 3))}`);
      feats.push(`s3=${sanitizeFeatVal(f.slice(-3))}`);
    }
    if (f.length >= 4) {
      feats.push(`s4=${sanitizeFeatVal(f.slice(-4))}`);
    }
  }
  if (t.kind === 'digits') {
    feats.push(`dl=${Math.min(t.clean.length, 13)}`);
    if (t.clean.length === 12) feats.push('is_d12=1');
    if (t.clean.length === 9) feats.push('is_d9=1');
    if (t.clean.length === 10) feats.push('is_d10=1');
    if (t.clean.length === 8) feats.push('is_d8=1');
    if (t.clean.length === 4) feats.push('is_d4=1');
    if (/^0[35789]\d{8}$/.test(t.clean)) feats.push('is_phone=1');
  }
  if (t.kind === 'alnum') {
    feats.push(`al=${Math.min(t.clean.length, 13)}`);
    if (/^[a-z]{2}\d{1,4}$/.test(f)) feats.push('is_flt=1');
    if (/^p[a-z0-9]{5,12}$/.test(f) && /\d/.test(f)) feats.push('is_pdoc=1');
    if (/^[a-z]{1,2}\d{6,9}$/.test(f)) feats.push('is_pp=1');
    if (/^\d{1,2}[a-z]{3}\d{2,4}$/.test(f)) feats.push('is_gdsdob=1');
  }
  if (NAME_LABEL_WORDS.has(f)) feats.push('lbl_name=1');
  if (DOB_LABEL_WORDS.has(f)) feats.push('lbl_dob=1');
  if (DOC_LABEL_WORDS.has(f)) feats.push('lbl_doc=1');
  if (GENDER_LABEL_WORDS.has(f)) feats.push('lbl_gen=1');
  if (PHONE_LABEL_WORDS.has(f)) feats.push('lbl_ph=1');
  if (FLIGHT_LABEL_WORDS.has(f)) feats.push('lbl_flt=1');
  if (['mr', 'ms', 'mrs', 'mstr', 'miss', 'male', 'female', 'adt', 'chd', 'inf'].includes(f)) {
    feats.push('strong_title=1');
  }
  if (['anh', 'chi', 'ong', 'ba', 'co', 'chu', 'be', 'em', 'nam', 'nu'].includes(f)) {
    feats.push('weak_title=1');
  }
  if (KINSHIP_WORDS.has(f)) feats.push('kin=1');
  if (QUOTE_NOISE_WORDS.has(f)) feats.push('prose=1');
  if (!disableNameLexicon) {
    if (VN_SURNAMES.has(f)) feats.push('vn_sur=1');
    if (VN_MIDDLE_WORDS.has(f)) feats.push('vn_mid=1');
  }
  return feats;
}

/**
 * Extract feature lists for every token in `tokens`.
 * Context window ±2 + line-level layout summaries + token-pair bigrams.
 */
export function extractSequenceFeatures(
  tokens: readonly Token[],
  disableNameLexicon = false,
): string[][] {
  const base = tokens.map(t => tokenHintFlags(t, disableNameLexicon));

  // Precompute per-line stats (token count, has digits/dob/doc/colon)
  const lineLen = new Map<number, number>();
  const lineHasD12 = new Map<number, boolean>();
  const lineHasColon = new Map<number, boolean>();
  const lineHasSlash = new Map<number, boolean>();
  for (const tk of tokens) {
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') continue;
    lineLen.set(tk.lineIdx, (lineLen.get(tk.lineIdx) ?? 0) + 1);
    if (tk.kind === 'digits' && (tk.clean.length === 12 || tk.clean.length === 9)) lineHasD12.set(tk.lineIdx, true);
    if (tk.kind === 'punct' && tk.clean === ':') lineHasColon.set(tk.lineIdx, true);
    if (tk.kind === 'punct' && tk.clean === '/') lineHasSlash.set(tk.lineIdx, true);
  }

  const out: string[][] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const feats: string[] = [`b`, ...base[i]];
    const ll = lineLen.get(tk.lineIdx) ?? 1;
    feats.push(`col0=${tk.colIdx === 0 ? 1 : 0}`);
    feats.push(`tabc=${Math.min(tk.tabColIdx, 6)}`);
    feats.push(`llb=${ll <= 3 ? 's' : ll <= 8 ? 'm' : 'l'}`);
    if (lineHasD12.get(tk.lineIdx)) feats.push('ln_doc=1');
    if (lineHasColon.get(tk.lineIdx)) feats.push('ln_col=1');
    if (lineHasSlash.get(tk.lineIdx)) feats.push('ln_sl=1');
    if (i === 0) feats.push('BOS');
    if (i === tokens.length - 1) feats.push('EOS');

    for (const off of [-2, -1, 1, 2] as const) {
      const j = i + off;
      const pfx = off < 0 ? `m${-off}:` : `p${off}:`;
      if (j < 0 || j >= tokens.length) {
        feats.push(`${pfx}PAD`);
        continue;
      }
      const nt = tokens[j];
      feats.push(`${pfx}w=${sanitizeFeatVal(nt.fold).slice(0, 16)}`);
      feats.push(`${pfx}k=${nt.kind}`);
      feats.push(`${pfx}c=${nt.casing}`);
      for (const h of base[j]) {
        if (
          h.startsWith('lbl_') ||
          h.startsWith('strong_') ||
          h.startsWith('weak_') ||
          h.startsWith('is_') ||
          h.startsWith('vn_') ||
          h === 'name_conn=1' ||
          h === 'delim=1' ||
          h === 'kin=1' ||
          h === 'prose=1'
        ) {
          feats.push(`${pfx}${h}`);
        }
      }
    }

    // Immediate token bigrams
    if (i > 0) {
      feats.push(`bg=${tokens[i - 1].kind}_${tk.kind}`);
      feats.push(`wbg=${sanitizeFeatVal(tokens[i - 1].fold).slice(0, 8)}_${sanitizeFeatVal(tk.fold).slice(0, 8)}`);
    }
    if (i + 1 < tokens.length) {
      feats.push(`fbg=${tk.kind}_${tokens[i + 1].kind}`);
    }

    out.push(feats);
  }

  return out;
}
