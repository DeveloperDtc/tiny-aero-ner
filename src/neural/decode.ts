/**
 * Track B AI-First Entry Point (`parsePassengersNeural`).
 * Zero surname/stopword/title dictionaries, zero `name.ts`/`title.ts`/`table.ts` rules!
 * Runs deterministic GDS wire-protocol parser (`tryParseGds`) -> `HierSepCNN_CRF`
 * (pure-TS INT8 unpacked once, safe blank-line chunking) -> 1-to-1 bipartite Biaffine
 * assignment (validate-BEFORE-link!) -> deterministic calendar/CCCD/age validators.
 */

import { tryParseGds } from '../parsers/gds.ts';
import { tokenize } from '../tokenize.ts';
import type { Token } from '../tokenize.ts';
import type {
  DocTypeCode,
  FieldResult,
  GenderCode,
  ParseOptions,
  ParseResult,
  PassengerData,
  PassengerFields,
  PassengerResult,
  PaxTypeCode,
  ReasonCode,
  Span,
  UnassignedSpan,
} from '../types.ts';
import { inferPaxTypeFromDob, isFlightDateBoundaryRisk } from '../validate.ts';
import { loadNeuralModel, runNeuralModel } from './model.ts';
import type { LoadedNeuralModel, NeuralPrediction, NeuralSpan } from './model.ts';
import { parseNeuralDateSpan, parseNeuralDocSpan, parseNeuralNameSpan } from './parse-fields.ts';
import { TITLE_GENDER_LABELS, TITLE_TYPE_LABELS } from './types.ts';
import { NEURAL_WEIGHTS_BASE64 } from './weights.generated.ts';

let cachedNeural: LoadedNeuralModel | null = null;
function getNeuralModel(): LoadedNeuralModel {
  if (!cachedNeural) cachedNeural = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
  return cachedNeural;
}

const TAU_BIO_ACCEPT = 0.72;
const TAU_TITLE_ATTR = 0.80; // Consensus safety clamp: never hallucinate gender for Bé/INF
const TAU_LINK_ACCEPT = 0.60;
const MAX_CHUNK_TOKENS = 256; // Matches `dataset.py` training window; keeps worst-case runtime linear!
const HARD_MAX_TOKENS = 512; // Matches `Pnr2Engine::MAX_SEQ_TOKENS` so C++ Nitro never rejects a chunk!

function missingField<T>(): FieldResult<T> {
  return { status: 'missing', reasons: [] };
}

function getDefaultTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function hasPassportCueBefore(tokens: readonly Token[], tStart: number, rawLower: string): boolean {
  const lo = Math.max(0, tStart - 4);
  const parts: string[] = [];
  for (let i = lo; i < tStart; i++) {
    const tk = tokens[i];
    if (tk.kind === 'blank_nl') {
      parts.length = 0;
      continue;
    }
    if (tk.kind === 'word') parts.push(tk.fold);
  }
  const ctx = parts.join(' ');
  if (/\b(?:hc|pp|passport|ho chieu|doc no|so hc)\b/.test(ctx)) return true;
  // Also respect explicit table header column mentioning passport / hộ chiếu
  if (/\b(?:passport|ho\s*chieu)\b/.test(rawLower.slice(0, 120))) return true;
  return false;
}

function hasCmndCueBefore(tokens: readonly Token[], tStart: number): boolean {
  const lo = Math.max(0, tStart - 3);
  for (let i = lo; i < tStart; i++) {
    const tk = tokens[i];
    if (tk.kind === 'blank_nl' || tk.kind === 'nl') continue;
    if (tk.kind === 'word' && (tk.fold === 'cmnd' || tk.fold === 'cmt')) return true;
  }
  return false;
}

function hasNonDobDateCueBefore(tokens: readonly Token[], tStart: number): boolean {
  const lo = Math.max(0, tStart - 4);
  const parts: string[] = [];
  for (let i = lo; i < tStart; i++) {
    const tk = tokens[i];
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') {
      parts.length = 0;
      continue;
    }
    if (tk.kind === 'word') parts.push(tk.fold);
  }
  const ctx = parts.join(' ');
  return /\b(?:ngay cap|cap ngay|doi|issued|ngay het han|het han|exp|expiry|hsd|han su dung)\b/.test(ctx);
}

/** Deterministic domain guard: never accept bank account / tax code / order / customer IDs as passenger CCCD/Passport! */
function hasNonDocNumberCueBefore(tokens: readonly Token[], tStart: number): boolean {
  const lo = Math.max(0, tStart - 4);
  const parts: string[] = [];
  for (let i = lo; i < tStart; i++) {
    const tk = tokens[i];
    if (tk.kind === 'nl' || tk.kind === 'blank_nl') {
      parts.length = 0;
      continue;
    }
    if (tk.kind === 'word') parts.push(tk.fold);
  }
  const ctx = parts.join(' ');
  return /\b(?:stk|so tai khoan|tai khoan|mst|ma so thue|ma don|ma kh|ma khach|pnr|ma dat cho|ma giao dich|chuyen khoan|vietcombank|techcombank|bidv|agribank|acb|mbbank|vpbank|tpbank|sacombank)\b/.test(ctx);
}

