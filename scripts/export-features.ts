/**
 * Single-source-of-truth TS -> Python CRF feature exporter.
 * Runs `tokenize()` and `extractSequenceFeatures()` directly on JSONL splits and aligns
 * BIO tags (9-tag consensus schema) from character entity spans.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractSequenceFeatures } from '../src/crf/features.ts';
import { tokenize } from '../src/tokenize.ts';
import type { BioLabel, DatasetRecord } from '../src/types.ts';

function alignBioTags(rec: DatasetRecord): { features: string[][]; labels: BioLabel[] } {
  const { tokens } = tokenize(rec.text);
  const features = extractSequenceFeatures(tokens, false);
  const labels: BioLabel[] = new Array(tokens.length).fill('O');

  for (const ent of rec.entities ?? []) {
    let started = false;
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      if (tk.kind === 'nl' || tk.kind === 'blank_nl') continue;
      // Overlap check [tk.start, tk.end) vs [ent.start, ent.end)
      if (tk.end <= ent.start || tk.start >= ent.end) continue;
      if (!started) {
        labels[i] = `B-${ent.label}` as BioLabel;
        started = true;
      } else {
        labels[i] = `I-${ent.label}` as BioLabel;
      }
    }
  }

  return { features, labels };
}

function exportFile(inPath: string, outPath: string): void {
  const raw = readFileSync(inPath, 'utf8').trim();
  const lines = raw ? raw.split('\n') : [];
  const outLines: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line) as DatasetRecord;
    const { features, labels } = alignBioTags(rec);
    outLines.push(JSON.stringify({ id: rec.id, features, labels }));
  }
  writeFileSync(outPath, outLines.join('\n') + '\n', 'utf8');
  console.log(`Exported ${outLines.length} feature sequences -> ${outPath}`);
}

function main(): void {
  const genDir = join(process.cwd(), 'data', 'generated');
  mkdirSync(genDir, { recursive: true });
  exportFile(join(genDir, 'train.jsonl'), join(genDir, 'train.features.jsonl'));
  exportFile(join(genDir, 'dev_syn.jsonl'), join(genDir, 'dev_syn.features.jsonl'));
  exportFile(join(genDir, 'test_unseen.jsonl'), join(genDir, 'test_unseen.features.jsonl'));
  // Realistic everyday Zalo/Messenger training data authored by gemini-4-neon
  exportFile(
    join(process.cwd(), 'data', 'realistic', 'train_neon.jsonl'),
    join(genDir, 'train_neon.features.jsonl'),
  );
}

main();
