import type { TinyAeroNer } from './TinyAeroNer.nitro';

/**
 * Default (Web / Node / non-native) Nitro accessor.
 *
 * Nitro C++ HybridObjects are only linked on React Native iOS/Android builds.
 * Expo Go, Web, and Node runtimes use `PureTsRunner` with the exact same
 * `model.pnr2` INT8 binary.
 */
export function getTinyAeroNerHybridObject(): TinyAeroNer | null {
  return null;
}

/**
 * Returns `false` in non-native environments where Nitro C++ is unavailable.
 */
export function isNitroAvailable(): boolean {
  return false;
}
