/**
 * Backward-compatible PassengerNER entry point with optional int8 CRF support.
 * For a 0-KB-weights bundle without `weights.generated.ts`, import from `./hybrid.ts` instead.
 */

import { parsePassengersCore } from './core.ts';
import type { CrfRuntimeAdapter } from './core.ts';
import { extractSequenceFeatures } from './crf/features.ts';
import { decodeCrf, loadCrfModel } from './crf/viterbi.ts';
import type { LoadedCrfModel } from './crf/viterbi.ts';
import { CRF_WEIGHTS_BASE64 } from './crf/weights.generated.ts';
import type { ParseOptions, ParseResult } from './types.ts';

let cachedModel: LoadedCrfModel | null | undefined;
function getCrfModel(): LoadedCrfModel | null {
  if (cachedModel === undefined) {
    cachedModel = loadCrfModel(CRF_WEIGHTS_BASE64);
  }
  return cachedModel;
}

/** Allow tests to inject an explicit packed base64 CRF model without touching global build artifacts. */
export function setCrfModelOverride(base64: string | null): void {
  cachedModel = base64 ? loadCrfModel(base64) : null;
}

export function parsePassengers(rawInput: string, opts: ParseOptions = {}): ParseResult {
  const model = opts.useCrf ? getCrfModel() : null;
  const adapter: CrfRuntimeAdapter | null = model
    ? {
        extractFeatures: (tokens, disableNameLexicon) => extractSequenceFeatures(tokens, disableNameLexicon),
        decode: feats => decodeCrf(model, feats),
      }
    : null;
  return parsePassengersCore(rawInput, opts, adapter);
}
