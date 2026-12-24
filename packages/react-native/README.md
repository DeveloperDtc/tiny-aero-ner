# `@datacomvn/tiny-aero-ner`

Offline Vietnamese airline passenger extraction library for **React Native**, powered by a **zero-dependency C++20 Nitro Module (`TinyAeroNer`)** and the dynamic `PNR2` INT8 `HierSepCNN_CRF` model format.

> **Scope:** This package targets **React Native (iOS & Android)** via Nitro C++20. For web or server usage, consume the shared binary artifacts directly from `../../models/` (e.g. `models/hiersepcnn-v2/model.pnr2`).

## End-to-End Native Architecture (Track A v2)

When running on React Native with Nitro linked, `parse(rawText, flightDate?, today?)` executes **100% inside C++20** with **zero JS parsing and zero language heuristics**:

```text
rawText (UTF-8/UTF-16, NFD or NFC)
  → Tokenizer.cpp     (100.000% parity with src/normalize.ts + src/tokenize.ts, incl. 132/132 VN NFD→NFC)
  → Real-token chunker (≤ 512 tokens/chunk, exact UTF-16 offset preservation)
  → Pnr2Engine.cpp    (dynamic config from PNR2 manifest, 3 or 4 heads: BIO, Title, Link, optional DocType)
  → NativeParser.cpp  (1-to-1 greedy Biaffine assignment + deterministic calendar / CCCD 07/2016 / UTC age math)
  → ParseResult JSON
```

## Supported `PNR2` Models

`Pnr2Engine` reads architecture dimensions dynamically from the `PNR2` manifest JSON and supports switching models cleanly at runtime:

| Model Artifact | Size (INT8) | Params | Heads | SHA-256 |
| --- | ---: | ---: | --- | --- |
| `models/hiersepcnn-v2/model.pnr2` *(recommended, `v3.1`)* | `529,188 B` (`516.8 KB`) | `472,946` | 4 (`BIO`, `Title`, `Link`, `DocType`) | `8723985d...407a` |
| `models/hiersepcnn-v1/model.pnr2` *(legacy)* | `135,924 B` (`132.7 KB`) | `107,423` | 3 (`BIO`, `Title`, `Link`) | `03b91cf3...f4aa` |

## Installation

```sh
yarn add @datacomvn/tiny-aero-ner react-native-nitro-modules
cd ios && bundle exec pod install
```

*Requires React Native with Nitro Modules (`react-native-nitro-modules@^0.37.2`).*

## Usage

### Recommended: End-to-End `parse()`

```ts
import { createNerRunner, NitroRunner } from '@datacomvn/tiny-aero-ner';

const runner = createNerRunner();

if (runner instanceof NitroRunner) {
  // Load `models/hiersepcnn-v2/model.pnr2` once into owning C++ memory
  const loaded = runner.loadModel(pnr2ArrayBuffer);
  if (!loaded) throw new Error('Invalid PNR2 model buffer');

  const rawJson = runner.parse(
    '1. NGUYEN VAN A MR 15/03/1995 CCCD 001095123456',
    '2026-08-20', // flightDate (YYYY-MM-DD) for exact ADT/CHD/INF age bounds
    '2026-01-10'  // optional today (YYYY-MM-DD); defaults to device date
  );

  const result = JSON.parse(rawJson);
  console.log(result.passengers);
}
```

### Direct Nitro Helpers

```ts
import {
  getEngineInfo,
  isModelLoaded,
  isNitroAvailable,
  loadModel,
  parse,
  inferJson,
} from '@datacomvn/tiny-aero-ner';
```

- `getEngineInfo()`: returns JSON `{ engine, version, kernelVersion, modelFormat, modelLoaded, rawBytes, params, kernelStatus, lastInferenceMs }` (`params: 0` when unloaded, `kernelStatus: "ready"`).
- `loadModel(weightsBuffer: ArrayBuffer)`: atomically validates magic header, manifest config bounds, and tensor shapes before replacing the active model.
- `parse(rawText, flightDate?, today?)`: end-to-end extraction returning `ParseResult` JSON (with `accepted` / `review` / `missing` statuses, `reasons`, `alternatives`, `unassigned`, and `nativeMs`).
- `inferJson(inputJson)`: low-level `{"tokens":[...]}` tensor inference entrypoint kept for parity verification and benchmarking (serializes all 4 heads including `docAttrs` on v2).

### Fallback (`PureTsRunner`)

When Nitro native bindings are not linked (e.g. unit tests or unlinked runtimes), `createNerRunner()` falls back to `PureTsRunner`, which accepts an optional `PureTsKernel`.

## Verified Quality (`8db44fe` — `v3.1`)

- **7-benchmark zero-heuristic evaluation (`1,040` msgs, `-O3` arm64):** `v3.1` improves `PEM` on 6/7 sets, lowers `FAR` on 7/7 sets, improves `Count` on 7/7 sets (`multi_msg_paste`: **`100.0%`**, `Ph = 0`, `Miss = 0`; `neon_vn_shorthand`: `FAR = 1.97%`, `Miss = 0`), cuts total phantoms **`252 → 138` (`-45%`)**, and reduces missed passengers **`15 → 13`**.
- **Memory & UB safety:** `clang++ -std=c++20 -O2 -fsanitize=address,undefined -Wall -Wextra -Werror` clean (0 warnings, 0 errors, 0 leaks); engine foundation (`aab36a7`) verified at 100.000% 4-head parity and passed 3-round independent audit (0 P0, 0 P1).
- **Native latency (`-O3` arm64, v2 `516.8 KB`):** `test_neon p50 = 2.72 ms`, `sealed_v1 p50 = 0.93 ms`, `sealed_v2 p50 = 1.24 ms`, `multi_msg_paste p50 = 6.41 ms`; JSI bridge overhead on iOS Simulator measured at `~0.14 ms`.

> **Data caveat:** All benchmarks are currently synthetic / AI-authored (`0` consented real agency messages). Validate on real anonymized traffic and target low-end Android devices before shipping as the sole default.

## Development & Example App

```sh
yarn install
yarn nitrogen          # Regenerate Nitro C++ specs & iOS/Android autolinking
yarn typecheck         # Strict TypeScript check
yarn lint              # ESLint + Prettier check
yarn prepare           # react-native-builder-bob (nitrogen + ESM module + .d.ts)

# Vanilla bare React Native 0.89.1 example app (see example/README.md)
yarn example bundle-install
yarn example pod
yarn example ios       # or: yarn example android
```

## Publishing (npm)

`package.json` targets the public npm registry (`"publishConfig": { "registry": "https://registry.npmjs.org/" }`) with:

```sh
yarn prepare && yarn publish   # runs: npm publish --access public
```

Ensure you are authenticated to npm locally or in CI (never commit tokens to the repository).
