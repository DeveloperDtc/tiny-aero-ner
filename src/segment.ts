/**
 * Dual-direction slot accumulator with title lookahead and column-paste detection.
 * Agreed Round 2 consensus:
 *  - Handles single-line lists, multi-line single passenger, multi-line blocks, and inline Zalo prose.
 *  - Detects column pastes (all names stacked, then all DOBs/CCCDs) -> always `COLUMN_PASTE_REVIEW`.
 *  - Runs forward and backward binding for ambiguous titles; disagreements -> `ASSIGNMENT_AMBIGUOUS`.
 */

import type { DateCandidate } from './detect/dob.ts';
import type { DocumentCandidate } from './detect/document.ts';
import type { NameCandidate } from './detect/name.ts';
import type { TitleCandidate } from './detect/title.ts';
import type { Token } from './tokenize.ts';
import type { ReasonCode } from './types.ts';

export type SpanItem =
  | { readonly kind: 'name'; readonly value: NameCandidate; readonly tokenStart: number; readonly tokenEnd: number; readonly lineIdx: number }
  | { readonly kind: 'dob'; readonly value: DateCandidate; readonly tokenStart: number; readonly tokenEnd: number; readonly lineIdx: number }
  | { readonly kind: 'doc'; readonly value: DocumentCandidate; readonly tokenStart: number; readonly tokenEnd: number; readonly lineIdx: number }
  | { readonly kind: 'title'; readonly value: TitleCandidate; readonly tokenStart: number; readonly tokenEnd: number; readonly lineIdx: number };

export interface RawPassengerGroup {
  name?: NameCandidate;
  dob?: DateCandidate;
  doc?: DocumentCandidate;
  titles: TitleCandidate[];
  reasons: ReasonCode[];
}

export interface SegmentationOutput {
  readonly groups: RawPassengerGroup[];
  readonly isColumnPaste: boolean;
  readonly warnings: ReasonCode[];
}

function getLineIdx(tokens: readonly Token[], idx: number): number {
  return tokens[idx]?.lineIdx ?? 0;
}

function hasBlankLineBetween(tokens: readonly Token[], endIdx: number, startIdx: number): boolean {
  for (let k = endIdx; k < startIdx; k++) {
    if (tokens[k]?.kind === 'blank_nl') return true;
  }
  return false;
}

function hasListMarkerBefore(tokens: readonly Token[], startIdx: number): boolean {
  const prev = startIdx > 0 ? tokens[startIdx - 1] : undefined;
  const prev2 = startIdx > 1 ? tokens[startIdx - 2] : undefined;
  if (!prev) return false;
  // "• Name" or "- Name" or "* Name"
  if (
    prev.kind === 'punct' &&
    (prev.clean === '•' || prev.clean === '-' || prev.clean === '*' || prev.clean === '–') &&
    (!prev2 || prev2.kind === 'nl' || prev2.kind === 'blank_nl')
  ) {
    return true;
  }
  // "1. Name", "2) Name", "1/ Name"
  if (
    prev.kind === 'punct' &&
    (prev.clean === '.' || prev.clean === ')' || prev.clean === '/') &&
    prev2 &&
    prev2.kind === 'digits' &&
    prev2.clean.length <= 2
  ) {
    const prev3 = startIdx > 2 ? tokens[startIdx - 3] : undefined;
    if (!prev3 || prev3.kind === 'nl' || prev3.kind === 'blank_nl' || prev3.clean === ',' || prev3.clean === ';') {
      return true;
    }
  }
  return false;
}

function hasConjunctionBetween(tokens: readonly Token[], endIdx: number, startIdx: number): boolean {
  for (let k = endIdx; k < startIdx; k++) {
    const f = tokens[k]?.fold;
    if (f === 'va' || f === 'voi' || f === 'cung' || f === ';') return true;
  }
  return false;
}

function detectColumnPaste(items: readonly SpanItem[]): boolean {
  const names = items.filter(x => x.kind === 'name');
  const dobs = items.filter(x => x.kind === 'dob');
  const docs = items.filter(x => x.kind === 'doc');
  if (names.length < 2) return false;

  const distinctNameLines = new Set(names.map(n => n.lineIdx));
  if (distinctNameLines.size !== names.length) return false;

  const nameMin = Math.min(...names.map(n => n.lineIdx));
  const nameMax = Math.max(...names.map(n => n.lineIdx));

  // Check if a block of DOBs or docs is cleanly separated (strictly BEFORE or strictly AFTER all names)
  const checkBlock = (arr: readonly SpanItem[]): boolean => {
    if (arr.length < 2) return false;
    if (new Set(arr.map(a => a.lineIdx)).size !== arr.length) return false;
    const minL = Math.min(...arr.map(a => a.lineIdx));
    const maxL = Math.max(...arr.map(a => a.lineIdx));
    return maxL < nameMin || minL > nameMax;
  };

  const dobBlock = checkBlock(dobs);
  const docBlock = checkBlock(docs);
  if (!dobBlock && !docBlock) return false;
  // Ensure no DOB/doc line interleaves inside the name block
  const anyInterleaved =
    dobs.some(d => d.lineIdx >= nameMin && d.lineIdx <= nameMax) ||
    docs.some(d => d.lineIdx >= nameMin && d.lineIdx <= nameMax);
  return !anyInterleaved;
}

