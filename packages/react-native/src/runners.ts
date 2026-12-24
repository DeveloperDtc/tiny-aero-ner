import { getTinyAeroNerHybridObject, isNitroAvailable } from './nitro';
import { isValidPnr2Buffer, PACKAGE_VERSION } from './pnr2';
import type { TinyAeroNer } from './TinyAeroNer.nitro';
import type {
  CreateNerRunnerOptions,
  EngineInfo,
  ExtractedPassenger,
  InferRequest,
  InferResponse,
  NerRunner,
  PassengerFieldStatus,
  PureTsKernel,
} from './types';

interface NativeFieldLike {
  readonly status?: PassengerFieldStatus;
  readonly value?: string;
}

interface NativePassengerLike {
  readonly fields?: Readonly<Record<string, NativeFieldLike | undefined>>;
  readonly data?: Readonly<Record<string, string | undefined>>;
}

interface NativeParseResultLike {
  readonly error?: string;
  readonly passengers?: readonly NativePassengerLike[];
}

function mapNativeParseToInferResponse(
  rawJson: string,
  inputLength: number,
  info: Pick<EngineInfo, 'engine' | 'version' | 'modelLoaded' | 'rawBytes'>
): InferResponse {
  let parsed: NativeParseResultLike;
  try {
    parsed = JSON.parse(rawJson) as NativeParseResultLike;
  } catch (err) {
    return {
      status: 'error',
      engine: info.engine,
      version: info.version,
      modelLoaded: info.modelLoaded,
      rawBytes: info.rawBytes,
      inputLength,
      passengers: [],
      message:
        err instanceof Error
          ? err.message
          : 'Failed to parse native ParseResult JSON',
    };
  }

  if (typeof parsed.error === 'string') {
    return {
      status: 'error',
      engine: info.engine,
      version: info.version,
      modelLoaded: info.modelLoaded,
      rawBytes: info.rawBytes,
      inputLength,
      passengers: [],
      message: parsed.error,
    };
  }

  const passengers: ExtractedPassenger[] = (parsed.passengers ?? []).map(
    (p) => {
      const data = p.data ?? {};
      const fields = p.fields ?? {};
      const fieldStatus: Record<string, PassengerFieldStatus> = {};
      for (const [key, field] of Object.entries(fields)) {
        if (field?.status) {
          fieldStatus[key] = field.status;
        }
      }
      const pType = data.type;
      const gender = data.gender;
      return {
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.surname !== undefined ? { surname: data.surname } : {}),
        ...(data.givenName !== undefined ? { givenName: data.givenName } : {}),
        ...(pType === 'ADT' || pType === 'CHD' || pType === 'INF'
          ? { passengerType: pType }
          : {}),
        ...(gender === 'M' || gender === 'F' ? { gender } : {}),
        ...(data.birthday !== undefined ? { dateOfBirth: data.birthday } : {}),
        ...(data.documentCode !== undefined
          ? { documentCode: data.documentCode }
          : {}),
        ...(Object.keys(fieldStatus).length > 0 ? { fieldStatus } : {}),
      };
    }
  );

  return {
    status: 'ok',
    engine: info.engine,
    version: info.version,
    modelLoaded: info.modelLoaded,
    rawBytes: info.rawBytes,
    inputLength,
    passengers,
  };
}

/**
 * React Native production runner backed by the shared C++20 Nitro HybridObject
 * (`TinyAeroNer`).
 *
 * Architecture:
 * - **`NitroRunner`** (RN production iOS/Android) and **`PureTsRunner`**
 *   (pure-TS fallback) share the same `PNR2` INT8 binary (`v1` ~133 KB or `v2` ~517 KB).
 * - Weights are loaded once via {@link loadModel} into owning C++ memory and
 *   reused across all subsequent {@link parse} / {@link parseAsync} / {@link infer} calls.
 */
export class NitroRunner implements NerRunner {
  public readonly engine = 'nitro-cpp' as const;
  private readonly hybridObject: TinyAeroNer;

  public constructor(hybridObject?: TinyAeroNer) {
    const resolved = hybridObject ?? getTinyAeroNerHybridObject();
    if (!resolved) {
      throw new Error(
        '[tiny-aero-ner] Nitro C++ HybridObject "TinyAeroNer" is unavailable in this runtime. ' +
          'Use PureTsRunner (or createNerRunner()) for Expo Go, Web, or Node.'
      );
    }
    this.hybridObject = resolved;
  }

