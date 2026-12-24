import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countCodePoints, encodeTokenChars } from '../src/neural/char-factors.ts';
import { parsePassengersNeural, parsePassengersNeuralWithPredictor } from '../src/neural/decode.ts';
import { applyDisagreementGuard } from '../src/neural/disagreement.ts';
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

    // GDS protocol handled deterministically (`15MAR95` -> 1995 < 2000 auto-accepted)
    const gds = parsePassengersNeural(
      '1.1NGUYEN/VAN AN MR\nSSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN',
      { flightDate: '2026-06-15', today: '2026-01-10' },
    );
    assert.equal(gds.engine, 'neural');
    assert.equal(gds.passengers.length, 1);
    assert.equal(gds.passengers[0].fields.birthday.value, '1995-03-15');
    assert.equal(gds.passengers[0].fields.birthday.status, 'accepted');
    assert.equal(gds.passengers[0].data.documentCode, 'C1234567');

    // Two-digit year rule: < 2000 auto-accepted, >= 2000 requires review (`TWO_DIGIT_YEAR`)
    const d99 = parseNeuralDateSpan('15/03/99', '2026-01-10');
    assert.equal(d99.iso, '1999-03-15');
    assert.ok(!d99.reasons.includes('TWO_DIGIT_YEAR'));
    const d00 = parseNeuralDateSpan('01/01/00', '2026-01-10');
    assert.equal(d00.iso, '2000-01-01');
    assert.ok(d00.reasons.includes('TWO_DIGIT_YEAR'));
    const d10 = parseNeuralDateSpan('05/06/10', '2026-01-10');
    assert.equal(d10.iso, '2010-06-05');
    assert.ok(d10.reasons.includes('TWO_DIGIT_YEAR'));
    const d30 = parseNeuralDateSpan('15MAR30', '2026-01-10');
    assert.equal(d30.notDob, true);
    assert.ok(d30.reasons.includes('DOC_EXPIRED_OR_EXPIRY_CUE'));

    // Vietnamese "2k" year shorthand (`2k`->2000, `2k1`->2001, `2k10`->2010) auto-accepted
    const d2k = parseNeuralDateSpan('15/03/2k', '2026-01-10');
    assert.equal(d2k.iso, '2000-03-15');
    assert.deepEqual(d2k.reasons, []);
    const d2k1 = parseNeuralDateSpan('12/08/2k1', '2026-01-10');
    assert.equal(d2k1.iso, '2001-08-12');
    assert.deepEqual(d2k1.reasons, []);
    const d2k10 = parseNeuralDateSpan('05/06/2K10', '2026-01-10');
    assert.equal(d2k10.iso, '2010-06-05');
    assert.deepEqual(d2k10.reasons, []);
    const d2k30 = parseNeuralDateSpan('15/03/2k30', '2026-01-10');
    assert.equal(d2k30.notDob, true);
    assert.ok(d2k30.reasons.includes('DOB_OUT_OF_RANGE'));

    // Vietnamese prose dates with 2-digit and `2k*` years
    const vn89 = parseNeuralDateSpan('12 tháng 9 năm 89', '2026-01-10');
    assert.equal(vn89.iso, '1989-09-12');
    assert.deepEqual(vn89.reasons, []);
    const vn2k = parseNeuralDateSpan('12 tháng 9 năm 2k', '2026-01-10');
    assert.equal(vn2k.iso, '2000-09-12');
    assert.deepEqual(vn2k.reasons, []);
    const vn2k10 = parseNeuralDateSpan('12 tháng 9 năm 2k10', '2026-01-10');
    assert.equal(vn2k10.iso, '2010-09-12');
    assert.deepEqual(vn2k10.reasons, []);
    const vn10 = parseNeuralDateSpan('12 tháng 9 năm 10', '2026-01-10');
    assert.equal(vn10.iso, '2010-09-12');
    assert.ok(vn10.reasons.includes('TWO_DIGIT_YEAR'));
    const vn30 = parseNeuralDateSpan('12 tháng 9 năm 30', '2026-01-10');
    assert.equal(vn30.notDob, true);
    assert.ok(vn30.reasons.includes('DOC_EXPIRED_OR_EXPIRY_CUE'));

    // Reject 3-4 digit day on 2k path and space inside 2k part
    assert.ok(parseNeuralDateSpan('0015-03-2k5', '2026-01-10').reasons.includes('INVALID_DOB'));
    assert.ok(parseNeuralDateSpan('015/03/2k5', '2026-01-10').reasons.includes('INVALID_DOB'));
    assert.ok(parseNeuralDateSpan('15/03/2k 5', '2026-01-10').reasons.includes('INVALID_DOB'));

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

  it('guards Iter 5 audit fixes (GDS leftover block, same-line title, infant DOB, chunk<=512, guard omission)', () => {
    const model = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
    const opts = { flightDate: '2026-06-15', today: '2026-01-10' };

    // 1. Mixed GDS + labeled block + TSV keeps all fields of DOAN THI HAN and surname LUONG
    const mixed = parsePassengersNeural(
      [
        'Chốt đoàn đi Bangkok 20/08/2026 nha em:',
        '',
        'Khách 1:\nHọ tên: Đoàn Thị Hân\nGT: Nữ\nNgày sinh: 14/05/1993\nCCCD: 079193004521\nNgày cấp: 10/02/2022',
        '',
        'STT\tHọ\tTên\tGiới tính\tNgày sinh\tSố giấy tờ\n2\tLương\tHoàng Anh\tNam\t09/11/1988\t031088123456',
        '',
        '1.1SMITH/JOHN MR\nSSR DOCS VN HK1 P/USA/C8H29K4L1/USA/15MAR85/M/15MAR32/SMITH/JOHN',
      ].join('\n'),
      opts,
    );
    assert.equal(mixed.passengers.length, 3);
    assert.equal(mixed.passengers[0].data.fullName, 'DOAN THI HAN');
    assert.equal(mixed.passengers[0].data.gender, 'F');
    assert.equal(mixed.passengers[0].data.birthday, '1993-05-14');
    assert.equal(mixed.passengers[0].data.documentCode, '079193004521');
    assert.equal(mixed.passengers[1].data.fullName, 'LUONG HOANG ANH');
    assert.equal(mixed.passengers[2].data.documentCode, 'C8H29K4L1');

    // 2. Cross-line pronoun ("giúp chị nha") never overrides same-line title ("ck"/"nam")
    const zalo = parsePassengersNeural(
      [
        '[14:20] Chị Trang: alo em check vé HN-PQC ngày 20/08/2026 giúp chị nha, tầm 9h sáng á',
        '[14:21] Chị Trang: ck nguyen van bay, nam, 12/03/1990 HC: C1234567',
      ].join('\n'),
      opts,
    );
    assert.equal(zalo.passengers.length, 1);
    assert.equal(zalo.passengers[0].data.gender, 'M');
    assert.equal(zalo.passengers[0].needsReview, false);

    // 3. 2025 infant DOB is NOT silently accepted as CHD
    const fam = parsePassengersNeural('4. Bé gái Đặng Khánh Vy 14/04/2025', opts);
    assert.equal(fam.passengers.length, 1);
    assert.equal(fam.passengers[0].fields.birthday.value, '2025-04-14');
    assert.equal(fam.passengers[0].fields.type.value, 'INF');
    assert.equal(fam.passengers[0].needsReview, true);

    // 4. Compact 30-row CSV stays strictly within C++ Pnr2Engine MAX_SEQ_TOKENS (512)
    const csv = Array.from({ length: 30 }, (_, i) => `${i + 1},NGUYEN/VAN AN,MR,15/03/1995,001095123456`).join('\n');
    let maxToks = 0;
    parsePassengersNeuralWithPredictor(csv, toks => {
      if (toks.length > maxToks) maxToks = toks.length;
      return runNeuralModel(model, toks);
    }, opts);
    assert.ok(maxToks <= 512, `Chunk exceeded 512 tokens: ${maxToks}`);

    // 5. Dual-Track Guard flags omissions when primary is missing a field found by challenger
    const primary = parsePassengersNeural('DOAN THI HAN', opts);
    const challenger = parsePassengersNeural('Chị Đoàn Thị Hân 14/05/1993 CCCD 079193004521', opts);
    const guarded = applyDisagreementGuard(primary, challenger);
    assert.equal(guarded.passengers[0].needsReview, true);
    assert.equal(guarded.passengers[0].fields.birthday.status, 'review');
    assert.deepEqual(guarded.passengers[0].fields.birthday.alternatives, ['1993-05-14']);
  });
});
