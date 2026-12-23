import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeCrf, loadCrfModel } from '../src/crf/viterbi.ts';
import { CRF_MODEL_META, CRF_WEIGHTS_BASE64 } from '../src/crf/weights.generated.ts';

interface ParityRow {
  features: string[][];
  pyLabels: string[];
}

describe('CRF binary packer & TS/Python parity', () => {
  it('loads packed model under 150 KB raw budget', () => {
    assert.ok(CRF_WEIGHTS_BASE64.length > 0, 'CRF weights must be exported');
    const model = loadCrfModel(CRF_WEIGHTS_BASE64);
    assert.ok(model !== null, 'Model binary must parse cleanly');
    assert.equal(model.byteSize, CRF_MODEL_META.rawBytes);
    assert.ok(model.byteSize <= 150 * 1024, `Model exceeds 150 KB: ${model.byteSize} bytes`);
  });

  it('matches python-crfsuite tag predictions >= 99.5% after int8 quantization', () => {
    const model = loadCrfModel(CRF_WEIGHTS_BASE64)!;
    const raw = readFileSync(join(process.cwd(), 'artifacts', 'parity_vectors.json'), 'utf8');
    const rows = JSON.parse(raw) as ParityRow[];
    let match = 0;
    let total = 0;
    for (const row of rows) {
      const dec = decodeCrf(model, row.features);
      assert.equal(dec.labels.length, row.pyLabels.length);
      for (let i = 0; i < dec.labels.length; i++) {
        total++;
        if (dec.labels[i] === row.pyLabels[i]) match++;
      }
    }
    const agreement = total > 0 ? (match / total) * 100 : 100;
    console.log(`TS vs Python int8 CRF tag agreement: ${agreement.toFixed(3)}% (${match}/${total})`);
    assert.ok(agreement >= 99.5, `Tag agreement too low: ${agreement.toFixed(3)}%`);
  });
});
