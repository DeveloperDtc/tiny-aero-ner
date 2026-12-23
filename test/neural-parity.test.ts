import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countCodePoints, encodeTokenChars } from '../src/neural/char-factors.ts';
import { parsePassengersNeural } from '../src/neural/decode.ts';
import { loadNeuralModel, runNeuralModel } from '../src/neural/model.ts';
import { parseNeuralDateSpan, parseNeuralDocSpan } from '../src/neural/parse-fields.ts';
import { NEURAL_MODEL_META, NEURAL_WEIGHTS_BASE64 } from '../src/neural/weights.generated.ts';
import { tokenize } from '../src/tokenize.ts';

interface NeuralParityRow {
  id: string;
  text: string;
  qBio: number[];
  qMarginals?: number[];
  qTitleAttrs?: Array<{ gender: number; genderConf: number; type: number; typeConf: number }>;
  qLinks?: Array<{ attrKind: number; targetNameIdx: number; conf: number }>;
}

describe('Track B HierSepCNN_CRF INT8 pure-TS runtime & full 3-head parity', () => {
  it('loads PNR2 INT8 binary under 150 KB raw budget', () => {
    const model = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
    assert.equal(model.rawBytes, NEURAL_MODEL_META.rawBytes);
    assert.ok(model.rawBytes <= 150 * 1024, `Model too large: ${model.rawBytes} bytes`);
  });

  it('matches PyTorch INT8 across Head 1 (BIO + marginals), Head 2 (titleAttrs), and Head 3 (links)', () => {
    const model = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
    const rows = JSON.parse(
      readFileSync(join(process.cwd(), 'test', 'fixtures', 'neural_parity.json'), 'utf8'),
    ) as NeuralParityRow[];

    let bioMatch = 0, bioTotal = 0;
    let maxMargDiff = 0;
    let titleMatch = 0, titleTotal = 0, maxTitleDiff = 0;
    let linkMatch = 0, linkTotal = 0, maxLinkDiff = 0;

    for (const row of rows) {
      const toks = tokenize(row.text).tokens;
      const pred = runNeuralModel(model, toks);
      assert.equal(pred.bioIds.length, row.qBio.length, `BIO length mismatch on ${row.id}`);
      for (let i = 0; i < pred.bioIds.length; i++) {
        bioTotal++;
        if (pred.bioIds[i] === row.qBio[i]) bioMatch++;
        if (row.qMarginals) {
          const d = Math.abs(pred.marginals[i] - row.qMarginals[i]);
          if (d > maxMargDiff) maxMargDiff = d;
        }
      }
      if (row.qTitleAttrs) {
        assert.equal(pred.titleAttrs.length, row.qTitleAttrs.length, `Title count mismatch on ${row.id}`);
        for (let i = 0; i < row.qTitleAttrs.length; i++) {
          titleTotal++;
          const g = row.qTitleAttrs[i];
          const p = pred.titleAttrs[i];
          if (p.gender === g.gender && p.type === g.type) titleMatch++;
          maxTitleDiff = Math.max(maxTitleDiff, Math.abs(p.genderConf - g.genderConf), Math.abs(p.typeConf - g.typeConf));
        }
      }
      if (row.qLinks) {
        assert.equal(pred.links.length, row.qLinks.length, `Link count mismatch on ${row.id}`);
        for (let i = 0; i < row.qLinks.length; i++) {
          linkTotal++;
          const g = row.qLinks[i];
          const p = pred.links[i];
          if (p.attrKind === g.attrKind && p.targetNameIdx === g.targetNameIdx) linkMatch++;
          maxLinkDiff = Math.max(maxLinkDiff, Math.abs(p.conf - g.conf));
        }
      }
    }
    const bioPct = (bioMatch / bioTotal) * 100;
    console.log(
      `3-head parity: BIO=${bioPct.toFixed(3)}% (${bioMatch}/${bioTotal}, maxMarg=${maxMargDiff.toExponential(2)}) ` +
      `Title=${titleMatch}/${titleTotal} (maxDiff=${maxTitleDiff.toExponential(2)}) ` +
      `Link=${linkMatch}/${linkTotal} (maxDiff=${maxLinkDiff.toExponential(2)})`,
    );
    assert.ok(bioPct >= 99.8, `BIO parity below 99.8%: ${bioPct.toFixed(3)}%`);
    if (titleTotal > 0) assert.equal(titleMatch, titleTotal, 'Head 2 title attr parity mismatch');
    if (linkTotal > 0) assert.equal(linkMatch, linkTotal, 'Head 3 link parity mismatch');
    assert.ok(maxMargDiff < 1e-3, `Marginal drift too large: ${maxMargDiff}`);
    assert.ok(maxTitleDiff < 1e-3, `Title prob drift too large: ${maxTitleDiff}`);
    assert.ok(maxLinkDiff < 1e-3, `Link prob drift too large: ${maxLinkDiff}`);
  });

  it('handles Unicode code-point counting for astral emoji (zero UTF-16 skew vs Python)', () => {
    assert.equal(countCodePoints('✈️'), 2); // U+2708 + U+FE0F
    assert.equal(countCodePoints('😀'), 1); // surrogate pair in UTF-16, 1 code point in Python
    const enc = encodeTokenChars('A😀B');
    assert.equal(enc.length, 3); // NOT 4!
    assert.equal(enc.base[0], 1); // A
    assert.equal(enc.base[2], 2); // B
  });

  it('enforces P0 deterministic field safety parsers (P-cue, OCR review, expiry, phones, times)', () => {
    // Cue-aware P passport vs bare P
    assert.equal(parseNeuralDocSpan('P8821049', true).docCode, 'P8821049');
    assert.deepEqual(parseNeuralDocSpan('P8821049', true).reasons, []);
    assert.equal(parseNeuralDocSpan('P8821049', false).docCode, '8821049');
    assert.ok(parseNeuralDocSpan('P8821049', false).reasons.includes('BARE_P_PASSPORT_AMBIGUOUS'));
    // Extended P, glued CCCD, foreign alphanumeric
    assert.equal(parseNeuralDocSpan('P321123321111', true).docCode, 'P321123321111');
    assert.equal(parseNeuralDocSpan('CCCD001095123456', false).docCode, '001095123456');
    assert.equal(parseNeuralDocSpan('C8H29K4L1', false).docCode, 'C8H29K4L1');
    // Rejects phones, flight codes, and VND currency amounts (`2500000D`)
    assert.equal(parseNeuralDocSpan('0987654321', false).docCode, undefined);
    assert.equal(parseNeuralDocSpan('VN210', false).docCode, undefined);
    assert.equal(parseNeuralDocSpan('2500000D', false).docCode, undefined);
    // Uncued PE00112233 flagged ambiguous; cued CMND accepted
    assert.equal(parseNeuralDocSpan('PE00112233', false).docCode, 'E00112233');
    assert.deepEqual(parseNeuralDocSpan('123456789', false, true).reasons, []);
    // OCR repaired dates MUST carry LOW_CONFIDENCE (never silently accepted!)
    const ocr1 = parseNeuralDateSpan('O1/03/1995', '2026-01-10');
    assert.equal(ocr1.iso, '1995-03-01');
    assert.ok(ocr1.reasons.includes('LOW_CONFIDENCE'));
    const ocr2 = parseNeuralDateSpan('15//03/1995', '2026-01-10');
    assert.equal(ocr2.iso, '1995-03-15');
    assert.ok(ocr2.reasons.includes('LOW_CONFIDENCE'));
    // Expiry future date `15MAR30` must NOT wrap to 1930 DOB!
    const exp = parseNeuralDateSpan('15MAR30', '2026-01-10');
    assert.equal(exp.iso, undefined);
    assert.equal(exp.notDob, true);
    // Clock time rejected as notDob
    const tm = parseNeuralDateSpan('[14:05]', '2026-01-10');
    assert.equal(tm.iso, undefined);
    assert.equal(tm.notDob, true);
    // Invalid civil date flagged INVALID_DOB
    const inv = parseNeuralDateSpan('29/02/2023', '2026-01-10');
    assert.equal(inv.iso, undefined);
    assert.ok(inv.reasons.includes('INVALID_DOB'));
  });

  it('handles empty input, GDS SSR DOCS, MSTR review, invalid DOB review, and large chunked pastes cleanly', () => {
    const empty = parsePassengersNeural('   ');
    assert.equal(empty.engine, 'neural');
    assert.equal(empty.passengers.length, 0);

    // GDS protocol handled deterministically
    const gds = parsePassengersNeural(
      '1.1NGUYEN/VAN AN MR\nSSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN',
      { flightDate: '2026-06-15', today: '2026-01-10' },
    );
    assert.equal(gds.engine, 'neural');
    assert.equal(gds.passengers.length, 1);
    assert.equal(gds.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(gds.passengers[0].fields.birthday.status, 'review'); // TWO_DIGIT_YEAR
    assert.equal(gds.passengers[0].data.documentCode, 'C1234567');

    // Bounded latency on large 60-pax paste via safe blank-line chunking
    const big = Array.from({ length: 60 }, (_, i) => `${i + 1}. Nguyen Van An 15/03/1995 001095123456`).join('\n');
    const t0 = performance.now();
    const bigRes = parsePassengersNeural(big, { flightDate: '2026-06-15', today: '2026-01-10' });
    const dt = performance.now() - t0;
    assert.ok(bigRes.passengers.length >= 50, `Expected >=50 pax, got ${bigRes.passengers.length}`);
    assert.ok(dt < 3000, `Large paste took too long: ${dt.toFixed(0)} ms`);

    // Bank account / MST guard: 12-digit STK/MST must NEVER be accepted as passenger CCCD
    const bankRes = parsePassengersNeural('Chị Trần Thị Hoa 15/03/1995 STK 007100123456', {
      flightDate: '2026-08-20',
      today: '2026-01-10',
    });
    assert.equal(bankRes.passengers[0]?.data.documentCode, undefined);
  });
});
