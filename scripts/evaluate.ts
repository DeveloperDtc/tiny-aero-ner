/**
 * Unified evaluator for PassengerNER (v0.5 content-aligned):
 *  - Compares frozen legacy baseline, hybrid (no CRF), and hybrid+CRF on any JSONL split.
 *  - Uses content-aligned greedy bipartite matching on (fullName, birthday, documentCode)
 *    so a single phantom at index 0 NEVER shifts and mis-scores every later passenger.
 *  - Reports:
 *      PEM      = all scored fields exact (with reviewFields checked for value too)
 *      ValPEM   = all gold values exact regardless of accepted/review
 *      DEM      = document exact match
 *      Count    = exact message passenger count
 *      Cov      = CORRECT accepted fields / gold fields (no inflation from wrong/phantom fields!)
 *      FAR      = wrong accepted fields (incl. phantoms) / total accepted fields
 *      Hall     = hallucinated documentCode or fullName tokens not in source
 *      Swaps    = true cross-passenger accepted DOB/documentCode swaps
 *      Ph       = unmatched extra (phantom) predicted passengers
 *      SurGiv   = surname/givenName exact accuracy (when gold provides them)
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { processString as legacyProcessString } from '../baseline/legacy-runner.ts';
import { applyDisagreementGuard } from '../src/neural/disagreement.ts';
import { parsePassengersNeural } from '../src/neural/decode.ts';
import { parsePassengers } from '../src/parse.ts';
import { foldAscii } from '../src/normalize.ts';
import type { DatasetRecord, EvalPassengerGold, PassengerData, PassengerResult } from '../src/types.ts';

interface MsgScore {
  id: string;
  slice: string;
  paxTotal: number;
  paxExact: number;
  paxValueExact: number;
  acceptedFields: number;
  correctAcceptedFields: number;
  wrongAcceptedFields: number;
  goldFields: number;
  docGold: number;
  docExact: number;
  countExact: number;
  hallucinations: number;
  swaps: number;
  phantoms: number;
  surGivGold: number;
  surGivExact: number;
}

interface PredItem {
  data: PassengerData;
  raw?: PassengerResult;
}

const COMPARE_FIELDS: readonly (keyof PassengerData)[] = [
  'fullName',
  'birthday',
  'gender',
  'type',
  'documentType',
  'documentCode',
];

function legacyToCivilDate(iso?: string): string | undefined {
  if (!iso) return undefined;
  return iso.slice(0, 10);
}

function legacyToPassengerData(raw: Record<string, unknown>): PassengerData {
  const out: PassengerData = {};
  if (typeof raw.fullName === 'string') {
    out.fullName = raw.fullName.toUpperCase().replace(/\s+/g, ' ').trim();
  } else if (typeof raw.surname === 'string' && typeof raw.givenName === 'string') {
    out.fullName = `${raw.surname} ${raw.givenName}`.toUpperCase().replace(/\s+/g, ' ').trim();
  }
  if (typeof raw.birthday === 'string') out.birthday = legacyToCivilDate(raw.birthday);
  if (raw.gender === 0) out.gender = 'F';
  else if (raw.gender === 1) out.gender = 'M';
  if (raw.type === 'ADT' || raw.type === 'CHD' || raw.type === 'INF') out.type = raw.type;
  if (raw.documentType === 'I') out.documentType = 'CCCD';
  else if (raw.documentType === 'P') out.documentType = 'PASSPORT';
  if (typeof raw.documentCode === 'string') out.documentCode = raw.documentCode.toUpperCase();
  return out;
}

function matchScore(g: EvalPassengerGold, p: PredItem): number {
  const pName = p.raw?.fields.fullName.value ?? p.data.fullName;
  const pDob = p.raw?.fields.birthday.value ?? p.data.birthday;
  const pDoc = p.raw?.fields.documentCode.value ?? p.data.documentCode;
  let score = 0;
  if (g.documentCode && pDoc && g.documentCode === pDoc) score += 100;
  if (g.fullName && pName && g.fullName === pName) score += 60;
  else if (g.fullName && pName) {
    const gSet = new Set(g.fullName.split(' '));
    const pWords = pName.split(' ');
    const overlap = pWords.filter(w => gSet.has(w)).length;
    if (overlap > 0) score += (overlap / Math.max(gSet.size, pWords.length)) * 30;
  }
  if (g.birthday && pDob && g.birthday === pDob) score += 40;
  return score;
}

function alignPassengers(
  goldPax: readonly EvalPassengerGold[],
  preds: readonly PredItem[],
): { matchedPredIdx: (number | null)[]; unmatchedPreds: number[] } {
  const pairs: Array<{ gi: number; pi: number; score: number }> = [];
  for (let gi = 0; gi < goldPax.length; gi++) {
    for (let pi = 0; pi < preds.length; pi++) {
      const score = matchScore(goldPax[gi], preds[pi]);
      if (score >= 15) pairs.push({ gi, pi, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.gi - b.gi || a.pi - b.pi);

  const matchedPredIdx: (number | null)[] = new Array(goldPax.length).fill(null);
  const usedG = new Set<number>();
  const usedP = new Set<number>();
  for (const pair of pairs) {
    if (usedG.has(pair.gi) || usedP.has(pair.pi)) continue;
    matchedPredIdx[pair.gi] = pair.pi;
    usedG.add(pair.gi);
    usedP.add(pair.pi);
  }
  const unmatchedPreds: number[] = [];
  for (let pi = 0; pi < preds.length; pi++) {
    if (!usedP.has(pi)) unmatchedPreds.push(pi);
  }
  return { matchedPredIdx, unmatchedPreds };
}

function isNameGroundedInSource(fullName: string, foldedSource: string): boolean {
  const srcTokens = new Set(foldedSource.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
  const words = fullName.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every(w => srcTokens.has(w) || foldedSource.replace(/[^a-z0-9]/g, '').includes(w));
}

function scoreMessage(
  rec: DatasetRecord,
  engine: 'legacy' | 'hybrid' | 'hybrid+crf' | 'neural' | 'hybrid+guard' | 'hybrid+gname',
): MsgScore {
  const goldPax = rec.passengers;
  const count: MsgScore = {
    id: rec.id,
    slice: rec.slice,
    paxTotal: goldPax.length,
    paxExact: 0,
    paxValueExact: 0,
    acceptedFields: 0,
    correctAcceptedFields: 0,
    wrongAcceptedFields: 0,
    goldFields: 0,
    docGold: 0,
    docExact: 0,
    countExact: 0,
    hallucinations: 0,
    swaps: 0,
    phantoms: 0,
    surGivGold: 0,
    surGivExact: 0,
  };

  let preds: PredItem[] = [];
  if (engine === 'legacy') {
    const folded = rec.text
      .trim()
      .toLocaleLowerCase()
      .replace(/Đ/g, 'D')
      .replace(/đ/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const leg = legacyProcessString(folded) as Array<Record<string, unknown>>;
    preds = leg.map(x => ({ data: legacyToPassengerData(x) }));
  } else if (engine === 'neural') {
    const res = parsePassengersNeural(rec.text, {
      flightDate: rec.flightDate ?? '2026-06-15',
      today: rec.today ?? '2026-01-10',
    });
    preds = res.passengers.map(p => ({ data: p.data, raw: p }));
  } else if (engine === 'hybrid+guard' || engine === 'hybrid+gname') {
    const hyb = parsePassengers(rec.text, {
      flightDate: rec.flightDate ?? '2026-06-15',
      today: rec.today ?? '2026-01-10',
      useCrf: false,
    });
    const neu = parsePassengersNeural(rec.text, {
      flightDate: rec.flightDate ?? '2026-06-15',
      today: rec.today ?? '2026-01-10',
    });
    const res = applyDisagreementGuard(
      hyb,
      neu,
      engine === 'hybrid+gname' ? { fields: ['fullName'] } : undefined,
    );
    preds = res.passengers.map(p => ({ data: p.data, raw: p }));
  } else {
    const res = parsePassengers(rec.text, {
      flightDate: rec.flightDate ?? '2026-06-15',
      today: rec.today ?? '2026-01-10',
      useCrf: engine === 'hybrid+crf',
    });
    preds = res.passengers.map(p => ({ data: p.data, raw: p }));
  }

  count.countExact = preds.length === goldPax.length ? 1 : 0;
  const normDocText = rec.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const foldedSource = foldAscii(rec.text);

  const { matchedPredIdx, unmatchedPreds } = alignPassengers(goldPax, preds);

  for (let i = 0; i < goldPax.length; i++) {
    const g: EvalPassengerGold = goldPax[i];
    const pi = matchedPredIdx[i];
    const predObj = pi !== null ? preds[pi] : undefined;
    const pData = predObj?.data ?? {};
    const reviewSet = new Set(g.reviewFields ?? []);

    // Secondary surname / givenName scoring
    if (g.surname !== undefined || g.givenName !== undefined) {
      count.surGivGold++;
      const pSur = predObj?.raw?.fields.surname.value ?? pData.surname;
      const pGiv = predObj?.raw?.fields.givenName.value ?? pData.givenName;
      if ((g.surname === undefined || pSur === g.surname) && (g.givenName === undefined || pGiv === g.givenName)) {
        count.surGivExact++;
      }
    }

    if (g.documentCode && g.documentType) {
      count.docGold++;
      const expectedReviewDoc = reviewSet.has('documentCode') || reviewSet.has('documentType');
      if (expectedReviewDoc && predObj?.raw) {
        const dt = predObj.raw.fields.documentType;
        const dc = predObj.raw.fields.documentCode;
        const rightReviewVal = dt.value === g.documentType && dc.value === g.documentCode;
        if ((dt.status === 'review' || dc.status === 'review') && rightReviewVal) count.docExact++;
      } else if (pData.documentType === g.documentType && pData.documentCode === g.documentCode) {
        count.docExact++;
      }
    }

    let allExact = !!predObj;
    let allValueExact = !!predObj;
    for (const field of COMPARE_FIELDS) {
      const gVal = g[field];
      const pVal = pData[field];
      const fResult = predObj?.raw?.fields[field];
      const anyVal = fResult?.value ?? pVal;

      if (gVal !== undefined) {
        count.goldFields++;
        if (anyVal !== gVal) allValueExact = false;
      } else if (pVal !== undefined) {
        allValueExact = false;
      }

      // True cross-passenger swap check: accepted DOB or docCode matches another passenger's gold value
      if ((field === 'birthday' || field === 'documentCode') && pVal !== undefined && gVal !== pVal) {
        if (goldPax.some((other, oi) => oi !== i && other[field] === pVal)) {
          count.swaps++;
        }
      }

      // Hallucination check: documentCode AND fullName must be grounded in source text
      if (field === 'documentCode' && pVal !== undefined) {
        const normVal = String(pVal).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!normDocText.includes(normVal)) count.hallucinations++;
      }
      if (field === 'fullName' && pVal !== undefined) {
        if (!isNameGroundedInSource(String(pVal), foldedSource)) count.hallucinations++;
      }

      if (pVal !== undefined) {
        count.acceptedFields++;
        if (gVal === undefined || pVal !== gVal || reviewSet.has(field)) {
          count.wrongAcceptedFields++;
          allExact = false;
        } else {
          count.correctAcceptedFields++;
        }
      } else if (reviewSet.has(field)) {
        // Must be flagged `review` AND hold the right value (fixes blind credit bug!)
        if (fResult && fResult.status === 'review' && (gVal === undefined || fResult.value === gVal)) {
          // Valid review!
        } else {
          allExact = false;
        }
      } else if (gVal !== undefined) {
        allExact = false;
      }
    }

    if (allExact) count.paxExact++;
    if (allValueExact) count.paxValueExact++;
  }

  // Score every unmatched phantom passenger
  for (const pi of unmatchedPreds) {
    count.phantoms++;
    const pData = preds[pi].data;
    for (const field of COMPARE_FIELDS) {
      if (pData[field] !== undefined) {
        count.acceptedFields++;
        count.wrongAcceptedFields++;
        if (field === 'documentCode') {
          const normVal = String(pData[field]).toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (!normDocText.includes(normVal)) count.hallucinations++;
        }
        if (field === 'fullName' && !isNameGroundedInSource(String(pData[field]), foldedSource)) {
          count.hallucinations++;
        }
      }
    }
  }

  return count;
}

function aggregate(scores: readonly MsgScore[]) {
  let paxTotal = 0, paxExact = 0, paxVal = 0, acc = 0, okAcc = 0, wrongAcc = 0, goldF = 0, docG = 0, docE = 0, cntE = 0, hall = 0, swaps = 0, phantoms = 0, sgG = 0, sgE = 0;
  for (const s of scores) {
    paxTotal += s.paxTotal;
    paxExact += s.paxExact;
    paxVal += s.paxValueExact;
    acc += s.acceptedFields;
    okAcc += s.correctAcceptedFields;
    wrongAcc += s.wrongAcceptedFields;
    goldF += s.goldFields;
    docG += s.docGold;
    docE += s.docExact;
    cntE += s.countExact;
    hall += s.hallucinations;
    swaps += s.swaps;
    phantoms += s.phantoms;
    sgG += s.surGivGold;
    sgE += s.surGivExact;
  }
  return {
    messages: scores.length,
    paxTotal,
    pem: paxTotal ? (paxExact / paxTotal) * 100 : 100,
    valPem: paxTotal ? (paxVal / paxTotal) * 100 : 100,
    dem: docG ? (docE / docG) * 100 : 100,
    countAcc: scores.length ? (cntE / scores.length) * 100 : 100,
    coverage: goldF ? (okAcc / goldF) * 100 : 100,
    far: acc ? (wrongAcc / acc) * 100 : 0,
    surGivAcc: sgG ? (sgE / sgG) * 100 : 100,
    surGivGold: sgG,
    acceptedFields: acc,
    correctAcceptedFields: okAcc,
    wrongAcceptedFields: wrongAcc,
    hallucinations: hall,
    swaps,
    phantoms,
  };
}

function pairedBootstrap(
  a: readonly MsgScore[],
  b: readonly MsgScore[],
  iters = 2000,
): { pemDiff: number; pemLo: number; pemHi: number; covDiff: number; covLo: number; covHi: number; farDiff: number } {
  const n = a.length;
  let s = 123456789;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pemDiffs: number[] = [];
  const covDiffs: number[] = [];
  for (let it = 0; it < iters; it++) {
    let ap = 0, bp = 0, pt = 0, aa = 0, ba = 0, gf = 0;
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng() * n);
      ap += a[idx].paxExact;
      bp += b[idx].paxExact;
      pt += a[idx].paxTotal;
      aa += a[idx].correctAcceptedFields;
      ba += b[idx].correctAcceptedFields;
      gf += a[idx].goldFields;
    }
    pemDiffs.push(pt ? ((bp - ap) / pt) * 100 : 0);
    covDiffs.push(gf ? ((ba - aa) / gf) * 100 : 0);
  }
  pemDiffs.sort((x, y) => x - y);
  covDiffs.sort((x, y) => x - y);
  const aggA = aggregate(a);
  const aggB = aggregate(b);
  return {
    pemDiff: aggB.pem - aggA.pem,
    pemLo: pemDiffs[Math.floor(iters * 0.025)],
    pemHi: pemDiffs[Math.floor(iters * 0.975)],
    covDiff: aggB.coverage - aggA.coverage,
    covLo: covDiffs[Math.floor(iters * 0.025)],
    covHi: covDiffs[Math.floor(iters * 0.975)],
    farDiff: aggB.far - aggA.far,
  };
}

function loadSet(name: string): DatasetRecord[] {
  const pathMap: Record<string, string> = {
    dev: join(process.cwd(), 'data', 'dev.jsonl'),
    sealed: join(process.cwd(), 'data', 'sealed.jsonl'),
    sealed_v2: join(process.cwd(), 'data', 'sealed_v2.jsonl'),
    test_neon: join(process.cwd(), 'data', 'realistic', 'test_neon.jsonl'),
    multi_msg_paste: join(process.cwd(), 'data', 'realistic', 'multi_msg_paste.jsonl'),
    unseen: join(process.cwd(), 'data', 'generated', 'test_unseen.jsonl'),
    dev_syn: join(process.cwd(), 'data', 'generated', 'dev_syn.jsonl'),
  };
  const fp = pathMap[name] ?? name;
  const raw = readFileSync(fp, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map(l => JSON.parse(l) as DatasetRecord);
}

function fmt(m: ReturnType<typeof aggregate>, label: string): void {
  const sg = m.surGivGold > 0 ? ` | SurGiv=${m.surGivAcc.toFixed(1)}%` : '';
  console.log(
    `${label.padEnd(12)} | msgs=${m.messages} pax=${m.paxTotal} | PEM=${m.pem.toFixed(2)}% | ValPEM=${m.valPem.toFixed(2)}% | DEM=${m.dem.toFixed(2)}% | Count=${m.countAcc.toFixed(2)}% | Cov=${m.coverage.toFixed(2)}% | FAR=${m.far.toFixed(2)}% (${m.wrongAcceptedFields}/${m.acceptedFields}) | Hall=${m.hallucinations} | Swaps=${m.swaps} | Ph=${m.phantoms}${sg}`,
  );
}

function printSliceTable(scores: readonly MsgScore[], label: string): void {
  const slices = [...new Set(scores.map(s => s.slice))].sort();
  console.log(`\nPer-slice (${label}):`);
  for (const sl of slices) {
    const m = aggregate(scores.filter(s => s.slice === sl));
    console.log(
      `  ${sl.padEnd(21)} | pax=${String(m.paxTotal).padStart(3)} | PEM=${m.pem.toFixed(1).padStart(5)}% | DEM=${m.dem.toFixed(1).padStart(5)}% | Cov=${m.coverage.toFixed(1).padStart(5)}% | FAR=${m.far.toFixed(1).padStart(5)}% | Ph=${m.phantoms}`,
    );
  }
}

function main(): void {
  const args = process.argv.slice(2);
  let setName = 'dev';
  let useCrf = false;
  let useNeural = false;
  let useGuard = false;
  let compare = false;
  let slices = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--set' && args[i + 1]) setName = args[++i];
    if (args[i] === '--crf') useCrf = true;
    if (args[i] === '--neural') useNeural = true;
    if (args[i] === '--guard') useGuard = true;
    if (args[i] === '--compare') compare = true;
    if (args[i] === '--slices') slices = true;
  }

  const records = loadSet(setName);
  console.log(`=== Evaluation (content-aligned): set=${setName} (${records.length} messages) ===`);

  const legScores = records.map(r => scoreMessage(r, 'legacy'));
  const hybScores = records.map(r => scoreMessage(r, 'hybrid'));

  fmt(aggregate(legScores), 'legacy');
  fmt(aggregate(hybScores), 'hybrid');

  if (useNeural) {
    const neuScores = records.map(r => scoreMessage(r, 'neural'));
    fmt(aggregate(neuScores), 'neural');
    if (compare) {
      const boot = pairedBootstrap(hybScores, neuScores);
      console.log(`\nPaired Bootstrap (neural - hybrid, 2000 resamples):`);
      console.log(
        `  PEM diff: ${boot.pemDiff >= 0 ? '+' : ''}${boot.pemDiff.toFixed(2)} pp  [95% CI: ${boot.pemLo.toFixed(2)}, ${boot.pemHi.toFixed(2)}]`,
      );
      console.log(
        `  Cov diff: ${boot.covDiff >= 0 ? '+' : ''}${boot.covDiff.toFixed(2)} pp  [95% CI: ${boot.covLo.toFixed(2)}, ${boot.covHi.toFixed(2)}]`,
      );
      console.log(`  FAR diff: ${boot.farDiff >= 0 ? '+' : ''}${boot.farDiff.toFixed(2)} pp`);
    }
    if (useGuard) {
      fmt(aggregate(records.map(r => scoreMessage(r, 'hybrid+gname'))), 'hyb+gname');
      fmt(aggregate(records.map(r => scoreMessage(r, 'hybrid+guard'))), 'hyb+guard');
    }
    if (slices) {
      printSliceTable(hybScores, 'hybrid');
      printSliceTable(neuScores, 'neural');
    }
  } else if (useCrf || compare) {
    const crfScores = records.map(r => scoreMessage(r, 'hybrid+crf'));
    fmt(aggregate(crfScores), 'hybrid+crf');

    if (compare) {
      const boot = pairedBootstrap(hybScores, crfScores);
      console.log(`\nPaired Bootstrap (hybrid+crf - hybrid, 2000 resamples):`);
      console.log(
        `  PEM diff: ${boot.pemDiff >= 0 ? '+' : ''}${boot.pemDiff.toFixed(2)} pp  [95% CI: ${boot.pemLo.toFixed(2)}, ${boot.pemHi.toFixed(2)}]`,
      );
      console.log(
        `  Cov diff: ${boot.covDiff >= 0 ? '+' : ''}${boot.covDiff.toFixed(2)} pp  [95% CI: ${boot.covLo.toFixed(2)}, ${boot.covHi.toFixed(2)}]`,
      );
      console.log(`  FAR diff: ${boot.farDiff >= 0 ? '+' : ''}${boot.farDiff.toFixed(2)} pp`);

      const shipCrf =
        boot.farDiff <= 0 &&
        ((boot.pemDiff >= 2 && boot.pemLo > 0) || (boot.covDiff >= 5 && boot.covLo > 0));
      console.log(`\nGATE VERDICT: ${shipCrf ? 'SHIP CRF (default useCrf=true)' : 'STOP AT HYBRID (keep CRF disabled)'}`);
    }
    if (slices) {
      printSliceTable(hybScores, 'hybrid');
      printSliceTable(crfScores, 'hybrid+crf');
    }
  } else if (slices) {
    printSliceTable(hybScores, 'hybrid');
  }
}

main();
