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

| Model Artifact                                            |              Size (INT8) |    Params | Heads                                 | SHA-256           |
| --------------------------------------------------------- | -----------------------: | --------: | ------------------------------------- | ----------------- |
| `models/hiersepcnn-v2/model.pnr2` _(recommended, `v3.1`)_ | `529,188 B` (`516.8 KB`) | `472,946` | 4 (`BIO`, `Title`, `Link`, `DocType`) | `8723985d...407a` |
| `models/hiersepcnn-v1/model.pnr2` _(legacy)_              | `135,924 B` (`132.7 KB`) | `107,423` | 3 (`BIO`, `Title`, `Link`)            | `03b91cf3...f4aa` |

## Installation

```sh
yarn add @datacomvn/tiny-aero-ner react-native-nitro-modules
cd ios && bundle exec pod install
```

_Requires React Native with Nitro Modules (`react-native-nitro-modules@^0.37.2`)._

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
    '2026-01-10' // optional today (YYYY-MM-DD); defaults to device date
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

## Built-in Excel `.xlsx` Import & `/id-doc` Subpath

Excel import is **exported directly from `@datacomvn/tiny-aero-ner`** (no separate `/excel` subpath, zero `xlsx@0.18.5` dependency):

```ts
import { readPassengersFromXlsx } from '@datacomvn/tiny-aero-ner';

const result = readPassengersFromXlsx(xlsxBytes, {
  flightDate: '2026-08-20',
  today: '2026-01-10',
});
```

- Powered by `fflate` (~4 KB gzip): supports `sharedStrings`, `inlineStr`, `1900`/`1904` serial dates (incl. Lotus leap-year bug), zip-bomb guards, contact-column denylisting, split `Họ | Đệm | Tên` / `First | Last` column joining, `needs_mapping` fallback, and strict CCCD leading-zero cross-validation.

The pure-TS, OTA-safe **`@datacomvn/tiny-aero-ner/id-doc`** subpath stays available for identity-document parsing (Vietnamese CCCD chip 2021 QR, Thẻ Căn cước 2024 QR `>= 7` fields, ICAO 9303 MRZ TD1/TD3 with `7/3/1` check digits + single-char repair always `review` + OCR name cross-check, and legacy 9-digit CMND rejection `CMND_NO_LONGER_VALID`).

For on-device image OCR/QR (gallery single & multi-select), install the optional companion package **`@datacomvn/tiny-aero-ner-ocr`** (`packages/ocr/`), which uses OS-native Apple Vision / Android ML Kit (unbundled Play Services by default) so text-only and Excel-only apps pay **0 KB** ML Kit overhead.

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

# Standalone bare React Native 0.89.1 example app (demos both core + ocr)
# See ../example/README.md
cd ../example
bundle exec pod install --project-directory=ios && yarn ios   # or: yarn android
```

## Roadmap & Packaging Strategy

`@datacomvn/tiny-aero-ner` ships as **one core package** (text NER + built-in `.xlsx` Excel import, **no `/excel` subpath**) with **swappable `.pnr2` model binaries** instead of fragile npm prerelease tags like `^1.0.0-extend` (which break standard SemVer resolution because `1.0.0-extend < 1.0.0`). On-device image OCR/QR lives in the single optional companion package **`@datacomvn/tiny-aero-ner-ocr`** (`packages/ocr/`), keeping ML Kit overhead at **`0 KB`** for apps that only need text + Excel.

- **`1.x.x` (published `1.0.0`; `1.0.1` on branch):** Text NER pipeline + built-in pure-TS `.xlsx` Excel import (`readPassengersFromXlsx`) + `/id-doc` pure-TS QR/MRZ parser. Loads passenger-only `v1` `.pnr2` models today, and later loads `v1-extend` `.pnr2` models (adding contact + VAT invoice extraction) through the exact same `loadModel()` + `parse()` API.
- **`@datacomvn/tiny-aero-ner-ocr` (optional companion):** OS-native Apple Vision / Android ML Kit (unbundled by default) for CCCD/Căn cước/passport image OCR & QR, pairing with `@datacomvn/tiny-aero-ner/id-doc`.
- **`v2-extend`:** Adds contact + VAT invoice extraction on top of the multimodal `v2` pipeline via swappable `.pnr2` binaries.

```ts
import {
  loadModel,
  parse,
  readPassengersFromXlsx,
  readPnr2HeaderMeta,
} from '@datacomvn/tiny-aero-ner';

// Inspect header metadata before loading (passenger-only today, or future extended .pnr2)
const meta = readPnr2HeaderMeta(modelBuffer);
const isExtended = meta?.variant === 'extended';

// Same runtime API whether loading v1 passenger-only or future v1-extend model binary
if (!loadModel(modelBuffer)) throw new Error('Invalid PNR2 model buffer');
const result = JSON.parse(parse(rawText, '2026-08-20'));
console.log({ isExtended, passengers: result.passengers });

// Excel import is built directly into @datacomvn/tiny-aero-ner (no /excel subpath)
const excelResult = readPassengersFromXlsx(xlsxBytes, {
  flightDate: '2026-08-20',
});
console.log(excelResult.passengers);
```

| Package / Release                              | Scope                                                                                                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **`@datacomvn/tiny-aero-ner` `1.x`**           | Quick passenger extraction from text (Zalo/Messenger, multi-message pastes, pasted tables, GDS/PNR) + **built-in `.xlsx` Excel import**.        |
| **`v1-extend`** _(swappable `.pnr2` on `1.x`)_ | Add extraction for **contact details** (contact name, phone, email) and **VAT invoice details** (company name, tax ID, address, billing email). |
| **`@datacomvn/tiny-aero-ner-ocr`** _(optional)_ | **Image OCR & QR** (CCCD 2021, Thẻ Căn cước 2024, passport; gallery single & multi-select) using OS-native Vision / ML Kit.                     |
| **`v2-extend`** _(swappable `.pnr2` on `2.x`)_ | Add **contact details** and **VAT invoice details** extraction on top of the multimodal `v2` pipeline.                                          |

## Publishing (npm)

`package.json` targets the public npm registry (`"publishConfig": { "registry": "https://registry.npmjs.org/" }`) with:

```sh
yarn prepare && yarn release   # runs: npm publish --access public
```

Ensure you are authenticated to npm locally or in CI (never commit tokens to the repository).
