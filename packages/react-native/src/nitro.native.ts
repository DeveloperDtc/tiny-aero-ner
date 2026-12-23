import { NitroModules } from 'react-native-nitro-modules';
import type { TinyAeroNer } from './TinyAeroNer.nitro';

let cachedHybridObject: TinyAeroNer | null = null;
let resolved = false;

/**
 * Lazily acquires the shared C++ `TinyAeroNer` Nitro HybridObject on React
 * Native (iOS / Android).
 *
 * Returns `null` when native Nitro bindings are absent (for example inside
 * Expo Go), so callers can safely fall back to `PureTsRunner` using the exact
 * same `PNR2` binary buffer.
 */
export function getTinyAeroNerHybridObject(): TinyAeroNer | null {
  if (resolved) {
    return cachedHybridObject;
  }

  resolved = true;
  try {
    cachedHybridObject =
      NitroModules.createHybridObject<TinyAeroNer>('TinyAeroNer');
  } catch {
    cachedHybridObject = null;
  }

  return cachedHybridObject;
}

/**
 * Returns `true` when the native Nitro C++ `TinyAeroNer` HybridObject is
 * linked and ready in the current runtime.
 */
export function isNitroAvailable(): boolean {
  return getTinyAeroNerHybridObject() !== null;
}
