/**
 * Active inference engine backend.
 * - `'nitro-cpp'`: Shared C++20 Nitro HybridObject (React Native iOS / Android).
 * - `'pure-ts'`: JS/TS fallback when native Nitro bindings are not linked.
 */
export type EngineKind = 'nitro-cpp' | 'pure-ts';

/**
 * Current state of the underlying inference kernel.
 * - `'stub'`: No kernel attached (e.g. unconfigured `PureTsRunner`).
 * - `'ready'`: Full `HierSepCNN_CRF` INT8 inference kernel active (`v1` or `v2`).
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
 * Extraction capability advertised by a swappable `PNR2` model binary.
 * - `'passengers'`: Core airline passenger extraction (`v1` & `v2`).
 * - `'contact'`: Booking contact details extraction (`v1-extend` & `v2-extend`).
 * - `'invoice'`: VAT invoice details extraction (`v1-extend` & `v2-extend`).
 */
export type ModelCapability = 'passengers' | 'contact' | 'invoice';

/**
 * Variant of a swappable `PNR2` model binary loaded via `loadModel()`.
 * - `'passengers'`: Passenger-only model (`v1` / `v2`).
 * - `'extended'`: Passenger + contact + VAT invoice model (`v1-extend` / `v2-extend`).
 */
export type ModelVariant = 'passengers' | 'extended';

/**
 * Metadata parsed from the UTF-8 JSON header of a `PNR2` binary buffer.
 */
export interface Pnr2HeaderMeta {
  readonly version: number;
  readonly variant?: ModelVariant;
  readonly capabilities?: readonly ModelCapability[];
  readonly config?: Readonly<Record<string, unknown>>;
}

/**
 * Runtime diagnostics returned by `getEngineInfo()`.
 */
export interface EngineInfo {
  readonly engine: EngineKind;
  readonly version: string;
  readonly kernelVersion?: string;
  readonly modelFormat: 'PNR2';
  readonly format?: 'PNR2';
  readonly modelLoaded: boolean;
  readonly rawBytes: number;
  readonly params?: number;
  readonly kernelStatus: KernelStatus;
  readonly lastInferenceMs?: number;
}

/**
 * Serialized token item accepted by native `inferJson({"tokens":[...]})`.
 */
export interface NativeTokenInput {
  readonly clean: string;
  readonly kind:
    'word' | 'digits' | 'alnum' | 'punct' | 'tab' | 'nl' | 'blank_nl';
  readonly casing: 'none' | 'lower' | 'upper' | 'title' | 'mixed';
  readonly lineIdx: number;
  readonly tabColIdx: number;
  readonly spaceBefore: boolean;
  readonly spaceAfter: boolean;
  readonly start: number;
  readonly end: number;
}

export interface NativeNeuralSpan {
  readonly label:
    'NAME' | 'CONTACT_NAME' | 'TITLE' | 'DOB' | 'DOC' | 'DATE_OTHER';
  readonly tStart: number;
  readonly tEnd: number;
  readonly confidence: number;
}

export interface NativeTitleAttrPrediction {
  readonly gender: 0 | 1 | 2;
  readonly genderConf: number;
  readonly type: 0 | 1 | 2 | 3;
  readonly typeConf: number;
}

export interface NativeLinkPrediction {
  readonly attrSpan: NativeNeuralSpan;
  readonly attrKind: 0 | 1 | 2;
  readonly targetNameIdx: number;
  readonly conf: number;
  readonly probs: readonly number[];
}

export interface NativeDocAttrPrediction {
  readonly docType: 0 | 1 | 2;
  readonly docTypeConf: number;
}

/**
 * Native 3/4-head `HierSepCNN_CRF` prediction JSON returned by C++ `inferJson()`.
 */
export interface NativeNeuralPrediction {
  readonly bioIds: readonly number[];
  readonly bioLabels: readonly string[];
  readonly marginals: readonly number[];
  readonly spans: readonly NativeNeuralSpan[];
  readonly titleAttrs: readonly NativeTitleAttrPrediction[];
  readonly docAttrs?: readonly NativeDocAttrPrediction[];
  readonly links: readonly NativeLinkPrediction[];
  readonly inferenceMs: number;
}

export interface NativeInferError {
  readonly error: string;
}

export type NativeInferResult = NativeNeuralPrediction | NativeInferError;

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
 * Forward-compatible booking contact details for future `extended` `PNR2`
 * models (`v1-extend` / `v2-extend`). Not populated by passenger-only `v1` models.
 */
export interface ExtractedContact {
  readonly fullName?: string;
  readonly phone?: string;
  readonly email?: string;
  readonly fieldStatus?: Readonly<Record<string, PassengerFieldStatus>>;
}

/**
 * Forward-compatible VAT invoice details for future `extended` `PNR2`
 * models (`v1-extend` / `v2-extend`). Not populated by passenger-only `v1` models.
 */
export interface ExtractedInvoice {
  readonly companyName?: string;
  readonly taxId?: string;
  readonly address?: string;
  readonly billingEmail?: string;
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
  /** Optional booking contact details populated only by future `extended` `PNR2` models. */
  readonly contact?: ExtractedContact;
  /** Optional VAT invoice details populated only by future `extended` `PNR2` models. */
  readonly invoice?: ExtractedInvoice;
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
 * Both implementations load the exact same `PNR2` INT8 `ArrayBuffer` binary artifact
 * (`models/hiersepcnn-v1/model.pnr2` ~133 KB or `models/hiersepcnn-v2/model.pnr2` ~517 KB).
 */
export interface NerRunner {
  readonly engine: EngineKind;
  getEngineInfo(): EngineInfo;
  loadModel(weightsBuffer: ArrayBuffer): boolean;
  isModelLoaded(): boolean;
  parse?(rawText: string, flightDate?: string, today?: string): string;
  parseAsync?(
    rawText: string,
    flightDate?: string,
    today?: string
  ): Promise<string>;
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
