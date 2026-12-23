import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractSequenceFeatures } from '../src/crf/features.ts';
import { decodeCrf, loadCrfModel } from '../src/crf/viterbi.ts';
import { CRF_MODEL_META, CRF_WEIGHTS_BASE64 } from '../src/crf/weights.generated.ts';
import { tokenize } from '../src/tokenize.ts';

interface LiveParityRow {
  id: string;
  text: string;
  pyLabels: string[];
}

describe('CRF binary packer & live TS/Python parity', () => {
  it('loads packed model under 150 KB raw budget', () => {
    assert.ok(CRF_WEIGHTS_BASE64.length > 0, 'CRF weights must be exported');
    const model = loadCrfModel(CRF_WEIGHTS_BASE64);
    assert.ok(model !== null, 'Model binary must parse cleanly');
    assert.equal(model.byteSize, CRF_MODEL_META.rawBytes);
    assert.ok(model.byteSize <= 150 * 1024, `Model exceeds 150 KB: ${model.byteSize} bytes`);
  });

  it('matches python-crfsuite tag predictions >= 99.5% via LIVE tokenize + extractSequenceFeatures', () => {
    const model = loadCrfModel(CRF_WEIGHTS_BASE64)!;
    const raw = readFileSync(join(process.cwd(), 'test', 'fixtures', 'parity_vectors.json'), 'utf8');
    const rows = JSON.parse(raw) as LiveParityRow[];
    let match = 0;
    let total = 0;
    for (const row of rows) {
      const liveFeatures = extractSequenceFeatures(tokenize(row.text).tokens, false);
      const dec = decodeCrf(model, liveFeatures);
      assert.equal(dec.labels.length, row.pyLabels.length, `Token length mismatch on ${row.id}`);
      for (let i = 0; i < dec.labels.length; i++) {
        total++;
        if (dec.labels[i] === row.pyLabels[i]) match++;
      }
    }
    const agreement = total > 0 ? (match / total) * 100 : 100;
    console.log(`Live TS vs Python int8 CRF tag agreement: ${agreement.toFixed(3)}% (${match}/${total})`);
    assert.ok(agreement >= 99.5, `Tag agreement too low: ${agreement.toFixed(3)}%`);
  });
});