function isAmbiguousChildTitle(tokens: readonly Token[], sp: NeuralSpan): boolean {
  const len = sp.tEnd - sp.tStart;
  if (len === 1) {
    const f = tokens[sp.tStart].fold;
    return f === 'mstr' || f === 'miss' || f === 'be';
  }
  if (len === 2 && tokens[sp.tStart].fold === 'be') {
    const f2 = tokens[sp.tStart + 1].fold;
    return f2 === 'trai' || f2 === 'gai';
  }
  return false;
}

function shiftSpan(sp: Span | undefined, off: number): Span | undefined {
  return sp ? [sp[0] + off, sp[1] + off] : undefined;
}

function shiftPassengerSpan(p: PassengerResult, off: number): PassengerResult {
  const f = p.fields;
  const sf = <T,>(fr: FieldResult<T>): FieldResult<T> => (fr.span ? { ...fr, span: shiftSpan(fr.span, off) } : fr);
  return {
    ...p,
    sourceSpan: [p.sourceSpan[0] + off, p.sourceSpan[1] + off],
    fields: {
      fullName: sf(f.fullName),
      surname: sf(f.surname),
      givenName: sf(f.givenName),
      gender: sf(f.gender),
      type: sf(f.type),
      birthday: sf(f.birthday),
      documentType: sf(f.documentType),
      documentCode: sf(f.documentCode),
    },
  };
}

/**
 * Split oversized inputs on blank-line or newline boundaries using real `tokenize()` counts
 * so every chunk stays strictly within `HARD_MAX_TOKENS` (matching `Pnr2Engine::MAX_SEQ_TOKENS`).
 */
function splitRawIntoChunks(rawInput: string): Array<{ text: string; startOffset: number }> {
  const chunks: Array<{ text: string; startOffset: number }> = [];
  const pushPiece = (start: number, end: number) => {
    const slice = rawInput.slice(start, end);
    if (!slice.trim()) return;
    const toks = tokenize(slice).tokens;
    if (toks.length <= HARD_MAX_TOKENS) {
      chunks.push({ text: slice, startOffset: start });
      return;
    }
    // Single line exceeds HARD_MAX_TOKENS (e.g. giant minified paste) -> split at real token offsets.
    let segStart = start;
    for (let i = MAX_CHUNK_TOKENS; i < toks.length; i += MAX_CHUNK_TOKENS) {
      const splitAt = start + toks[i].start;
      const part = rawInput.slice(segStart, splitAt);
      if (part.trim()) chunks.push({ text: part, startOffset: segStart });
      segStart = splitAt;
    }
    const last = rawInput.slice(segStart, end);
    if (last.trim()) chunks.push({ text: last, startOffset: segStart });
  };

  const lines = rawInput.split(/(\r?\n)/);
  let curStart = 0;
  let curEnd = 0;
  let curToks = 0;
  let offset = 0;

  for (let i = 0; i < lines.length; i += 2) {
    const lineText = lines[i];
    const delim = lines[i + 1] ?? '';
    const pieceLen = lineText.length + delim.length;
    const lineToks = lineText.trim() ? tokenize(lineText).tokens.length + 1 : 1;
    if (curToks > 0 && curToks + lineToks > MAX_CHUNK_TOKENS) {
      pushPiece(curStart, curEnd);
      curStart = offset;
      curToks = 0;
    }
    curEnd = offset + pieceLen;
    curToks += lineToks;
    offset += pieceLen;
  }
  pushPiece(curStart, curEnd);
  return chunks;
}

interface ParsedDobCand {
  span: NeuralSpan;
  rawSpan: Span;
  parsed: ReturnType<typeof parseNeuralDateSpan>;
  probs: Float32Array;
  linkIdx: number;
}

interface ParsedDocCand {
  span: NeuralSpan;
  rawSpan: Span;
  parsed: ReturnType<typeof parseNeuralDocSpan>;
  probs: Float32Array;
  linkIdx: number;
}

