import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadNeuralModel, runNeuralModel } from '../src/neural/model.ts';
import { NEURAL_MODEL_META, NEURAL_WEIGHTS_BASE64 } from '../src/neural/weights.generated.ts';
import { tokenize } from '../src/tokenize.ts';

interface NeuralParityRow {
  id: string;
  text: string;
  qBio: number[];
}

describe('Track B HierSepCNN_CRF INT8 pure-TS runtime & parity', () => {
  it('loads PNR2 INT8 binary under 150 KB raw budget', () => {
    const model = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
    assert.equal(model.rawBytes, NEURAL_MODEL_META.rawBytes);
    assert.ok(model.rawBytes <= 150 * 1024, `Model too large: ${model.rawBytes} bytes`);
  });

  it('matches PyTorch INT8 dequantized BIO predictions >= 99.8% from raw text', () => {
    const model = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
    const rows = JSON.parse(
      readFileSync(join(process.cwd(), 'test', 'fixtures', 'neural_parity.json'), 'utf8'),
    ) as NeuralParityRow[];

    let match = 0;
    let total = 0;
    for (const row of rows) {
      const toks = tokenize(row.text).tokens;
      const pred = runNeuralModel(model, toks);
      assert.equal(pred.bioIds.length, row.qBio.length, `Length mismatch on ${row.id}`);
      for (let i = 0; i < pred.bioIds.length; i++) {
        total++;
        if (pred.bioIds[i] === row.qBio[i]) match++;
      }
    }
    const agreement = (match / total) * 100;
    console.log(`Live PyTorch INT8 vs Pure-TS BIO agreement: ${agreement.toFixed(3)}% (${match}/${total})`);
    assert.ok(agreement >= 99.8, `Parity below 99.8%: ${agreement.toFixed(3)}%`);
  });
});
