import { NitroModules } from 'react-native-nitro-modules';
import type { TinyAeroNer } from './TinyAeroNer.nitro';
import type { TinyAeroNerOcr } from './TinyAeroNerOcr.nitro';

let cachedHybridObject: TinyAeroNer | null = null;
let cachedOcrHybridObject: TinyAeroNerOcr | null = null;

/**
 * Lazily acquires the shared C++ `TinyAeroNer` Nitro HybridObject on React
 * Native (iOS / Android). Only caches positive hits so calls before Nitro
 * finishes bootstrapping never permanently stick on `null`.
 */
export function getTinyAeroNerHybridObject(): TinyAeroNer | null {
  if (cachedHybridObject !== null) {
    return cachedHybridObject;
  }

  try {
    cachedHybridObject =
      NitroModules.createHybridObject<TinyAeroNer>('TinyAeroNer');
  } catch {
    cachedHybridObject = null;
  }

  return cachedHybridObject;
}

/**
 * Lazily acquires the native `TinyAeroNerOcr` Nitro HybridObject (Apple Vision /
 * Android ML Kit unbundled by default) on React Native (iOS / Android).
 */
export function getTinyAeroNerOcrHybridObject(): TinyAeroNerOcr | null {
  if (cachedOcrHybridObject !== null) {
    return cachedOcrHybridObject;
  }

  try {
    cachedOcrHybridObject =
      NitroModules.createHybridObject<TinyAeroNerOcr>('TinyAeroNerOcr');
  } catch {
    cachedOcrHybridObject = null;
  }

  return cachedOcrHybridObject;
}

/**
 * Returns `true` when the native Nitro C++ `TinyAeroNer` HybridObject is
 * linked and ready in the current runtime.
 */
export function isNitroAvailable(): boolean {
  return getTinyAeroNerHybridObject() !== null;
}
