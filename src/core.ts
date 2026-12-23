/**
 * Pure PassengerNER core orchestrator (ZERO static dependency on CRF weights).
 *   Pre-parsers (GDS / Table) -> Normalize -> Tokenize -> Detect -> Optional injected CRF fusion -> Segment -> Validate
 *
 * Consumers wanting a 0-KB-weights bundle should import from `./hybrid.ts` (or `./adapters/lba.ts`).
 * Consumers wanting the optional int8 CRF should import from `./parse.ts`.
 */

import { detectDates } from './detect/dob.ts';
import { detectDocuments } from './detect/document.ts';
import { detectNames, splitFullNameFirstSpace } from './detect/name.ts';
import type { NameCandidate } from './detect/name.ts';
import { detectTitles } from './detect/title.ts';
import { cleanNameAscii } from './normalize.ts';
import { tryParseGds } from './parsers/gds.ts';
import type { LeftoverLine } from './parsers/gds.ts';
import { tryParseTable } from './parsers/table.ts';
import { segmentPassengers } from './segment.ts';
import { tokenize } from './tokenize.ts';
import type { ParseOptions, ParseResult, PassengerResult, ReasonCode, Span, UnassignedSpan } from './types.ts';
import { validateAndBuildPassenger } from './validate.ts';

export interface CrfRuntimeAdapter {
  extractFeatures: (tokens: ReturnType<typeof tokenize>['tokens'], disableNameLexicon: boolean) => string[][];
  decode: (feats: string[][]) => { labels: string[]; marginals: number[] };
}

function getDefaultTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function stripGluedTitleWord(rawWord: string): { text: string; stripped: boolean } {
  const f = rawWord.toLowerCase();
  if (f.length >= 4 && !/[^\x00-\x7F]/.test(rawWord)) {
    for (const sfx of ['mstr', 'miss', 'mrs', 'mr', 'ms']) {
      if (f.endsWith(sfx) && f.length - sfx.length >= 2) {
        if (sfx === 'ms' && ['items', 'terms', 'forms', 'names', 'rooms', 'teams', 'games', 'times'].includes(f)) {
          return { text: rawWord, stripped: false };
        }
        return { text: rawWord.slice(0, rawWord.length - sfx.length), stripped: true };
      }
    }
  }
  return { text: rawWord, stripped: false };
}

function overlaps(a: NameCandidate, b: NameCandidate): boolean {
  return a.tokenStart < b.tokenEnd && b.tokenStart < a.tokenEnd;
}

