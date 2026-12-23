/**
 * `@datacomvn/tiny-aero-ner`
 *
 * Offline AI passenger extraction library for Vietnamese airline apps
 * (chat, multi-message pastes, Excel, and future batch CCCD/passport OCR).
 *
 * ## Dual-Runtime, Single-Binary Architecture (`PNR2`)
 * Both runtimes consume the **exact same `model.pnr2` (~132.7 KB INT8)** binary:
 * - **`NitroRunner`** — React Native production (iOS & Android) executing the
 *   shared C++20 Nitro HybridObject (`TinyAeroNer`) directly over JSI.
 * - **`PureTsRunner`** — Expo Go, Web, Node, and JS-only RevoPush OTA fallback
 *   executing the mathematical mirror in pure TypeScript.
 *
 * Use {@link createNerRunner} to pick `NitroRunner` automatically when linked
 * and fall back cleanly to `PureTsRunner` otherwise, or call the top-level
 * Nitro HybridObject helpers directly.
 */

import { getTinyAeroNerHybridObject, isNitroAvailable } from './nitro';
import { createNerRunner, NitroRunner, PureTsRunner } from './runners';
import type { TinyAeroNer } from './TinyAeroNer.nitro';

export { createNerRunner, getTinyAeroNerHybridObject, isNitroAvailable };
export { NitroRunner, PureTsRunner };
export { isValidPnr2Buffer, PACKAGE_VERSION } from './pnr2';
export type { TinyAeroNer } from './TinyAeroNer.nitro';
export type {
  CreateNerRunnerOptions,
  EngineInfo,
  EngineKind,
  ExtractedPassenger,
  InferInputSource,
  InferRequest,
  InferResponse,
  KernelStatus,
  NativeInferError,
  NativeInferResult,
  NativeLinkPrediction,
  NativeNeuralPrediction,
  NativeNeuralSpan,
  NativeTitleAttrPrediction,
  NativeTokenInput,
  NerRunner,
  PassengerFieldStatus,
  PureTsKernel,
} from './types';

function requireTinyAeroNerHybridObject(): TinyAeroNer {
  const hybridObject = getTinyAeroNerHybridObject();
  if (!hybridObject) {
    throw new Error(
      '[tiny-aero-ner] Nitro C++ HybridObject "TinyAeroNer" is unavailable. ' +
        'Use PureTsRunner or createNerRunner() in Expo Go, Web, or Node.'
    );
  }
  return hybridObject;
}

/**
 * Direct Nitro wrapper returning the raw JSON string from C++ `getEngineInfo()`.
 */
export function getEngineInfo(): string {
  return requireTinyAeroNerHybridObject().getEngineInfo();
}

/**
 * Direct Nitro wrapper loading a `PNR2` INT8 `ArrayBuffer` (~132.7 KB) into C++.
 */
export function loadModel(weightsBuffer: ArrayBuffer): boolean {
  return requireTinyAeroNerHybridObject().loadModel(weightsBuffer);
}

/**
 * Direct Nitro wrapper reporting whether C++ currently holds a loaded `PNR2` model.
 */
export function isModelLoaded(): boolean {
  return requireTinyAeroNerHybridObject().isModelLoaded();
}

/**
 * Direct Nitro wrapper invoking C++ `inferJson(inputJson)`.
 */
export function inferJson(inputJson: string): string {
  return requireTinyAeroNerHybridObject().inferJson(inputJson);
}
