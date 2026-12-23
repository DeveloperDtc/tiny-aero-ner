/**
 * Main PassengerNER orchestrator (v0.2):
 *   Pre-parsers (GDS / Table) -> Normalize -> Tokenize -> Detect -> Confidence-gated CRF fusion -> Segment -> Validate
 *
 * CRF fusion rules (Round 2 consensus):
 *  - Rule names are kept by default (never blindly overwritten!).
 *  - Never let CRF truncate hyphen, apostrophe, or slash names (`O'Connor`, `Jean-Luc`, `SMITH/JOHN`).
 *  - Strip glued titles (`ANMR`, `BINMS`) on both rule and CRF paths.
 *  - Replace a rule name with a CRF name only when CRF confidence >= 0.85 and disagrees on prose trimming.
 *  - Add CRF-only names (missed by rules) only when confidence >= 0.90 (0.90–0.95 flagged LOW_CONFIDENCE).
 *  - CRF NEVER overrides validated DOB, document, phone, or flight-number rules.
 */

import { extractSequenceFeatures } from './crf/features.ts';
import { decodeCrf, loadCrfModel } from './crf/viterbi.ts';
import type { LoadedCrfModel } from './crf/viterbi.ts';
import { CRF_WEIGHTS_BASE64 } from './crf/weights.generated.ts';
import { detectDates } from './detect/dob.ts';
import { detectDocuments } from './detect/document.ts';
import { detectNames, splitFullNameFirstSpace } from './detect/name.ts';
import type { NameCandidate } from './detect/name.ts';
import { detectTitles } from './detect/title.ts';
import { cleanNameAscii } from './normalize.ts';
import { tryParseGds } from './parsers/gds.ts';
import { tryParseTable } from './parsers/table.ts';
import { segmentPassengers } from './segment.ts';
import { tokenize } from './tokenize.ts';
import type { ParseOptions, ParseResult, ReasonCode, UnassignedSpan } from './types.ts';
import { validateAndBuildPassenger } from './validate.ts';

let cachedModel: LoadedCrfModel | null | undefined;
function getCrfModel(): LoadedCrfModel | null {
  if (cachedModel === undefined) {
    cachedModel = loadCrfModel(CRF_WEIGHTS_BASE64);
  }
  return cachedModel;
}

/** Allow tests to inject an explicit packed base64 CRF model without touching global build artifacts. */
export function setCrfModelOverride(base64: string | null): void {
  cachedModel = base64 ? loadCrfModel(base64) : null;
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
      // Keep rule name (slightly lower confidence if CRF explicitly tagged all tokens O? Keep rule as safe default!)
      fused.push(rn);
      continue;
    }

    const cn = crfNames[matchIdx];
    usedCrf.add(matchIdx);

    // Identical span -> keep rule name (boosted agreement confidence)
    if (cn.fullName === rn.fullName) {
      fused.push({ ...rn, confidence: Math.max(rn.confidence, cn.confidence) });
      continue;
    }

    // Never allow CRF to shorten a hyphen/apostrophe/slash name (e.g. O'Connor, Jean-Luc, SMITH/JOHN)
    if (hasProtectedPunct(rRaw) && cn.fullName.length < rn.fullName.length) {
      fused.push(rn);
      continue;
    }

    // If CRF trimmed prose noise cleanly (strict subset of rule span, >= 2 words, high confidence >= 0.85), trust CRF!
    const isStrictSubset = cn.tokenStart >= rn.tokenStart && cn.tokenEnd <= rn.tokenEnd;
    if (isStrictSubset && cn.fullName.includes(' ') && cn.confidence >= 0.85 && !rn.hasExplicitSlash) {
      fused.push(cn);
      continue;
    }

    // If rule name was only 1 word or low confidence and CRF found a clean multi-word span >= 0.85, trust CRF!
    if ((rn.reasons.includes('SINGLE_WORD_NAME') || rn.confidence < 0.75) && cn.fullName.includes(' ') && cn.confidence >= 0.85) {
      fused.push(cn);
      continue;
    }

    // Otherwise keep the higher-confidence deterministic rule name!
    fused.push(rn);
  }

  // Add CRF-only names (missed completely by rules) ONLY at very high confidence (>= 0.90) and >= 2 words
  for (let j = 0; j < crfNames.length; j++) {
    if (usedCrf.has(j)) continue;
    const cn = crfNames[j];
    if (cn.confidence >= 0.90 && cn.fullName.includes(' ')) {
      const reasons: ReasonCode[] = [...cn.reasons];
      if (cn.confidence < 0.95 && !reasons.includes('LOW_CONFIDENCE')) {
        reasons.push('LOW_CONFIDENCE');
      }
      fused.push({ ...cn, reasons });
    }
  }

  fused.sort((a, b) => a.tokenStart - b.tokenStart || a.tokenEnd - b.tokenEnd);
  return fused;
}