function assignOneToOne<T extends { probs: Float32Array; span: NeuralSpan }>(
  cands: readonly T[],
  nameLines: readonly number[],
  tokens: readonly Token[],
  isColumnPaste: boolean,
  allowOverrideNone: boolean,
): Array<{ paxIdx: number; cand: T; linkConf: number }> {
  const numNames = nameLines.length;
  // Count how many names sit on each line (for safe unambiguous same-line geometric binding!)
  const namesPerLine = new Map<number, number>();
  for (const ln of nameLines) namesPerLine.set(ln, (namesPerLine.get(ln) ?? 0) + 1);

  const pairs: Array<{ ci: number; ni: number; score: number; rawProb: number }> = [];
  for (let ci = 0; ci < cands.length; ci++) {
    const probs = cands[ci].probs;
    const noneProb = probs[numNames] ?? 0;
    const attrLine = tokens[cands[ci].span.tStart].lineIdx;
    const hasUniqueSameLineName = !isColumnPaste && namesPerLine.get(attrLine) === 1;
    for (let ni = 0; ni < numNames; ni++) {
      const p = probs[ni];
      const sameLine = nameLines[ni] === attrLine;
      // Structural safety: when a list has 1 name on a line, a phantom name above shifting
      // `nameOrdinal` must NEVER let an attr cross lines onto the previous passenger!
      if (hasUniqueSameLineName && sameLine) {
        pairs.push({ ci, ni, score: 2 + p, rawProb: Math.max(p, 0.85) });
      } else if (hasUniqueSameLineName && !sameLine) {
        continue;
      } else if (allowOverrideNone || p >= noneProb) {
        pairs.push({ ci, ni, score: p, rawProb: p });
      }
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.ci - b.ci || a.ni - b.ni);
  const usedC = new Set<number>();
  const usedN = new Set<number>();
  const assigned: Array<{ paxIdx: number; cand: T; linkConf: number }> = [];
  for (const pr of pairs) {
    if (usedC.has(pr.ci) || usedN.has(pr.ni)) continue;
    usedC.add(pr.ci);
    usedN.add(pr.ni);
    assigned.push({ paxIdx: pr.ni, cand: cands[pr.ci], linkConf: pr.rawProb });
  }
  return assigned;
}

export type NeuralPredictor = (tokens: readonly Token[]) => NeuralPrediction;

function defaultNeuralPredictor(tokens: readonly Token[]): NeuralPrediction {
  return runNeuralModel(getNeuralModel(), tokens);
}

function parseSingleChunkNeural(
  rawInput: string,
  todayIso: string,
  flightDateIso: string,
  flightDateDefaulted: boolean,
  predictor: NeuralPredictor,
): ParseResult {
  const doc = tokenize(rawInput);
  const { tokens, norm } = doc;
  const rawLower = norm.raw.toLowerCase();
  const pred = predictor(tokens);

  const rawNameSpans = pred.spans.filter(s => s.label === 'NAME');
  const titleSpans = pred.spans.filter(s => s.label === 'TITLE');
  const unassigned: UnassignedSpan[] = [];
  const warnings = new Set<ReasonCode>();

  // Filter out empty / punctuation-only NAME spans so we never emit ghost missing-name records!
  const nameEntries: Array<{ origIdx: number; span: NeuralSpan; parsed: ReturnType<typeof parseNeuralNameSpan>; rawSpan: Span }> = [];
  const origToFilteredName = new Map<number, number>();
  for (let i = 0; i < rawNameSpans.length; i++) {
    const ns = rawNameSpans[i];
    const rSpan: Span = [tokens[ns.tStart].start, tokens[ns.tEnd - 1].end];
    const parsed = parseNeuralNameSpan(norm.raw.slice(rSpan[0], rSpan[1]));
    if (!parsed.fullName) continue;
    origToFilteredName.set(i, nameEntries.length);
    nameEntries.push({ origIdx: i, span: ns, parsed, rawSpan: rSpan });
  }

  const dateOtherSpans: NeuralSpan[] = [];
  for (const sp of pred.spans) {
    if (sp.label === 'DATE_OTHER') {
      dateOtherSpans.push(sp);
      const rSpan: Span = [tokens[sp.tStart].start, tokens[sp.tEnd - 1].end];
      unassigned.push({ text: norm.raw.slice(rSpan[0], rSpan[1]), span: rSpan, kind: 'date_non_dob' });
    } else if (sp.label === 'CONTACT_NAME') {
      const rSpan: Span = [tokens[sp.tStart].start, tokens[sp.tEnd - 1].end];
      unassigned.push({ text: norm.raw.slice(rSpan[0], rSpan[1]), span: rSpan, kind: 'noise' });
    }
  }

  // Validate DOB & DOC candidates *BEFORE* link assignment (stops phones/times/DOI from evicting real CCCD/DOB!)
  const validDobCands: ParsedDobCand[] = [];
  const invalidDobCands: ParsedDobCand[] = [];
  const validDocCands: ParsedDocCand[] = [];
  const dobSpansAll: NeuralSpan[] = [];
  const docSpansAll: NeuralSpan[] = [];

  for (let li = 0; li < pred.links.length; li++) {
    const lk = pred.links[li];
    const rSpan: Span = [tokens[lk.attrSpan.tStart].start, tokens[lk.attrSpan.tEnd - 1].end];
    const text = norm.raw.slice(rSpan[0], rSpan[1]);
    if (lk.attrKind === 1) {
      const parsed = parseNeuralDateSpan(text, todayIso, {
        hasNonDobCue: hasNonDobDateCueBefore(tokens, lk.attrSpan.tStart),
      });
      if (parsed.iso) {
        validDobCands.push({ span: lk.attrSpan, rawSpan: rSpan, parsed, probs: lk.probs, linkIdx: li });
        dobSpansAll.push(lk.attrSpan);
      } else if (parsed.notDob) {
        unassigned.push({ text, span: rSpan, kind: 'date_non_dob' });
      } else {
        // Real calendar-invalid date like `29/02/2023` -> keep for INVALID_DOB review!
        invalidDobCands.push({ span: lk.attrSpan, rawSpan: rSpan, parsed, probs: lk.probs, linkIdx: li });
        dobSpansAll.push(lk.attrSpan);
      }
    } else if (lk.attrKind === 2) {
      if (hasNonDocNumberCueBefore(tokens, lk.attrSpan.tStart)) {
        unassigned.push({ text, span: rSpan, kind: 'noise' });
        continue;
      }
      const parsed = parseNeuralDocSpan(
        text,
        hasPassportCueBefore(tokens, lk.attrSpan.tStart, rawLower),
        hasCmndCueBefore(tokens, lk.attrSpan.tStart),
      );
      if (parsed.docType && parsed.docCode) {
        validDocCands.push({ span: lk.attrSpan, rawSpan: rSpan, parsed, probs: lk.probs, linkIdx: li });
        docSpansAll.push(lk.attrSpan);
      } else {
        unassigned.push({
          text,
          span: rSpan,
          kind: parsed.reasons.includes('PHONE_REJECTED_AS_DOC') ? 'phone' : 'noise',
        });
      }
    }
  }

  // Detect stacked column paste geometrically (all NAME lines strictly separated from DOB/DOC lines)
  let isColumnPaste = false;
  if (nameEntries.length >= 2 && new Set(nameEntries.map(n => tokens[n.span.tStart].lineIdx)).size === nameEntries.length) {
    const nMin = Math.min(...nameEntries.map(n => tokens[n.span.tStart].lineIdx));
    const nMax = Math.max(...nameEntries.map(n => tokens[n.span.tStart].lineIdx));
    const checkBlk = (arr: readonly NeuralSpan[]) =>
      arr.length >= 2 &&
      new Set(arr.map(x => tokens[x.tStart].lineIdx)).size === arr.length &&
      (Math.max(...arr.map(x => tokens[x.tStart].lineIdx)) < nMin || Math.min(...arr.map(x => tokens[x.tStart].lineIdx)) > nMax);
    if (checkBlk(dobSpansAll) || checkBlk(docSpansAll)) {
      isColumnPaste = true;
      warnings.add('COLUMN_PASTE_REVIEW');
    }
  }

  const paxDrafts = nameEntries.map(ne => ({
    nameEntry: ne,
    titles: [] as Array<{ span: NeuralSpan; conf: number; attrIdx: number; linkConf: number; sameLine: boolean }>,
    dob: null as null | { cand: ParsedDobCand; linkConf: number },
    doc: null as null | { cand: ParsedDocCand; linkConf: number },
    invalidDobReasons: [] as ReasonCode[],
  }));

  // Helper to re-index probs to filtered nameEntries
  const filterProbs = (probs: Float32Array): Float32Array => {
    const out = new Float32Array(nameEntries.length + 1);
    for (let oi = 0; oi < rawNameSpans.length; oi++) {
      const fi = origToFilteredName.get(oi);
      if (fi !== undefined) out[fi] = probs[oi];
    }
    out[nameEntries.length] = probs[rawNameSpans.length] ?? 0;
    return out;
  };

  // Assign TITLE links (prefer unique same-line name when not column-paste so phantom headers cannot shift gender!)
  const namesPerLine = new Map<number, number>();
  const nameIdxByLine = new Map<number, number>();
  for (let i = 0; i < nameEntries.length; i++) {
    const ln = tokens[nameEntries[i].span.tStart].lineIdx;
    namesPerLine.set(ln, (namesPerLine.get(ln) ?? 0) + 1);
    nameIdxByLine.set(ln, i);
  }
  for (const lk of pred.links) {
    if (lk.attrKind !== 0) continue;
    const attrLine = tokens[lk.attrSpan.tStart].lineIdx;
    let fi: number | undefined;
    let linkConf = lk.conf;
    let sameLine = false;
    if (!isColumnPaste && namesPerLine.get(attrLine) === 1) {
      fi = nameIdxByLine.get(attrLine);
      linkConf = Math.max(lk.conf, 0.85);
      sameLine = true;
    } else {
      fi = lk.targetNameIdx >= 0 ? origToFilteredName.get(lk.targetNameIdx) : undefined;
      if (fi !== undefined) {
        sameLine = attrLine === tokens[nameEntries[fi].span.tStart].lineIdx;
        if (!isColumnPaste && !sameLine && lk.conf < TAU_LINK_ACCEPT) continue;
      }
    }
    if (fi === undefined) continue;
    const attrIdx = titleSpans.findIndex(ts => ts.tStart === lk.attrSpan.tStart);
    if (attrIdx >= 0) {
      paxDrafts[fi].titles.push({ span: lk.attrSpan, conf: lk.attrSpan.confidence, attrIdx, linkConf, sameLine });
    }
  }

  // 1-to-1 greedy bipartite assignment for validated DOB & DOC candidates (with unique same-line safety!)
  const nameLines = nameEntries.map(ne => tokens[ne.span.tStart].lineIdx);
  const filteredDobs = validDobCands.map(c => ({ ...c, probs: filterProbs(c.probs) }));
  const dobAssign = assignOneToOne(filteredDobs, nameLines, tokens, isColumnPaste, isColumnPaste && filteredDobs.length === nameEntries.length);
  const assignedDobLinks = new Set<number>();
  for (const a of dobAssign) {
    paxDrafts[a.paxIdx].dob = { cand: a.cand, linkConf: a.linkConf };
    assignedDobLinks.add(a.cand.linkIdx);
  }
  for (const c of validDobCands) {
    if (!assignedDobLinks.has(c.linkIdx)) {
      unassigned.push({ text: norm.raw.slice(c.rawSpan[0], c.rawSpan[1]), span: c.rawSpan, kind: 'date_non_dob' });
      warnings.add('UNASSIGNED_TOKENS_DROPPED');
    }
  }

  // Attach calendar-invalid DOBs (`29/02/2023`) to their best unassigned passenger slot for review!
  if (invalidDobCands.length > 0) {
    const fInv = invalidDobCands.map(c => ({ ...c, probs: filterProbs(c.probs) }));
    for (const a of assignOneToOne(fInv, nameLines, tokens, isColumnPaste, true)) {
      if (!paxDrafts[a.paxIdx].dob) {
        paxDrafts[a.paxIdx].invalidDobReasons.push('INVALID_DOB');
      }
    }
    warnings.add('INVALID_DOB');
  }

  const filteredDocs = validDocCands.map(c => ({ ...c, probs: filterProbs(c.probs) }));
  const docAssign = assignOneToOne(filteredDocs, nameLines, tokens, isColumnPaste, isColumnPaste && filteredDocs.length === nameEntries.length);
  const assignedDocLinks = new Set<number>();
  for (const a of docAssign) {
    paxDrafts[a.paxIdx].doc = { cand: a.cand, linkConf: a.linkConf };
    assignedDocLinks.add(a.cand.linkIdx);
  }
  for (const c of validDocCands) {
    if (!assignedDocLinks.has(c.linkIdx)) {
      unassigned.push({ text: norm.raw.slice(c.rawSpan[0], c.rawSpan[1]), span: c.rawSpan, kind: 'noise' });
      warnings.add('UNASSIGNED_TOKENS_DROPPED');
    }
  }

  const passengers: PassengerResult[] = paxDrafts.map(d => {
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

    const rawSpan = (sp: { tStart: number; tEnd: number }): Span => [
      tokens[sp.tStart].start,
      tokens[sp.tEnd - 1].end,
    ];
    let minO = d.nameEntry.rawSpan[0];
    let maxO = d.nameEntry.rawSpan[1];
    const expand = (sp: Span) => {
      if (sp[0] < minO) minO = sp[0];
      if (sp[1] > maxO) maxO = sp[1];
    };

    // 1. Name
    const parsedName = d.nameEntry.parsed;
    const nReasons: ReasonCode[] = [...parsedName.reasons];
    if (d.nameEntry.span.confidence < TAU_BIO_ACCEPT) nReasons.push('LOW_CONFIDENCE');
    if (isColumnPaste) nReasons.push('COLUMN_PASTE_REVIEW');
    const nStatus = nReasons.length > 0 ? 'review' : 'accepted';
    fields.fullName = { status: nStatus, value: parsedName.fullName, source: 'crf', confidence: d.nameEntry.span.confidence, span: d.nameEntry.rawSpan, reasons: nReasons };
    if (parsedName.surname) fields.surname = { status: nStatus, value: parsedName.surname, source: 'crf', confidence: d.nameEntry.span.confidence, span: d.nameEntry.rawSpan, reasons: nReasons };
    if (parsedName.givenName) fields.givenName = { status: nStatus, value: parsedName.givenName, source: 'crf', confidence: d.nameEntry.span.confidence, span: d.nameEntry.rawSpan, reasons: nReasons };

    // 2. DOB (already validated before linking; fallback to single uncued past date on unique same line as review-only!)
    let resolvedDob: string | undefined;
    if (d.dob) {
      const dsRaw = d.dob.cand.rawSpan;
      expand(dsRaw);
      const pd = d.dob.cand.parsed;
      const dReasons: ReasonCode[] = [...pd.reasons];
      if (d.dob.cand.span.confidence < TAU_BIO_ACCEPT || d.dob.linkConf < TAU_LINK_ACCEPT) dReasons.push('LOW_CONFIDENCE');
      if (isColumnPaste) dReasons.push('COLUMN_PASTE_REVIEW');
      resolvedDob = pd.iso!;
      fields.birthday = {
        status: dReasons.length > 0 ? 'review' : 'accepted',
        value: resolvedDob,
        source: 'crf',
        confidence: Math.min(d.dob.cand.span.confidence, d.dob.linkConf),
        span: dsRaw,
        reasons: [...new Set(dReasons)],
      };
    } else if (d.invalidDobReasons.length > 0) {
      fields.birthday = { status: 'review', reasons: [...new Set(d.invalidDobReasons)] };
    } else {
      const nameLine = tokens[d.nameEntry.span.tStart].lineIdx;
      if (!isColumnPaste && namesPerLine.get(nameLine) === 1) {
        const sameLineCands = dateOtherSpans
          .filter(sp => tokens[sp.tStart].lineIdx === nameLine && !hasNonDobDateCueBefore(tokens, sp.tStart))
          .map(sp => {
            const rs = rawSpan(sp);
            const parsed = parseNeuralDateSpan(norm.raw.slice(rs[0], rs[1]), todayIso, { hasNonDobCue: false });
            return { sp, rs, parsed };
          })
          .filter(x => !!x.parsed.iso);
        if (sameLineCands.length === 1) {
          const hit = sameLineCands[0];
          expand(hit.rs);
          resolvedDob = hit.parsed.iso!;
          fields.birthday = {
            status: 'review',
            value: resolvedDob,
            source: 'crf',
            confidence: 0.55,
            span: hit.rs,
            reasons: [...new Set([...hit.parsed.reasons, 'LOW_CONFIDENCE' as ReasonCode])],
          };
          const ui = unassigned.findIndex(u => u.kind === 'date_non_dob' && u.span[0] === hit.rs[0] && u.span[1] === hit.rs[1]);
          if (ui >= 0) unassigned.splice(ui, 1);
        }
      }
    }

    // 3. TITLE attrs (prefer same-line titles over cross-line links; flag conflicting genders as review!)
    let titleGender: GenderCode | undefined;
    let titleGenderConf = 0;
    let titleGenderSpan: Span | undefined;
    let titleGenderConflict = false;
    let titleType: PaxTypeCode | undefined;
    let titleTypeConf = 0;
    let titleTypeSpan: Span | undefined;
    let hasLegacyAmbiguousChild = false;
    for (const ts of d.titles) expand(rawSpan(ts.span));

    const sameLineTitles = d.titles.filter(ts => ts.sameLine);
    const activeGenderPool = sameLineTitles.some(ts => {
      const a = pred.titleAttrs[ts.attrIdx];
      return a.gender > 0 && a.genderConf >= TAU_TITLE_ATTR;
    })
      ? sameLineTitles
      : d.titles;
    const genderCands = activeGenderPool
      .map(ts => ({ ts, attr: pred.titleAttrs[ts.attrIdx] }))
      .filter(x => x.attr.gender > 0 && x.attr.genderConf >= TAU_TITLE_ATTR)
      .sort((a, b) => b.ts.linkConf - a.ts.linkConf || b.attr.genderConf - a.attr.genderConf);
    if (genderCands.length > 0) {
      const top = genderCands[0];
      titleGender = TITLE_GENDER_LABELS[top.attr.gender] as GenderCode;
      titleGenderConf = Math.min(top.attr.genderConf, top.ts.linkConf);
      titleGenderSpan = rawSpan(top.ts.span);
      titleGenderConflict = genderCands.some(c => (TITLE_GENDER_LABELS[c.attr.gender] as GenderCode) !== titleGender);
    }

    const activeTypePool = sameLineTitles.some(ts => {
      const a = pred.titleAttrs[ts.attrIdx];
      return a.type > 0 && a.typeConf >= TAU_TITLE_ATTR;
    })
      ? sameLineTitles
      : d.titles;
    const typeCands = activeTypePool
      .map(ts => ({ ts, attr: pred.titleAttrs[ts.attrIdx] }))
      .filter(x => x.attr.type > 0 && x.attr.typeConf >= TAU_TITLE_ATTR)
      .sort((a, b) => b.ts.linkConf - a.ts.linkConf || b.attr.typeConf - a.attr.typeConf);
    if (typeCands.length > 0) {
      const top = typeCands[0];
      titleType = TITLE_TYPE_LABELS[top.attr.type] as PaxTypeCode;
      titleTypeConf = Math.min(top.attr.typeConf, top.ts.linkConf);
      titleTypeSpan = rawSpan(top.ts.span);
      if (isAmbiguousChildTitle(tokens, top.ts.span)) hasLegacyAmbiguousChild = true;
    }

    // 4. Document + CCCD cross-checks
    let cccdGender: GenderCode | undefined;
    let cccdYear: number | undefined;
    let docRawSpan: Span | undefined;
    if (d.doc) {
      const dr = d.doc.cand.rawSpan;
      docRawSpan = dr;
      expand(dr);
      const pdoc = d.doc.cand.parsed;
      cccdGender = pdoc.cccdGender;
      cccdYear = pdoc.cccdBirthYear;
      const docReasons: ReasonCode[] = [...pdoc.reasons];
      if (d.doc.cand.span.confidence < TAU_BIO_ACCEPT || d.doc.linkConf < TAU_LINK_ACCEPT) docReasons.push('LOW_CONFIDENCE');
      if (isColumnPaste) docReasons.push('COLUMN_PASTE_REVIEW');
      if (pdoc.docType === 'CCCD' && cccdYear && resolvedDob && Number(resolvedDob.slice(0, 4)) !== cccdYear) {
        docReasons.push('CCCD_DOB_MISMATCH');
        if (fields.birthday.status !== 'missing') {
          fields.birthday = {
            ...fields.birthday,
            status: 'review',
            reasons: [...new Set([...fields.birthday.reasons, 'CCCD_DOB_MISMATCH' as ReasonCode])],
          };
        }
      }
      if (pdoc.docType === 'CCCD' && cccdGender && titleGender && titleGender !== cccdGender) {
        docReasons.push('CCCD_GENDER_MISMATCH');
      }
      const dedupDocReasons = [...new Set(docReasons)];
      const docSt = dedupDocReasons.length > 0 ? 'review' : 'accepted';
      const conf = Math.min(d.doc.cand.span.confidence, d.doc.linkConf);
      fields.documentType = { status: docSt, value: pdoc.docType!, source: 'crf', confidence: conf, span: dr, reasons: dedupDocReasons };
      fields.documentCode = {
        status: docSt,
        value: pdoc.docCode!,
        ...(pdoc.alternatives ? { alternatives: pdoc.alternatives } : {}),
        source: 'crf',
        confidence: conf,
        span: dr,
        reasons: dedupDocReasons,
      };
    }

    if (titleGender) {
      const gReasons: ReasonCode[] = [];
      if (isColumnPaste) gReasons.push('COLUMN_PASTE_REVIEW');
      if (titleGenderConf < TAU_LINK_ACCEPT || titleGenderConflict) gReasons.push('LOW_CONFIDENCE');
      if (cccdGender && cccdGender !== titleGender) gReasons.push('CCCD_GENDER_MISMATCH');
      fields.gender = {
        status: gReasons.length > 0 ? 'review' : 'accepted',
        value: titleGender,
        source: 'crf',
        confidence: titleGenderConf,
        span: titleGenderSpan,
        reasons: gReasons,
      };
    } else if (cccdGender) {
      const docAccepted = fields.documentCode.status === 'accepted';
      fields.gender = {
        status: docAccepted ? 'accepted' : 'review',
        value: cccdGender,
        source: 'cccd',
        confidence: docAccepted ? fields.documentCode.confidence : 0.7,
        span: docRawSpan,
        reasons: docAccepted ? [] : ['CCCD_INFERRED_GENDER'],
      };
    }

    // 5. Hard LBA age bounds + boundary & mismatch validators (mirrors `src/validate.ts`!)
    const ageType = resolvedDob ? inferPaxTypeFromDob(resolvedDob, flightDateIso, todayIso) : null;
    const missingFlightDateBoundaryRisk =
      flightDateDefaulted && resolvedDob && ageType && ageType !== 'OUT_OF_RANGE'
        ? isFlightDateBoundaryRisk(resolvedDob, todayIso)
        : false;
    if (ageType === 'OUT_OF_RANGE') {
      if (fields.birthday.status !== 'missing') {
        fields.birthday = { ...fields.birthday, status: 'review', reasons: [...new Set([...fields.birthday.reasons, 'DOB_OUT_OF_RANGE' as ReasonCode])] };
      }
      if (titleType) fields.type = { status: 'review', value: titleType, source: 'crf', confidence: 0.55, span: titleTypeSpan, reasons: ['DOB_OUT_OF_RANGE'] };
    } else if (ageType) {
      if (titleType && titleType !== ageType && !(hasLegacyAmbiguousChild && (ageType === 'CHD' || ageType === 'INF'))) {
        fields.type = {
          status: 'review',
          value: ageType,
          alternatives: [titleType],
          source: 'derived',
          confidence: 0.65,
          span: titleTypeSpan ?? fields.birthday.span,
          reasons: ['PAX_TYPE_AGE_MISMATCH'],
        };
      } else {
        const tReasons: ReasonCode[] = [];
        if (isColumnPaste) tReasons.push('COLUMN_PASTE_REVIEW');
        if (missingFlightDateBoundaryRisk) tReasons.push('LOW_CONFIDENCE');
        if (fields.birthday.status === 'review') tReasons.push(...fields.birthday.reasons);
        fields.type = {
          status: tReasons.length > 0 ? 'review' : 'accepted',
          value: ageType,
          source: 'derived',
          confidence: tReasons.length > 0 ? 0.65 : 0.98,
          span: titleTypeSpan ?? fields.birthday.span,
          reasons: [...new Set(tReasons)],
        };
      }
    } else if (titleType) {
      const tReasons: ReasonCode[] = [];
      if (isColumnPaste) tReasons.push('COLUMN_PASTE_REVIEW');
      if (titleTypeConf < TAU_LINK_ACCEPT) tReasons.push('LOW_CONFIDENCE');
      if (hasLegacyAmbiguousChild) {
        tReasons.push('CHD_OR_INF_AMBIGUOUS');
        fields.type = { status: 'review', value: titleType, alternatives: ['INF'], source: 'crf', confidence: 0.72, span: titleTypeSpan, reasons: tReasons };
      } else {
        fields.type = { status: tReasons.length > 0 ? 'review' : 'accepted', value: titleType, source: 'crf', confidence: titleTypeConf, span: titleTypeSpan, reasons: tReasons };
      }
    }

    const data: PassengerData = {};
    const paxWarnings = new Set<ReasonCode>();
    let needsReview = d.invalidDobReasons.length > 0;
    for (const k of Object.keys(fields) as (keyof PassengerFields)[]) {
      const f = fields[k];
      for (const r of f.reasons) { paxWarnings.add(r); warnings.add(r); }
      if (f.status === 'review') needsReview = true;
      else if (f.status === 'accepted' && f.value !== undefined) {
        (data as Record<string, unknown>)[k] = f.value;
      }
    }
    return {
      fields,
      data,
      needsReview,
      sourceSpan: [minO, maxO],
      warnings: [...paxWarnings],
    };
  });

  return { passengers, unassigned, warnings: [...warnings], engine: 'neural' };
}

function parseChunkedNeural(
  rawInput: string,
  todayIso: string,
  flightDateIso: string,
  flightDateDefaulted: boolean,
  predictor: NeuralPredictor,
): ParseResult {
  const chunks = splitRawIntoChunks(rawInput);
  if (chunks.length <= 1) {
    return parseSingleChunkNeural(rawInput, todayIso, flightDateIso, flightDateDefaulted, predictor);
  }
  const allPax: PassengerResult[] = [];
  const unassigned: UnassignedSpan[] = [];
  const warnings = new Set<ReasonCode>();
  for (const ch of chunks) {
    const sub = parseSingleChunkNeural(ch.text, todayIso, flightDateIso, flightDateDefaulted, predictor);
    for (const p of sub.passengers) allPax.push(shiftPassengerSpan(p, ch.startOffset));
    for (const u of sub.unassigned) unassigned.push({ ...u, span: shiftSpan(u.span, ch.startOffset) ?? u.span });
    for (const w of sub.warnings) warnings.add(w);
  }
  allPax.sort((a, b) => a.sourceSpan[0] - b.sourceSpan[0] || a.sourceSpan[1] - b.sourceSpan[1]);
  return { passengers: allPax, unassigned, warnings: [...warnings], engine: 'neural' };
}

export function parsePassengersNeuralWithPredictor(
  rawInput: string,
  predictor: NeuralPredictor,
  opts: ParseOptions = {},
): ParseResult {
  const todayIso = opts.today ?? getDefaultTodayIso();
  const flightDateDefaulted = !opts.flightDate;
  const flightDateIso = opts.flightDate ?? todayIso;
  if (!rawInput || !rawInput.trim()) {
    return { passengers: [], unassigned: [], warnings: [], engine: 'neural' };
  }

  // Deterministic GDS/PNR wire-protocol parser runs first (`NM1...`, `1.1...`, `SSR DOCS ...`).
  const gdsRes = tryParseGds(rawInput, flightDateIso, todayIso);
  if (gdsRes) {
    const allPax: PassengerResult[] = [...gdsRes.passengers];
    const unassigned: UnassignedSpan[] = [];
    const warnings = new Set<ReasonCode>(gdsRes.passengers.flatMap(p => p.warnings));
    if (gdsRes.leftoverLines.length > 0) {
      // Blank out GDS lines while preserving line breaks & exact char offsets so multi-line
      // blocks (`Khách 1:\nHọ tên: ...`) and TSV headers stay intact (Neural-only; core.ts untouched!).
      const buf: string[] = rawInput.split('').map<string>(c => (c === '\n' || c === '\r' ? c : ' '));
      for (const lo of gdsRes.leftoverLines) {
        for (let i = 0; i < lo.text.length; i++) {
          buf[lo.startOffset + i] = lo.text[i];
        }
      }
      const sub = parseChunkedNeural(buf.join(''), todayIso, flightDateIso, flightDateDefaulted, predictor);
      allPax.push(...sub.passengers);
      unassigned.push(...sub.unassigned);
      for (const w of sub.warnings) warnings.add(w);
    }
    allPax.sort((a, b) => a.sourceSpan[0] - b.sourceSpan[0] || a.sourceSpan[1] - b.sourceSpan[1]);
    return { passengers: allPax, unassigned, warnings: [...warnings], engine: 'neural' };
  }

  // Safe chunking for huge pastes (>256 real tokens, hard-capped <=512) keeps memory & latency bounded!
  return parseChunkedNeural(rawInput, todayIso, flightDateIso, flightDateDefaulted, predictor);
}

export function parsePassengersNeural(rawInput: string, opts: ParseOptions = {}): ParseResult {
  return parsePassengersNeuralWithPredictor(rawInput, defaultNeuralPredictor, opts);
}
