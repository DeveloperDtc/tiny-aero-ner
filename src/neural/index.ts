/**
 * Track B standalone entry point (`src/neural/index.ts`).
 * Keeps `src/hybrid.ts` 0 KB model overhead while exposing the pure-TS INT8 neural engine.
 */
export { parsePassengersNeural } from './decode.ts';
export { applyDisagreementGuard } from './disagreement.ts';
export { loadNeuralModel, runNeuralModel } from './model.ts';
export type { LoadedNeuralModel, NeuralLinkPrediction, NeuralPrediction, NeuralSpan } from './model.ts';
export { NEURAL_MODEL_META, NEURAL_WEIGHTS_BASE64 } from './weights.generated.ts';
