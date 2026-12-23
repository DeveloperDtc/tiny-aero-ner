/**
 * Dual-Track Disagreement Guard (`Hybrid v0.5` x `HierSepCNN_CRF`).
 *
 * Empirical finding from independent Opus 5.6 audit on 700 messages:
 *  - Accepted fields where Hybrid & Neural agree:  0.87% error rate (3,330 fields)
 *  - Accepted fields where Hybrid & Neural disagree: 17.8% error rate (681 fields)
 *  - Accepted names where Hybrid & Neural disagree:  57.6% error rate (139 names — catches 80/99 wrong names!)
 *
 * Calling `applyDisagreementGuard(hybridRes, neuralRes)` downgrades contested `accepted`
 * fields to `review` without ever injecting unverified neural values.
 */

import type { FieldResult, ParseResult, PassengerData, PassengerFields, PassengerResult, ReasonCode } from '../types.ts';

const CHECK_FIELDS: readonly (keyof PassengerData)[] = [
  'fullName',
  'birthday',
  'gender',
  'type',
  'documentType',
  'documentCode',
];

function matchPax(a: PassengerResult, b: PassengerResult): number {
  const aDoc = a.fields.documentCode.value;
  const bDoc = b.fields.documentCode.value;
  const aName = a.fields.fullName.value;
  const bName = b.fields.fullName.value;
  const aDob = a.fields.birthday.value;
  const bDob = b.fields.birthday.value;
  let score = 0;
  if (aDoc && bDoc && aDoc === bDoc) score += 100;
  if (aName && bName && aName === bName) score += 60;
  else if (aName && bName) {
    const s = new Set(aName.split(' '));
    const w = bName.split(' ');
    const ov = w.filter(x => s.has(x)).length;
    if (ov > 0) score += (ov / Math.max(s.size, w.length)) * 30;
  }
  if (aDob && bDob && aDob === bDob) score += 40;
  return score;
}

export function applyDisagreementGuard(
  primary: ParseResult,
  challenger: ParseResult,
  opts?: { fields?: readonly (keyof PassengerData)[] },
): ParseResult {
  const fieldsToCheck = new Set(opts?.fields ?? CHECK_FIELDS);
  const usedB = new Set<number>();
  const globalWarnings = new Set<ReasonCode>(primary.warnings);

  const passengers: PassengerResult[] = primary.passengers.map(pa => {
    let bestJ = -1;
    let bestS = 0;
    for (let j = 0; j < challenger.passengers.length; j++) {
      if (usedB.has(j)) continue;
      const sc = matchPax(pa, challenger.passengers[j]);
      if (sc >= 15 && sc > bestS) {
        bestS = sc;
        bestJ = j;
      }
    }
    const pb = bestJ >= 0 ? challenger.passengers[bestJ] : undefined;
    if (bestJ >= 0) usedB.add(bestJ);

    const newFields: PassengerFields = { ...pa.fields };
    const paxWarnings = new Set<ReasonCode>(pa.warnings);
    let needsReview = pa.needsReview;

    for (const k of CHECK_FIELDS) {
      if (!fieldsToCheck.has(k)) continue;
      const fa = pa.fields[k];
      const bVal = pb ? (pb.fields[k].value ?? pb.data[k]) : undefined;
      if (fa.status === 'missing') {
        if (bVal !== undefined) {
          const updated: FieldResult<never> = {
            ...(fa as FieldResult<never>),
            status: 'review',
            reasons: [...new Set([...fa.reasons, 'LOW_CONFIDENCE' as ReasonCode])],
            alternatives: [bVal as never],
          };
          (newFields as unknown as Record<string, unknown>)[k] = updated;
          paxWarnings.add('LOW_CONFIDENCE');
          globalWarnings.add('LOW_CONFIDENCE');
          needsReview = true;
        }
        continue;
      }
      if (fa.status !== 'accepted') continue;
      if (bVal !== fa.value) {
        const updated: FieldResult<never> = {
          ...(fa as FieldResult<never>),
          status: 'review',
          reasons: [...new Set([...fa.reasons, 'LOW_CONFIDENCE' as ReasonCode])],
          ...(bVal !== undefined ? { alternatives: [bVal as never] } : {}),
        };
        (newFields as unknown as Record<string, unknown>)[k] = updated;
        paxWarnings.add('LOW_CONFIDENCE');
        globalWarnings.add('LOW_CONFIDENCE');
        needsReview = true;
      }
    }

    const data: PassengerData = {};
    for (const k of Object.keys(newFields) as (keyof PassengerFields)[]) {
      const fr = newFields[k];
      if (fr.status === 'accepted' && fr.value !== undefined) {
        (data as Record<string, unknown>)[k] = fr.value;
      }
    }

    return { ...pa, fields: newFields, data, needsReview, warnings: [...paxWarnings] };
  });

  return { ...primary, passengers, warnings: [...globalWarnings] };
}