function isColumnPasteVerifiedByCccd(
  _names: readonly SpanItem[],
  _dobs: readonly SpanItem[],
  _docs: readonly SpanItem[],
): boolean {
  // Round 2 + Opus review consensus: column pastes have no explicit row link between
  // names and DOBs/CCCDs (two passengers can share a birth year, or names can be in another order).
  // ALWAYS require explicit human confirmation (`COLUMN_PASTE_REVIEW`).
  return false;
}

function runAccumulator(
  items: readonly SpanItem[],
  tokens: readonly Token[],
  direction: 'forward' | 'backward',
): RawPassengerGroup[] {
  const groups: RawPassengerGroup[] = [];
  let current: RawPassengerGroup = { titles: [], reasons: [] };

  const flush = (): void => {
    if (current.name || current.dob || current.doc || current.titles.length > 0) {
      groups.push(current);
      current = { titles: [], reasons: [] };
    }
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const prev = i > 0 ? items[i - 1] : null;
    const next = i + 1 < items.length ? items[i + 1] : null;

    if (prev && hasBlankLineBetween(tokens, prev.tokenEnd, it.tokenStart)) {
      flush();
    }

    if (it.kind === 'name') {
      const marker = hasListMarkerBefore(tokens, it.tokenStart);
      if (current.name) {
        flush();
      } else if (marker && (current.dob || current.doc || current.titles.length > 0)) {
        flush();
      }
      current.name = it.value;
      continue;
    }

    if (it.kind === 'title') {
      // Forward binding (default): if current already has a name AND (a new line/conjunction separates it OR next item is a name), bind to NEXT passenger!
      const onNewLine = prev ? it.lineIdx > prev.lineIdx : false;
      const conj = prev ? hasConjunctionBetween(tokens, prev.tokenEnd, it.tokenStart) : false;
      const nextIsName = next?.kind === 'name';
      const nextSameLine = next ? next.lineIdx === it.lineIdx : false;
      const shouldStartNew =
        direction === 'forward'
          ? Boolean(current.name && (conj || (nextIsName && (onNewLine || nextSameLine))))
          : Boolean(current.name && (conj || (onNewLine && nextIsName && !current.dob && !current.doc)));
      if (shouldStartNew) {
        // Also avoid splitting "NGUYEN VAN AN MR" on the same line when next is NOT a name!
        flush();
      }
      // If `current` already has a title with the SAME slot (gender/paxType) and next is a name -> flush
      if (
        current.titles.length > 0 &&
        current.name &&
        nextIsName &&
        !conj
      ) {
        flush();
      }
      current.titles.push(it.value);
      continue;
    }

    if (it.kind === 'dob') {
      if (current.dob) {
        flush();
      }
      current.dob = it.value;
      continue;
    }

    if (it.kind === 'doc') {
      if (current.doc) {
        flush();
      }
      current.doc = it.value;
      continue;
    }
  }
  flush();

  // Merge orphan attribute-only groups (e.g., stray DOB/doc line with no name) into adjacent record ONLY if there's an unfilled slot
  const merged: RawPassengerGroup[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!g.name) {
      const prev = merged[merged.length - 1];
      if (prev && ((g.dob && !prev.dob) || (g.doc && !prev.doc) || (g.titles.length > 0 && prev.titles.length === 0))) {
        if (g.dob && !prev.dob) prev.dob = g.dob;
        if (g.doc && !prev.doc) prev.doc = g.doc;
        if (g.titles.length > 0 && prev.titles.length === 0) prev.titles.push(...g.titles);
        continue;
      }
      continue;
    }
    merged.push(g);
  }

  // Realistic noise pruning: if the message ALREADY has at least one anchored passenger
  // (has DOB, DOC, or TITLE), drop bare unanchored prose/destination/footer chunks!
  const hasAnchored = merged.some(g => !!g.dob || !!g.doc || g.titles.length > 0);
  if (!hasAnchored) return merged;

  const filtered: RawPassengerGroup[] = [];
  for (const g of merged) {
    if (g.dob || g.doc || g.titles.length > 0) {
      filtered.push(g);
      continue;
    }
    // Keep bare name ONLY if it is on a clean list item (`1. Name`, `- Name`) OR is a clean multi-word name
    // with NO prose trigger right before it (like `đi Đà Nẵng`, `bay Phú Quốc`, `Liên hệ Dũng`).
    const n = g.name!;
    const isList = hasListMarkerBefore(tokens, n.tokenStart);
    const prevTk = n.tokenStart > 0 ? tokens[n.tokenStart - 1] : undefined;
    const isDestination = prevTk && ['di', 'bay', 've', 'toi', 'den', 'tai', 'o', 'tu'].includes(prevTk.fold);
    const isStandaloneSingle = n.reasons.includes('SINGLE_WORD_NAME');
    if (isList && !isStandaloneSingle) {
      filtered.push(g);
    } else if (!isDestination && !isStandaloneSingle && n.fullName.split(' ').length >= 2) {
      // Only keep unanchored multi-word chunks on their own short line (NOT inline inside a prose sentence!)
      const lineIdx = getLineIdx(tokens, n.tokenStart);
      const lineTokCount = tokens.filter(t => t.lineIdx === lineIdx && t.kind !== 'nl' && t.kind !== 'blank_nl').length;
      if (lineTokCount <= 5) {
        filtered.push(g);
      }
    }
  }
  return filtered.length > 0 ? filtered : merged;
}

