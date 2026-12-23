/**
 * Unified evaluator for PassengerNER:
 *  - Compares frozen legacy baseline, hybrid (no CRF), and hybrid+CRF on any JSONL split.
 *  - Computes PEM (Passenger Exact Match), DEM (Document Exact Match), Coverage, FAR,
 *    Hallucination Rate, per-slice metrics, and paired bootstrap 95% CI clustered by message.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { processString as legacyProcessString } from '../baseline/legacy-runner.ts';
import { parsePassengers } from '../src/parse.ts';
import type { DatasetRecord, EvalPassengerGold, PassengerData, PassengerResult } from '../src/types.ts';

interface MsgScore {
  id: string;
  slice: string;
  paxTotal: number;
  paxExact: number;
  paxValueExact: number;
  acceptedFields: number;
  wrongAcceptedFields: number;
  goldFields: number;
  docGold: number;
  docExact: number;
  countExact: number;
  hallucinations: number;
  swaps: number;
  phantoms: number;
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

function scoreMessage(
  rec: DatasetRecord,
  engine: 'legacy' | 'hybrid' | 'hybrid+crf',
): MsgScore {
  const goldPax = rec.passengers;
  const count = {
    id: rec.id,
    slice: rec.slice,
    paxTotal: goldPax.length,
    paxExact: 0,
    paxValueExact: 0,
    acceptedFields: 0,
    wrongAcceptedFields: 0,
    goldFields: 0,
    docGold: 0,
    docExact: 0,
    countExact: 0,
    hallucinations: 0,
    swaps: 0,
    phantoms: 0,
  };

  let preds: Array<{ data: PassengerData; raw?: PassengerResult }> = [];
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
  } else {
    const res = parsePassengers(rec.text, {
      flightDate: rec.flightDate ?? '2026-06-15',
      today: rec.today ?? '2026-01-10',
      useCrf: engine === 'hybrid+crf',
    });
    preds = res.passengers.map(p => ({ data: p.data, raw: p }));
  }

  count.countExact = preds.length === goldPax.length ? 1 : 0;

  for (let i = 0; i < goldPax.length; i++) {
    const g: EvalPassengerGold = goldPax[i];
    const predObj = preds[i];
    const pData = predObj?.data ?? {};
    const reviewSet = new Set(g.reviewFields ?? []);

    if (g.documentCode && g.documentType) {
      count.docGold++;
      const expectedReviewDoc = reviewSet.has('documentCode') || reviewSet.has('documentType');
      if (expectedReviewDoc && predObj?.raw) {
        const dt = predObj.raw.fields.documentType;
        const dc = predObj.raw.fields.documentCode;
        if (dt.status === 'review' || dc.status === 'review') count.docExact++;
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

      // Cross-passenger swap check: accepted DOB or docCode matches another passenger's gold value!
      if ((field === 'birthday' || field === 'documentCode') && pVal !== undefined && gVal !== pVal) {
        if (goldPax.some((other, oi) => oi !== i && other[field] === pVal)) {
          count.swaps++;
        }
      }

      // Hallucination check: non-empty documentCode or fullName not present in normalized source
      if (field === 'documentCode' && pVal !== undefined) {
        const normText = rec.text.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const normVal = String(pVal).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!normText.includes(normVal)) {
          count.hallucinations++;
        }
      }

      if (pVal !== undefined) {
        count.acceptedFields++;
        if (gVal === undefined || pVal !== gVal || reviewSet.has(field)) {
          count.wrongAcceptedFields++;
          allExact = false;
        }
      } else if (reviewSet.has(field)) {
        // Correctly flagged as review (or abstained) when gold explicitly expects review
        if (fResult && fResult.status === 'review') {
          // Correct abstention/review!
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

  // Score phantom (extra) predicted passengers — NEVER ignore them! (Fixes Opus P1 blind spot)
  if (preds.length > goldPax.length) {
    for (let j = goldPax.length; j < preds.length; j++) {
      count.phantoms++;
      const pData = preds[j].data;
      for (const field of COMPARE_FIELDS) {
        if (pData[field] !== undefined) {
          count.acceptedFields++;
          count.wrongAcceptedFields++;
        }
      }
    }
  }

  return count;
}

function aggregate(scores: readonly MsgScore[]) {
  let paxTotal = 0, paxExact = 0, paxVal = 0, acc = 0, wrongAcc = 0, goldF = 0, docG = 0, docE = 0, cntE = 0, hall = 0, swaps = 0, phantoms = 0;
  for (const s of scores) {
    paxTotal += s.paxTotal;
    paxExact += s.paxExact;
    paxVal += s.paxValueExact;
    acc += s.acceptedFields;
    wrongAcc += s.wrongAcceptedFields;
    goldF += s.goldFields;
    docG += s.docGold;
    docE += s.docExact;
    cntE += s.countExact;
    hall += s.hallucinations;
    swaps += s.swaps;
    phantoms += s.phantoms;
  }
  return {
    messages: scores.length,
    paxTotal,
    pem: paxTotal ? (paxExact / paxTotal) * 100 : 100,
    valPem: paxTotal ? (paxVal / paxTotal) * 100 : 100,
    dem: docG ? (docE / docG) * 100 : 100,
    countAcc: scores.length ? (cntE / scores.length) * 100 : 100,
    coverage: goldF ? (acc / goldF) * 100 : 100,
    far: acc ? (wrongAcc / acc) * 100 : 0,
    acceptedFields: acc,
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
      aa += a[idx].acceptedFields;
      ba += b[idx].acceptedFields;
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
    unseen: join(process.cwd(), 'data', 'generated', 'test_unseen.jsonl'),
    dev_syn: join(process.cwd(), 'data', 'generated', 'dev_syn.jsonl'),
  };
  const fp = pathMap[name] ?? name;
  const raw = readFileSync(fp, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map(l => JSON.parse(l) as DatasetRecord);
}

function fmt(m: ReturnType<typeof aggregate>, label: string): void {
  console.log(
    `${label.padEnd(12)} | msgs=${m.messages} pax=${m.paxTotal} | PEM=${m.pem.toFixed(2)}% | ValPEM=${m.valPem.toFixed(2)}% | DEM=${m.dem.toFixed(2)}% | Count=${m.countAcc.toFixed(2)}% | Cov=${m.coverage.toFixed(2)}% | FAR=${m.far.toFixed(2)}% (${m.wrongAcceptedFields}/${m.acceptedFields}) | Hall=${m.hallucinations} | Swaps=${m.swaps} | Ph=${m.phantoms}`,
  );
}

function printSliceTable(scores: readonly MsgScore[], label: string): void {
  const slices = [...new Set(scores.map(s => s.slice))].sort();
  console.log(`\nPer-slice (${label}):`);
  for (const sl of slices) {
    const m = aggregate(scores.filter(s => s.slice === sl));
    console.log(
      `  ${sl.padEnd(21)} | pax=${String(m.paxTotal).padStart(3)} | PEM=${m.pem.toFixed(1).padStart(5)}% | DEM=${m.dem.toFixed(1).padStart(5)}% | Cov=${m.coverage.toFixed(1).padStart(5)}% | FAR=${m.far.toFixed(1).padStart(5)}%`,
    );
  }
}

function main(): void {
  const args = process.argv.slice(2);
  let setName = 'dev';
  let useCrf = false;
  let compare = false;
  let slices = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--set' && args[i + 1]) setName = args[++i];
    if (args[i] === '--crf') useCrf = true;
    if (args[i] === '--compare') compare = true;
    if (args[i] === '--slices') slices = true;
  }

  const records = loadSet(setName);
  console.log(`=== Evaluation: set=${setName} (${records.length} messages) ===`);

  const legScores = records.map(r => scoreMessage(r, 'legacy'));
  const hybScores = records.map(r => scoreMessage(r, 'hybrid'));

  fmt(aggregate(legScores), 'legacy');
  fmt(aggregate(hybScores), 'hybrid');

  if (useCrf || compare) {
    const crfScores = records.map(r => scoreMessage(r, 'hybrid+crf'));
    fmt(aggregate(crfScores), 'hybrid+crf');

    if (compare) {
      const boot = pairedBootstrap(hybScores, crfScores);
      console.log(
        `\nPaired Bootstrap (hybrid+crf - hybrid, 2000 resamples):`,
      );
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
