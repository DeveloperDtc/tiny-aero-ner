import type { TinyAeroNer } from './TinyAeroNer.nitro';
import type { TinyAeroNerOcr } from './TinyAeroNerOcr.nitro';

/**
 * Default (Web / Node / non-native) Nitro accessor.
 *
 * Nitro HybridObjects are only linked on React Native iOS/Android builds.
 * Expo Go, Web, and Node runtimes use `PureTsRunner` with the exact same
 * `model.pnr2` INT8 binary and report OS-native OCR as unavailable.
 */
export function getTinyAeroNerHybridObject(): TinyAeroNer | null {
  return null;
}

/**
 * Returns `null` in non-native environments where native Vision / ML Kit OCR is unavailable.
 */
export function getTinyAeroNerOcrHybridObject(): TinyAeroNerOcr | null {
  return null;
}

/**
 * Returns `false` in non-native environments where Nitro C++ is unavailable.
 */
export function isNitroAvailable(): boolean {
  return false;
}