export function segmentPassengers(
  tokens: readonly Token[],
  names: readonly NameCandidate[],
  dobs: readonly DateCandidate[],
  docs: readonly DocumentCandidate[],
  titles: readonly TitleCandidate[],
): SegmentationOutput {
  const items: SpanItem[] = [];
  for (const n of names) {
    items.push({ kind: 'name', value: n, tokenStart: n.tokenStart, tokenEnd: n.tokenEnd, lineIdx: getLineIdx(tokens, n.tokenStart) });
  }
  for (const d of dobs) {
    if (d.kind === 'dob') {
      items.push({ kind: 'dob', value: d, tokenStart: d.tokenStart, tokenEnd: d.tokenEnd, lineIdx: getLineIdx(tokens, d.tokenStart) });
    }
  }
  for (const doc of docs) {
    if (doc.kind === 'document') {
      items.push({ kind: 'doc', value: doc, tokenStart: doc.tokenStart, tokenEnd: doc.tokenEnd, lineIdx: getLineIdx(tokens, doc.tokenStart) });
    }
  }
  for (const t of titles) {
    items.push({ kind: 'title', value: t, tokenStart: t.tokenStart, tokenEnd: t.tokenEnd, lineIdx: getLineIdx(tokens, t.tokenStart) });
  }

  items.sort((a, b) => a.tokenStart - b.tokenStart || a.tokenEnd - b.tokenEnd);

  const warnings: ReasonCode[] = [];

  // Guard against leading uncued message dates before the first name on a separate line
  // (e.g., `Gửi ngày 28/12/2025\nNguyễn Văn An 15/03/1995 C1234567` — NEVER shift DOB/DOC across passengers!)
  const firstNameItem = items.find(x => x.kind === 'name');
  const firstDobLine = items.find(x => x.kind === 'dob')?.lineIdx ?? -1;
  const nameLinesBeforeOrAt = firstNameItem ? firstNameItem.lineIdx : -1;
  const filteredItems: SpanItem[] = [];
  let droppedLeadingDate = false;
  if (firstNameItem && firstDobLine >= 0 && firstDobLine < nameLinesBeforeOrAt) {
    const namesOnFirstNameLine = items.filter(x => x.kind === 'name' && x.lineIdx === nameLinesBeforeOrAt);
    const hasDobOnFirstNameLine = items.some(x => x.kind === 'dob' && x.lineIdx === nameLinesBeforeOrAt);
    // Check if the leading date sits on a header/non-labeled line with NO `ns/sn/dob/sinh` cue
    const leadingDobs = items.filter((x): x is Extract<SpanItem, { kind: 'dob' }> => x.kind === 'dob' && x.lineIdx < nameLinesBeforeOrAt);
    const isColumnLike = detectColumnPaste(items);
    if (!isColumnLike && leadingDobs.length === 1 && !leadingDobs[0].value.hasCue && (hasDobOnFirstNameLine || namesOnFirstNameLine.length > 0)) {
      const leadDob = leadingDobs[0];
      const leadLineHasDoc = items.some(x => x.kind === 'doc' && x.lineIdx === leadDob.lineIdx);
      if (!leadLineHasDoc && hasDobOnFirstNameLine) {
        droppedLeadingDate = true;
        warnings.push('UNASSIGNED_TOKENS_DROPPED');
        for (const it of items) {
          if (it === leadDob) continue;
          filteredItems.push(it);
        }
      } else {
        filteredItems.push(...items);
      }
    } else {
      filteredItems.push(...items);
    }
  } else {
    filteredItems.push(...items);
  }
  const activeItems = filteredItems;

  // Special case: column paste (stacked names, DOBs, docs in ANY block order)
  if (detectColumnPaste(activeItems)) {
    const colNames = activeItems.filter((x): x is Extract<SpanItem, { kind: 'name' }> => x.kind === 'name');
    const colDobs = activeItems.filter((x): x is Extract<SpanItem, { kind: 'dob' }> => x.kind === 'dob');
    const colDocs = activeItems.filter((x): x is Extract<SpanItem, { kind: 'doc' }> => x.kind === 'doc');
    const colTitles = activeItems.filter((x): x is Extract<SpanItem, { kind: 'title' }> => x.kind === 'title');

    const verified = isColumnPasteVerifiedByCccd(colNames, colDobs, colDocs);
    const groups: RawPassengerGroup[] = colNames.map((n, idx) => ({
      name: n.value,
      dob: colDobs[idx]?.value,
      doc: colDocs[idx]?.value,
      titles: colTitles.length === colNames.length && colTitles[idx] ? [colTitles[idx].value] : [],
      reasons: verified ? [] : ['COLUMN_PASTE_REVIEW'],
    }));
    if (!verified) warnings.push('COLUMN_PASTE_REVIEW');
    return { groups, isColumnPaste: true, warnings };
  }

  const fwd = runAccumulator(activeItems, tokens, 'forward');
  const bwd = runAccumulator(activeItems, tokens, 'backward');

  // If a leading stray date was dropped, OR if multiple names sit on one line while DOB/doc lines follow separately
  // (`An, Bình\n15/03/1995\n20/08/1992`), mark affected groups as ASSIGNMENT_AMBIGUOUS so nothing is silently swapped!
  if (droppedLeadingDate && fwd.length > 0) {
    fwd[0].reasons.push('ASSIGNMENT_AMBIGUOUS');
    if (!warnings.includes('ASSIGNMENT_AMBIGUOUS')) warnings.push('ASSIGNMENT_AMBIGUOUS');
  }
  const allActiveNames = activeItems.filter(x => x.kind === 'name');
  const allActiveDobs = activeItems.filter(x => x.kind === 'dob');
  if (allActiveNames.length >= 2 && allActiveDobs.length >= 1) {
    const firstLineNames = allActiveNames.filter(n => n.lineIdx === allActiveNames[0].lineIdx);
    const dobsOnLaterLines = allActiveDobs.filter(d => d.lineIdx > allActiveNames[0].lineIdx);
    const docsOnLaterLines = activeItems.filter(x => x.kind === 'doc' && x.lineIdx > allActiveNames[0].lineIdx);
    if (firstLineNames.length >= 2 && (dobsOnLaterLines.length > 0 || docsOnLaterLines.length > 0)) {
      const noDobOnFirstLine = !allActiveDobs.some(d => d.lineIdx === allActiveNames[0].lineIdx);
      if (noDobOnFirstLine) {
        for (const g of fwd) g.reasons.push('ASSIGNMENT_AMBIGUOUS');
        if (!warnings.includes('ASSIGNMENT_AMBIGUOUS')) warnings.push('ASSIGNMENT_AMBIGUOUS');
      }
    }
  }

  // Compare forward vs backward bindings; if they disagree on title/dob/doc assignment, flag ambiguity!
  if (fwd.length === bwd.length) {
    for (let i = 0; i < fwd.length; i++) {
      const fTitles = fwd[i].titles.map(t => t.tokenStart).join(',');
      const bTitles = bwd[i].titles.map(t => t.tokenStart).join(',');
      if (fTitles !== bTitles) {
        fwd[i].reasons.push('ASSIGNMENT_AMBIGUOUS');
        if (!warnings.includes('ASSIGNMENT_AMBIGUOUS')) {
          warnings.push('ASSIGNMENT_AMBIGUOUS');
        }
      }
    }
  } else if (bwd.length > 0 && fwd.length > 0) {
    for (const g of fwd) {
      g.reasons.push('ASSIGNMENT_AMBIGUOUS');
    }
    warnings.push('ASSIGNMENT_AMBIGUOUS');
  }

  // Also attach invalid DOBs to the passenger group on the same line so `needsReview` is true!
  for (const d of dobs) {
    if (d.reasons.includes('INVALID_DOB')) {
      const ln = getLineIdx(tokens, d.tokenStart);
      const hit = fwd.find(g => g.name && getLineIdx(tokens, g.name.tokenStart) === ln);
      if (hit && !hit.reasons.includes('INVALID_DOB')) {
        hit.reasons.push('INVALID_DOB');
      }
      if (!warnings.includes('INVALID_DOB')) warnings.push('INVALID_DOB');
    }
  }

  return { groups: fwd, isColumnPaste: false, warnings };
}