  public getEngineInfo(): EngineInfo {
    return JSON.parse(this.hybridObject.getEngineInfo()) as EngineInfo;
  }

  public loadModel(weightsBuffer: ArrayBuffer): boolean {
    return this.hybridObject.loadModel(weightsBuffer);
  }

  public isModelLoaded(): boolean {
    return this.hybridObject.isModelLoaded();
  }

  public parse(rawText: string, flightDate?: string, today?: string): string {
    return this.hybridObject.parse(rawText, flightDate, today);
  }

  public parseAsync(
    rawText: string,
    flightDate?: string,
    today?: string
  ): Promise<string> {
    return this.hybridObject.parseAsync(rawText, flightDate, today);
  }

  public inferJson(inputJson: string): string {
    return this.hybridObject.inferJson(inputJson);
  }

  public infer(request: InferRequest): InferResponse {
    const info = this.getEngineInfo();
    const raw = this.parse(request.text, request.referenceDate);
    return mapNativeParseToInferResponse(raw, request.text.length, info);
  }
}

/**
 * JS/TS fallback runner for environments where native Nitro C++ bindings are
 * not linked (e.g. tests or unlinked runtimes). For web apps, consume
 * `models/hiersepcnn-v2/model.pnr2` directly instead of this RN package.
 *
 * Architecture:
 * - Accepts the same `PNR2` INT8 binary as {@link NitroRunner}.
 * - Accepts an optional {@link PureTsKernel} implementation (e.g. wired to
 *   `src/neural/`). Without one, it validates and caches the `PNR2` buffer and
 *   returns a structured stub response matching `NitroRunner`'s schema.
 */
export class PureTsRunner implements NerRunner {
  public readonly engine = 'pure-ts' as const;
  private readonly kernel?: PureTsKernel;
  private modelLoaded = false;
  private rawBytes = 0;

  public constructor(kernel?: PureTsKernel) {
    this.kernel = kernel;
  }

  public getEngineInfo(): EngineInfo {
    return {
      engine: this.engine,
      version: this.kernel?.version ?? PACKAGE_VERSION,
      modelFormat: 'PNR2',
      format: 'PNR2',
      modelLoaded: this.isModelLoaded(),
      rawBytes: this.rawBytes,
      kernelStatus: this.kernel ? 'ready' : 'stub',
    };
  }

  public loadModel(weightsBuffer: ArrayBuffer): boolean {
    if (!isValidPnr2Buffer(weightsBuffer)) {
      return false;
    }

    if (this.kernel) {
      const ok = this.kernel.loadModel(weightsBuffer);
      this.modelLoaded = ok;
      this.rawBytes = ok ? weightsBuffer.byteLength : 0;
      return ok;
    }

    this.modelLoaded = true;
    this.rawBytes = weightsBuffer.byteLength;
    return true;
  }

  public isModelLoaded(): boolean {
    return this.kernel ? this.kernel.isModelLoaded() : this.modelLoaded;
  }

  public inferJson(inputJson: string): string {
    if (this.kernel) {
      return this.kernel.inferJson(inputJson);
    }

    const response: InferResponse = {
      status: 'stub',
      engine: this.engine,
      version: PACKAGE_VERSION,
      modelLoaded: this.modelLoaded,
      rawBytes: this.rawBytes,
      inputLength: inputJson.length,
      passengers: [],
      message:
        'PureTsRunner stub — attach a PureTsKernel (from src/neural) to execute PNR2 inference in JS/TS.',
    };
    return JSON.stringify(response);
  }

  public infer(request: InferRequest): InferResponse {
    const raw = this.inferJson(JSON.stringify(request));
    return JSON.parse(raw) as InferResponse;
  }
}

/**
 * Creates the best available {@link NerRunner} for the current runtime:
 * - React Native iOS / Android with Nitro linked → {@link NitroRunner} (C++20)
 * - Unlinked runtime / test (or `preferNitro: false`) → {@link PureTsRunner}
 *
 * Both runners accept the same `model.pnr2` INT8 `ArrayBuffer`.
 */
export function createNerRunner(options?: CreateNerRunnerOptions): NerRunner {
  const preferNitro = options?.preferNitro ?? true;
  if (preferNitro && isNitroAvailable()) {
    return new NitroRunner();
  }
  return new PureTsRunner(options?.pureTsKernel);
}
