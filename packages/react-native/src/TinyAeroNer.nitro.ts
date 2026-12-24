import type { HybridObject } from 'react-native-nitro-modules';

/**
 * Nitro HybridObject specification for `@datacomvn/tiny-aero-ner`.
 *
 * Implemented in shared C++20 (`cpp/HybridTinyAeroNer.hpp` & `.cpp`) so iOS
 * and Android run the exact same `PNR2` INT8 neural inference kernel without
 * duplicating Swift/Kotlin code.
 *
 * Both `NitroRunner` (React Native production) and `PureTsRunner` (pure TS)
 * consume the exact same `PNR2` INT8 binary (`v1` ~133 KB or `v2` ~517 KB).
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
   * Loads a `PNR2` INT8 binary model (`v1` ~133 KB or `v2` ~517 KB) into C++ memory
   * once for reuse across inference calls.
   *
   * Validates the 4-byte `PNR2` magic header, metadata JSON, dynamic config bounds,
   * and tensor shapes before replacing the loaded model atomically.
   */
  loadModel(weightsBuffer: ArrayBuffer): boolean;

  /**
   * Returns `true` if a valid `PNR2` model buffer has been loaded into C++.
   */
  isModelLoaded(): boolean;

  /**
   * End-to-end native C++20 extraction:
   * `rawText` -> C++ Tokenizer -> Chunker (<=512) -> `PNR2` INT8 model
   * -> pure Biaffine assignment -> deterministic calendar/CCCD/age validation
   * -> `ParseResult` JSON string. Zero JS parsing or JS heuristics.
   */
  parse(rawText: string, flightDate?: string, today?: string): string;

  /**
   * Asynchronous variant of {@link parse} executed on Nitro's C++ background
   * thread pool so large multi-message pastes never block the JS or UI thread.
   */
  parseAsync(
    rawText: string,
    flightDate?: string,
    today?: string
  ): Promise<string>;

  /**
   * Low-level tensor inference entrypoint (`{"tokens":[...]}` -> JSON).
   * Kept for mathematical parity testing and micro-benchmarking.
   */
  inferJson(inputJson: string): string;
}
