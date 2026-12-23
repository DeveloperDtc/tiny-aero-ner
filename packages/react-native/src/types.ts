/**
 * Active inference engine backend.
 * - `'nitro-cpp'`: Shared C++20 Nitro HybridObject (React Native iOS / Android).
 * - `'pure-ts'`: Pure TypeScript runtime (Expo Go / Web / Node / RevoPush OTA).
 */
export type EngineKind = 'nitro-cpp' | 'pure-ts';

/**
 * Current state of the underlying inference kernel.
 * - `'stub'`: Structured placeholder response prior to porting the C++ PNR2 kernel.
 * - `'ready'`: Full `HierSepCNN_CRF` INT8 inference kernel active.
 */
export type KernelStatus = 'stub' | 'ready';

/**
 * Input channel hint for airline passenger extraction.
 */
export type InferInputSource = 'chat' | 'paste' | 'excel' | 'ocr';

/**
 * Per-field confidence / safety gate status used in airline booking flows.
 */
export type PassengerFieldStatus = 'accepted' | 'review' | 'missing';

/**
 * Runtime diagnostics returned by `getEngineInfo()`.
 */
export interface EngineInfo {
  readonly engine: EngineKind;
  readonly version: string;
  readonly modelFormat: 'PNR2';
  readonly modelLoaded: boolean;
  readonly rawBytes: number;
  readonly kernelStatus: KernelStatus;
}

/**
 * Input payload passed to `infer()` / serialized into `inferJson()`.
 */
export interface InferRequest {
  /** Raw passenger text (Zalo/Messenger chat, multi-line paste, Excel row, or OCR text). */
  readonly text: string;
  /** Optional input source hint. */
  readonly source?: InferInputSource;
  /** Optional ISO date (`YYYY-MM-DD`) used for passenger age / PTC calculation. */
  readonly referenceDate?: string;
}

/**
 * Aviation-domain extracted passenger entity.
 */
export interface ExtractedPassenger {
  readonly fullName?: string;
  readonly surname?: string;
  readonly givenName?: string;
  readonly passengerType?: 'ADT' | 'CHD' | 'INF';
  readonly gender?: 'M' | 'F';
  readonly dateOfBirth?: string;
  readonly documentCode?: string;
  readonly fieldStatus?: Readonly<Record<string, PassengerFieldStatus>>;
}

/**
 * Structured inference response returned by `infer()` / deserialized from `inferJson()`.
 */
export interface InferResponse {
  readonly status: 'ok' | 'stub' | 'error';
  readonly engine: EngineKind;
  readonly version: string;
  readonly modelLoaded: boolean;
  readonly rawBytes: number;
  readonly inputLength?: number;
  readonly passengers: readonly ExtractedPassenger[];
  readonly message?: string;
}

/**
 * Pluggable pure-TS `PNR2` kernel contract used by {@link PureTsRunner} so the
 * monorepo's pure-TypeScript neural runtime (`src/neural/`) can be attached
 * cleanly without duplicating `model.pnr2` weights.
 */
export interface PureTsKernel {
  readonly version?: string;
  loadModel(weightsBuffer: ArrayBuffer): boolean;
  isModelLoaded(): boolean;
  inferJson(inputJson: string): string;
}

/**
 * Unified inference runner interface shared by {@link NitroRunner} (React Native
 * production via C++ Nitro) and {@link PureTsRunner} (Expo Go / Web / Node).
 *
 * Both implementations load the exact same `model.pnr2` (~132.7 KB INT8)
 * `ArrayBuffer` binary artifact.
 */
export interface NerRunner {
  readonly engine: EngineKind;
  getEngineInfo(): EngineInfo;
  loadModel(weightsBuffer: ArrayBuffer): boolean;
  isModelLoaded(): boolean;
  inferJson(inputJson: string): string;
  infer(request: InferRequest): InferResponse;
}

/**
 * Options for {@link createNerRunner}.
 */
export interface CreateNerRunnerOptions {
  /**
   * When `true` (default), uses {@link NitroRunner} whenever the Nitro C++
   * HybridObject is linked, and falls back to {@link PureTsRunner} otherwise.
   */
  readonly preferNitro?: boolean;
  /**
   * Optional pure-TS `PNR2` kernel injected into {@link PureTsRunner}.
   */
  readonly pureTsKernel?: PureTsKernel;
}