function hasProtectedPunct(rawSpan: string): boolean {
  return /['’\-/]/.test(rawSpan);
}

/**
 * Conservative confidence-gated fusion between rule names and CRF names.
 * Prevents CRF from corrupting foreign hyphen/apostrophe names or injecting low-confidence garbage.
 */
function fuseNameCandidates(
  ruleNames: readonly NameCandidate[],
  crfNames: readonly NameCandidate[],
  raw: string,
): NameCandidate[] {
  const usedCrf = new Set<number>();
  const fused: NameCandidate[] = [];

  for (const rn of ruleNames) {
    const rRaw = raw.slice(rn.span[0], rn.span[1]);
    let matchIdx = -1;
    let bestScore = 0;
    for (let j = 0; j < crfNames.length; j++) {
      if (overlaps(rn, crfNames[j])) {
        const cn = crfNames[j];
        if (cn.confidence > bestScore) {
          bestScore = cn.confidence;
          matchIdx = j;
        }
      }
    }

    if (matchIdx === -1) {
      fused.push(rn);
      continue;
    }

    const cn = crfNames[matchIdx];
    usedCrf.add(matchIdx);

    if (cn.fullName === rn.fullName) {
      fused.push({ ...rn, confidence: Math.max(rn.confidence, cn.confidence) });
      continue;
    }

    if (hasProtectedPunct(rRaw) && cn.fullName.length < rn.fullName.length) {
      fused.push(rn);
      continue;
    }

    const isStrictSubset = cn.tokenStart >= rn.tokenStart && cn.tokenEnd <= rn.tokenEnd;
    if (isStrictSubset && cn.fullName.includes(' ') && cn.confidence >= 0.85 && !rn.hasExplicitSlash) {
      fused.push({ ...cn, source: 'crf' });
      continue;
    }

    if ((rn.reasons.includes('SINGLE_WORD_NAME') || rn.confidence < 0.75) && cn.fullName.includes(' ') && cn.confidence >= 0.85) {
      fused.push({ ...cn, source: 'crf' });
      continue;
    }

    fused.push(rn);
  }

  for (let j = 0; j < crfNames.length; j++) {
    if (usedCrf.has(j)) continue;
    const cn = crfNames[j];
    if (cn.confidence >= 0.90 && cn.fullName.includes(' ')) {
      const reasons: ReasonCode[] = [...cn.reasons];
      if (cn.confidence < 0.95 && !reasons.includes('LOW_CONFIDENCE')) {
        reasons.push('LOW_CONFIDENCE');
      }
      fused.push({ ...cn, source: 'crf', reasons });
    }
  }

  fused.sort((a, b) => a.tokenStart - b.tokenStart || a.tokenEnd - b.tokenEnd);
  return fused;
}

function shiftSpan(sp: Span | undefined, delta: number): Span | undefined {
  return sp ? [sp[0] + delta, sp[1] + delta] : undefined;
}

function shiftPassengerSpan(p: PassengerResult, delta: number): PassengerResult {
  if (delta === 0) return p;
  const newFields = { ...p.fields };
  for (const k of Object.keys(newFields) as (keyof typeof newFields)[]) {
    const f = newFields[k];
    if (f.span) {
      (newFields as Record<string, unknown>)[k] = { ...f, span: shiftSpan(f.span, delta) };
    }
  }
  return {
    ...p,
    fields: newFields,
    sourceSpan: shiftSpan(p.sourceSpan, delta) ?? p.sourceSpan,
  };
}

function mergeLeftoverResults(
  primaryPax: PassengerResult[],
  leftovers: readonly LeftoverLine[],
  opts: ParseOptions,
  crf: CrfRuntimeAdapter | null,
): { passengers: PassengerResult[]; unassigned: UnassignedSpan[]; warnings: ReasonCode[] } {
  const allPax: PassengerResult[] = [...primaryPax];
  const unassigned: UnassignedSpan[] = [];
  const warnings = new Set<ReasonCode>();

  for (const lo of leftovers) {
    const sub = parsePassengersCore(lo.text, opts, crf);
    for (const p of sub.passengers) allPax.push(shiftPassengerSpan(p, lo.startOffset));
    for (const u of sub.unassigned) {
      unassigned.push({ ...u, span: shiftSpan(u.span, lo.startOffset) ?? u.span });
    }
    for (const w of sub.warnings) warnings.add(w);
  }

  // Always preserve original document order (fixes `vn_role_names` #1 -> #4 reordering!)
  allPax.sort((a, b) => a.sourceSpan[0] - b.sourceSpan[0] || a.sourceSpan[1] - b.sourceSpan[1]);
  for (const p of allPax) {
    for (const w of p.warnings) warnings.add(w);
  }
  return { passengers: allPax, unassigned, warnings: [...warnings] };
}

export function parsePassengersCore(
  rawInput: string,
  opts: ParseOptions = {},
  crfAdapter: CrfRuntimeAdapter | null = null,
): ParseResult {
  const todayIso = opts.today ?? getDefaultTodayIso();
  const flightDateDefaulted = !opts.flightDate;
  const flightDateIso = opts.flightDate ?? todayIso;

  if (!rawInput || !rawInput.trim()) {
    return { passengers: [], unassigned: [], warnings: [], engine: 'hybrid' };
  }

  // 0A. Dedicated deterministic GDS/PNR pre-parser (`NM1...`, `1.1...`, `SSR DOCS ...`)
  const gdsRes = tryParseGds(rawInput, flightDateIso, todayIso);
  if (gdsRes) {
    if (gdsRes.leftoverLines.length > 0) {
      const merged = mergeLeftoverResults(gdsRes.passengers, gdsRes.leftoverLines, opts, crfAdapter);
      return {
        passengers: merged.passengers,
        unassigned: merged.unassigned,
        warnings: merged.warnings,
        engine: opts.useCrf && crfAdapter ? 'hybrid+crf' : 'hybrid',
      };
    }
    const warnings = [...new Set(gdsRes.passengers.flatMap(p => p.warnings))];
    return {
      passengers: gdsRes.passengers,
      unassigned: [],
      warnings,
      engine: opts.useCrf && crfAdapter ? 'hybrid+crf' : 'hybrid',
    };
  }

  // 0B. Dedicated deterministic tabular pre-parser (Excel TSV / CSV / pipe tables with/without headers)
  const tableRes = tryParseTable(rawInput, flightDateIso, todayIso);
  if (tableRes) {
    if (tableRes.leftoverLines.length > 0) {
      const merged = mergeLeftoverResults(tableRes.passengers, tableRes.leftoverLines, opts, crfAdapter);
      return {
        passengers: merged.passengers,
        unassigned: merged.unassigned,
        warnings: merged.warnings,
        engine: opts.useCrf && crfAdapter ? 'hybrid+crf' : 'hybrid',
      };
    }
    const warnings = [...new Set(tableRes.passengers.flatMap(p => p.warnings))];
    return {
      passengers: tableRes.passengers,
      unassigned: [],
      warnings,
      engine: opts.useCrf && crfAdapter ? 'hybrid+crf' : 'hybrid',
    };
  }

  const doc = tokenize(rawInput);
  const { tokens, norm } = doc;
  const warnings: ReasonCode[] = [];

  // 0C. Mask emails (`user@domain.tld`) and contact-footer / booker clauses
  //     (`LH`, `Liên hệ`, `Người đặt`, `SĐT nhận vé`, `Mail nhận vé`, `Quê quán`, `Địa chỉ`).
  //     Improvements (Opus P1-1):
  //      - Does NOT break early on dots inside phone numbers (`0987.654.321`) or titles (`Ms.`).
  //      - Stops masking if an explicit passenger document keyword (`CCCD`/`CMND`/`Hộ chiếu`/`Passport`) appears later on the same line.
  //      - If `Liên hệ:` stands alone before a newline, masks the immediately following contact line if it contains a phone/email.
  const noiseBlocked = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].clean === '@') {
      let s = i - 1;
      while (s >= 0 && tokens[s].kind !== 'nl' && tokens[s].kind !== 'blank_nl' && !tokens[s + 1].spaceBefore) {
        s--;
      }
      let e = i + 1;
      while (e < tokens.length && tokens[e].kind !== 'nl' && tokens[e].kind !== 'blank_nl' && !tokens[e].spaceBefore) {
        e++;
      }
      for (let k = Math.max(0, s + 1); k < e; k++) noiseBlocked.add(k);
    }

    const f = tokens[i].fold;
    const nextF = tokens[i + 1]?.fold ?? '';
    const next2F = tokens[i + 2]?.fold ?? '';
    const isContactLead =
      f === 'lh' ||
      (f === 'lien' && nextF === 'he') ||
      (f === 'nguoi' && (nextF === 'dat' || (nextF === 'lien' && next2F === 'he'))) ||
      (f === 'que' && nextF === 'quan') ||
      (f === 'dia' && nextF === 'chi') ||
      (f === 'noi' && nextF === 'thuong') ||
      (f === 'sdt' && (nextF === 'nhan' || nextF === 'lien')) ||
      ((f === 'mail' || f === 'email') && nextF === 'nhan');
    if (isContactLead) {
      // Mask until newline, stopping early only on `;` or sentence-ending `.` (not `Ms.` or `0987.654.321`),
      // or before a passenger document cue (`cccd`, `cmnd`, `passport`, `ho chieu`).
      let k = i;
      let sawContentAfterLead = false;
      while (k < tokens.length && tokens[k].kind !== 'nl' && tokens[k].kind !== 'blank_nl') {
        const cur = tokens[k];
        const prev = k > 0 ? tokens[k - 1] : undefined;
        const nxt = tokens[k + 1];
        if (k > i + 1 && (cur.fold === 'cccd' || cur.fold === 'cmnd' || cur.fold === 'passport' || (cur.fold === 'ho' && nxt?.fold === 'chieu'))) {
          break;
        }
        if (k > i + 2 && cur.clean === ';') break;
        if (k > i + 2 && cur.clean === '.') {
          const betweenDigits = prev?.kind === 'digits' && nxt?.kind === 'digits';
          const afterTitle = prev && ['mr', 'ms', 'mrs', 'dr'].includes(prev.fold);
          if (!betweenDigits && !afterTitle) break;
        }
        if (k > i + (f === 'lien' || f === 'nguoi' ? 1 : 0) && cur.kind !== 'punct') {
          sawContentAfterLead = true;
        }
        noiseBlocked.add(k);
        k++;
      }
      // If `Liên hệ:` had nothing on the same line, check the next line: mask it if it contains a phone or `@`!
      if (!sawContentAfterLead && k < tokens.length && tokens[k].kind === 'nl') {
        const nextLineStart = k + 1;
        let lineEnd = nextLineStart;
        let hasPhoneOrEmail = false;
        let digitRun = '';
        while (lineEnd < tokens.length && tokens[lineEnd].kind !== 'nl' && tokens[lineEnd].kind !== 'blank_nl') {
          const tk = tokens[lineEnd];
          if (tk.clean === '@') hasPhoneOrEmail = true;
          if (tk.kind === 'digits') {
            digitRun += tk.clean;
            if (/^0[35789]\d{8}$/.test(digitRun) || /^02\d{9}$/.test(digitRun)) {
              hasPhoneOrEmail = true;
            }
          } else if (tk.clean !== '.' && tk.clean !== '-') {
            digitRun = '';
          }
          lineEnd++;
        }
        if (hasPhoneOrEmail) {
          for (let m = nextLineStart; m < lineEnd; m++) noiseBlocked.add(m);
        }
      }
    }
  }

  // 1. Detect dates (both DOB and non-DOB flight/expiry dates) — drop any inside masked contact lines!
  const rawDateCandidates = detectDates(tokens, norm.raw, todayIso);
  let droppedMaskedEntity = false;
  let hadInvalidDob = false;
  const dateCandidates = rawDateCandidates.filter(d => {
    if (d.reasons.includes('INVALID_DOB')) hadInvalidDob = true;
    if (noiseBlocked.has(d.tokenStart)) {
      droppedMaskedEntity = true;
      return false;
    }
    return true;
  });
  const dobRanges = dateCandidates.map(d => [d.tokenStart, d.tokenEnd] as const);

  // 2. Detect documents, phones, flight numbers, PNRs — drop any document inside masked contact lines!
  const docCandidates = detectDocuments(tokens, dobRanges).filter(c => {
    if (noiseBlocked.has(c.tokenStart)) {
      if (c.kind === 'document') droppedMaskedEntity = true;
      return false;
    }
    return true;
  });
  if (droppedMaskedEntity || hadInvalidDob) {
    warnings.push('UNASSIGNED_TOKENS_DROPPED');
  }
  const consumedForTitles: Array<readonly [number, number]> = [
    ...dobRanges,
    ...docCandidates.map(c => [c.tokenStart, c.tokenEnd] as const),
  ];

  // 3. Detect titles / gender / paxType (ignore titles inside email/contact-footer blocks)
  const titleCandidates = detectTitles(tokens, consumedForTitles).filter(
    t => !noiseBlocked.has(t.tokenStart),
  );

  // 4. Build blocked token index set for rule name detector
  const blocked = new Set<number>(noiseBlocked);
  for (const d of dateCandidates) {
    for (let i = d.tokenStart; i < d.tokenEnd; i++) blocked.add(i);
  }
  for (const c of docCandidates) {
    for (let i = c.tokenStart; i < c.tokenEnd; i++) blocked.add(i);
  }
  const gluedTitleIndices = new Set<number>();
  for (const t of titleCandidates) {
    if (t.reasons.includes('GLUED_TITLE')) {
      gluedTitleIndices.add(t.tokenStart);
    } else {
      for (let i = t.tokenStart; i < t.tokenEnd; i++) blocked.add(i);
    }
  }

  let nameCandidates = detectNames(tokens, norm.raw, blocked, gluedTitleIndices);
  let activeTitles = titleCandidates;
  let engine: 'hybrid' | 'hybrid+crf' = 'hybrid';

  // 5. Optional injected CRF pass with conservative confidence-gated fusion
  if (opts.useCrf && crfAdapter) {
    engine = 'hybrid+crf';
    const feats = crfAdapter.extractFeatures(tokens, !!opts.disableNameLexicon);
    const decoded = crfAdapter.decode(feats);

    const hardBlocked = new Set<number>(noiseBlocked);
    for (const d of dateCandidates) {
      for (let i = d.tokenStart; i < d.tokenEnd; i++) hardBlocked.add(i);
    }
    for (const c of docCandidates) {
      for (let i = c.tokenStart; i < c.tokenEnd; i++) hardBlocked.add(i);
    }
    for (const t of titleCandidates) {
      if (t.strength === 'strong' && !t.reasons.includes('GLUED_TITLE')) {
        for (let i = t.tokenStart; i < t.tokenEnd; i++) hardBlocked.add(i);
      }
    }

    const crfNames: NameCandidate[] = [];
    let i = 0;
    while (i < decoded.labels.length) {
      if (decoded.labels[i] === 'B-NAME' && !hardBlocked.has(i) && tokens[i].kind === 'word') {
        const start = i;
        let end = i + 1;
        let minP = decoded.marginals[i];
        while (
          end < decoded.labels.length &&
          !hardBlocked.has(end) &&
          (decoded.labels[end] === 'I-NAME' ||
            (tokens[end].kind === 'punct' &&
              (tokens[end].clean === '/' || tokens[end].clean === '-' || tokens[end].clean === "'") &&
              end + 1 < decoded.labels.length &&
              decoded.labels[end + 1] === 'I-NAME'))
        ) {
          minP = Math.min(minP, decoded.marginals[end]);
          end++;
        }
        const slice = tokens.slice(start, end);
        let hadGlued = false;
        const cleanedSliceTexts = slice.map((tk, idx) => {
          if (tk.kind === 'punct') return tk.raw;
          if (idx === slice.length - 1 && tk.kind === 'word') {
            const g = stripGluedTitleWord(tk.raw);
            if (g.stripped) {
              hadGlued = true;
              return g.text;
            }
          }
          return tk.raw;
        });
        const rawJoined = cleanedSliceTexts.join(' ');
        const hasSlash = slice.some(tk => tk.clean === '/');
        let fullName = '';
        let surname: string | undefined;
        let givenName: string | undefined;
        if (hasSlash) {
          const parts = rawJoined.split('/').map(p => cleanNameAscii(p)).filter(Boolean);
          if (parts.length >= 2) {
            surname = parts[0];
            givenName = parts.slice(1).join(' ');
            fullName = `${surname} ${givenName}`;
          } else {
            fullName = cleanNameAscii(rawJoined);
          }
        } else {
          fullName = cleanNameAscii(
            cleanedSliceTexts.map((txt, idx) => (slice[idx].kind === 'punct' ? ' ' : txt)).join(' '),
          );
          const split = splitFullNameFirstSpace(fullName);
          surname = split.surname;
          givenName = split.givenName;
        }
        if (fullName.length >= 2) {
          const words = fullName.split(' ').filter(Boolean);
          const reasons: ReasonCode[] = [];
          if (words.length === 1) reasons.push('SINGLE_WORD_NAME');
          if (hadGlued) reasons.push('GLUED_TITLE');
          if (minP < 0.85) reasons.push('LOW_CONFIDENCE');
          crfNames.push({
            fullName,
            surname,
            givenName,
            hasExplicitSlash: hasSlash,
            span: [slice[0].start, slice[slice.length - 1].end],
            tokenStart: start,
            tokenEnd: end,
            confidence: minP,
            source: 'crf',
            reasons,
          });
        }
        i = end;
      } else {
        i++;
      }
    }

    if (crfNames.length > 0) {
      nameCandidates = fuseNameCandidates(nameCandidates, crfNames, norm.raw);
      activeTitles = titleCandidates.filter(t => {
        if (t.strength === 'strong' || t.reasons.includes('GLUED_TITLE')) return true;
        return !nameCandidates.some(
          n => n.confidence >= 0.82 && t.tokenStart >= n.tokenStart && t.tokenEnd <= n.tokenEnd,
        );
      });
    }
  }

  // 6. Segment into passenger groups
  const seg = segmentPassengers(tokens, nameCandidates, dateCandidates, docCandidates, activeTitles);
  for (const w of seg.warnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }

  // 7. Validate & build FieldResult objects
  const passengers = seg.groups.map(g => validateAndBuildPassenger(g, flightDateIso, todayIso, flightDateDefaulted));

  // 8. Collect unassigned notable spans (phones, flights, non-DOB dates, PNRs)
  const unassigned: UnassignedSpan[] = [];
  for (const c of docCandidates) {
    if (c.kind === 'phone') {
      unassigned.push({ text: norm.raw.slice(c.span[0], c.span[1]), span: c.span, kind: 'phone' });
    } else if (c.kind === 'flight') {
      unassigned.push({ text: norm.raw.slice(c.span[0], c.span[1]), span: c.span, kind: 'flight' });
    } else if (c.kind === 'pnr') {
      unassigned.push({ text: norm.raw.slice(c.span[0], c.span[1]), span: c.span, kind: 'pnr' });
    }
  }
  for (const d of dateCandidates) {
    if (d.kind === 'non_dob') {
      unassigned.push({ text: norm.raw.slice(d.span[0], d.span[1]), span: d.span, kind: 'date_non_dob' });
    }
  }

  return {
    passengers,
    unassigned,
    warnings,
    engine,
  };
}