export function parsePassengers(rawInput: string, opts: ParseOptions = {}): ParseResult {
  const todayIso = opts.today ?? getDefaultTodayIso();
  const flightDateIso = opts.flightDate ?? todayIso;

  if (!rawInput || !rawInput.trim()) {
    return { passengers: [], unassigned: [], warnings: [], engine: 'hybrid' };
  }

  // 0A. Dedicated deterministic GDS/PNR pre-parser (`NM1...`, `1.1...`, `SSR DOCS ...`)
  const gdsRes = tryParseGds(rawInput, flightDateIso, todayIso);
  if (gdsRes) {
    const extra = gdsRes.leftoverLines.length > 0
      ? parsePassengers(gdsRes.leftoverLines.join('\n'), opts)
      : null;
    const allPax = extra ? [...gdsRes.passengers, ...extra.passengers] : gdsRes.passengers;
    const warnings = [...new Set([...allPax.flatMap(p => p.warnings), ...(extra?.warnings ?? [])])];
    return {
      passengers: allPax,
      unassigned: extra?.unassigned ?? [],
      warnings,
      engine: opts.useCrf ? 'hybrid+crf' : 'hybrid',
    };
  }

  // 0B. Dedicated deterministic tabular pre-parser (Excel TSV / CSV / pipe tables with/without headers)
  const tableRes = tryParseTable(rawInput, flightDateIso, todayIso);
  if (tableRes) {
    const extra = tableRes.leftoverLines.length > 0
      ? parsePassengers(tableRes.leftoverLines.join('\n'), opts)
      : null;
    const allPax = extra ? [...tableRes.passengers, ...extra.passengers] : tableRes.passengers;
    const warnings = [...new Set([...allPax.flatMap(p => p.warnings), ...(extra?.warnings ?? [])])];
    return {
      passengers: allPax,
      unassigned: extra?.unassigned ?? [],
      warnings,
      engine: opts.useCrf ? 'hybrid+crf' : 'hybrid',
    };
  }

  const doc = tokenize(rawInput);
  const { tokens, norm } = doc;
  const warnings: ReasonCode[] = [];

  // 0C. Mask emails (`user@domain.tld`) and contact-footer clauses (`Liên hệ anh Dũng 0987654321`)
  const noiseBlocked = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    // Email: `<word|alnum|digits|dot> @ <word|dot>+`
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
    // Contact person/footer & ID-card address lines (`LH`, `Liên hệ`, `SĐT nhận vé`, `Mail nhận vé`, `Quê quán`, `Địa chỉ`)
    const f = tokens[i].fold;
    const nextF = tokens[i + 1]?.fold ?? '';
    const isContactLead =
      f === 'lh' ||
      (f === 'lien' && nextF === 'he') ||
      (f === 'que' && nextF === 'quan') ||
      (f === 'dia' && nextF === 'chi') ||
      (f === 'noi' && nextF === 'thuong') ||
      (f === 'sdt' && (nextF === 'nhan' || nextF === 'lien')) ||
      ((f === 'mail' || f === 'email') && nextF === 'nhan');
    if (isContactLead) {
      let k = i;
      while (k < tokens.length && tokens[k].kind !== 'nl' && tokens[k].kind !== 'blank_nl') {
        if (k > i + 2 && (tokens[k].clean === '.' || tokens[k].clean === ';')) break;
        noiseBlocked.add(k);
        k++;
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

  // 5. Optional CRF pass with conservative confidence-gated fusion
  if (opts.useCrf) {
    const model = getCrfModel();
    if (model) {
      engine = 'hybrid+crf';
      const feats = extractSequenceFeatures(tokens, !!opts.disableNameLexicon);
      const decoded = decodeCrf(model, feats);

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
          // Strip glued titles (`ANMR`, `BINMS`) on the CRF path too!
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
        // Drop weak titles that fall strictly inside a fused confident name span
        activeTitles = titleCandidates.filter(t => {
          if (t.strength === 'strong' || t.reasons.includes('GLUED_TITLE')) return true;
          return !nameCandidates.some(
            n => n.confidence >= 0.82 && t.tokenStart >= n.tokenStart && t.tokenEnd <= n.tokenEnd,
          );
        });
      }
    }
  }

  // 6. Segment into passenger groups
  const seg = segmentPassengers(tokens, nameCandidates, dateCandidates, docCandidates, activeTitles);
  for (const w of seg.warnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }

  // 7. Validate & build FieldResult objects
  const passengers = seg.groups.map(g => validateAndBuildPassenger(g, flightDateIso, todayIso));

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
