import type { HybridObject } from 'react-native-nitro-modules';

/**
 * Nitro HybridObject specification for `@datacomvn/tiny-aero-ner`.
 *
 * Implemented in shared C++20 (`cpp/HybridTinyAeroNer.hpp` & `.cpp`) so iOS
 * and Android run the exact same `PNR2` INT8 neural inference kernel without
 * duplicating Swift/Kotlin code.
 *
 * Both `NitroRunner` (React Native production) and `PureTsRunner` (Expo Go /
 * Web / Node) consume the exact same `model.pnr2` (~132.7 KB INT8) binary.
 */
export interface TinyAeroNer extends HybridObject<{
  ios: 'c++';
  android: 'c++';
}> {
  /**
   * Returns a JSON string with native engine metadata:
   * `{ engine, version, modelLoaded, rawBytes, kernelStatus }`.
   */
  getEngineInfo(): string;

  /**
   * Loads a `PNR2` INT8 binary model (`model.pnr2`, ~132.7 KB) into C++ memory
   * once for reuse across inference calls.
   *
   * Validates the 4-byte `PNR2` magic header and metadata length before
   * retaining the model buffer.
   */
  loadModel(weightsBuffer: ArrayBuffer): boolean;

  /**
   * Returns `true` if a valid `PNR2` model buffer has been loaded into C++.
   */
  isModelLoaded(): boolean;

  /**
   * Runs passenger NER inference on a JSON-serialized request and returns a
   * JSON-serialized response.
   *
   * Currently returns a structured placeholder stub JSON until the ~300-line
   * C++ `PNR2` (`HierSepCNN_CRF`) inference kernel is ported after Iter 5.
   */
  inferJson(inputJson: string): string;
}
