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

## Built-in Excel `.xlsx` Import & OS-Native OCR/QR (`v2` Lean)

Everything ships directly inside **`@datacomvn/tiny-aero-ner`** (single install — no separate `/excel` subpath and no separate OCR package):

### Excel `.xlsx` Import (Pure-TS + `fflate`)

```ts
import { readPassengersFromXlsx } from '@datacomvn/tiny-aero-ner';

const result = readPassengersFromXlsx(xlsxBytes, {
  flightDate: '2026-08-20',
  today: '2026-01-10',
});
```

- Zero `xlsx@0.18.5` dependency for untrusted uploads (`~4 KB` gzip `fflate`): supports `sharedStrings`, `inlineStr`, `1900`/`1904` serial dates (incl. Lotus leap-year bug), zip-bomb guards, contact-column denylisting, split `Họ | Đệm | Tên` / `First | Last` column joining, `needs_mapping` fallback, and strict CCCD leading-zero cross-validation.

### OS-Native OCR & QR (Apple Vision / Android ML Kit Unbundled)

```ts
import {
  openDocumentScanner,
  scanDocument,
  scanDocuments,
} from '@datacomvn/tiny-aero-ner';

// Single gallery/camera image (HEIC/JPEG/PNG, file:// or content://)
const result = await scanDocument(uri, { flightDate: '2026-08-20' });

// Multi-select batch (sequential, partial-error safe, auto-dedupes front/back CCCD)
const results = await scanDocuments(uris, {
  flightDate: '2026-08-20',
  onProgress: (done, total) => console.log(`${done}/${total}`),
});

// Android only: Google's document scan screen, for new photos (crops and straightens them)
const scan = await openDocumentScanner({ pageLimit: 2 });
if (scan.status === 'ok') {
  const scanned = await scanDocuments(scan.uris);
}
// 'cancelled': the user closed it. 'unavailable': iOS, or no Google Play Services; use your camera picker.
```

- **Tilted and small photos:** when the first pass finds no QR, the document is straightened, enlarged and read again. iOS corrects perspective with Vision + Core Image. Android rotates, crops and enlarges along the text lines, because ML Kit cannot find a document in an existing photo; use `openDocumentScanner()` for new photos.
- **MRZ line model:** MRZ rows are read a second time by the FastMRZ model (Apache-2.0, converted to INT8, `~0.6 MB`, see `THIRD_PARTY_NOTICES.md`) in this library's own C++, without ONNX Runtime. It only supplies text: check digits, printed name/number checks and `accepted`/`review` do not change. On simulated images of fake documents, correct MRZ reads went from `119` to `144` (Vision on macOS) and from `71` to `143` (ML Kit on an Android 17 emulator) of 144 normal photos, and from `50` to `102` and `12` to `93` of 120 hard ones, with 0 wrong `accepted`. Not measured on phones or real cards yet.
- **Minimal binary footprint:** JS wrapper is **`~1.1 KB` gzip**, iOS uses built-in Apple Vision (**`~0 KB` model**), and Android uses **ML Kit Unbundled Play Services** (**`~0.46 MB`** for OCR + QR; no bundled ML Kit models), plus the client for Google's scan screen (about `0.3 MB` according to Google). The MRZ model adds `~0.6 MB` on both.
- **Pure-TS QR/MRZ + printed-text fallback parser (`parseIdDocument`, `dedupeIdDocumentResults`):** exported from both the main entrypoint and `@datacomvn/tiny-aero-ner/id-doc` (OTA-safe). Handles CCCD chip (2021) QR (`issueDate` from slot `[6]`), Thẻ Căn cước (2024) QR (`>= 7` fields, never leaks extra fields), ICAO 9303 MRZ TD1 (VNM 12-digit CCCD only; split-fragment joining, `<+` filler drift, `1DVNM` repair always `review`) & TD3 (`7/3/1` check digits, single-char repair always `review`, mandatory OCR name & printed passport-number cross-check), legacy 9-digit CMND rejection (`CMND_NO_LONGER_VALID`), and a Vietnamese CCCD/Căn cước printed-text fallback (`source: 'ocr-text'`, always `status: 'review'` / `PRINTED_TEXT_FALLBACK`). Optional printed fields (`placeOfOrigin`, `issuePlace`, printed `issueDate`/`expiryDate`) **keep field-level `status: 'review'`** even when enriching a verified QR/MRZ card.
- **Android emulators need a Play Store image:** without the Play Store, Play Services cannot download the ML Kit models and `getOcrStatus()` stays at `MODEL_NOT_READY`.
- **Privacy:** everything runs on the device, no ONNX/TFLite runtime, never feeds raw ID OCR into `model.pnr2`, never logs QR payloads/MRZ/PII. Note: `placeOfOrigin` (`Quê quán`) and `issuePlace` (`Nơi cấp`) are newly returned to callers when requested; residential address (`Nơi thường trú`) is still never returned.
- **LBA integration note:** Pass the raw URI straight from `expo-image-picker` into `scanDocument(uri)` / `scanDocuments(uris)` — do not pre-convert every HEIC image in JS.

## Verified Quality (model `v3.1`)

- **7-benchmark zero-heuristic evaluation (`1,040` msgs, `2.0.0`):** compared with the previous `v2` weights, `v3.1` improves `PEM` on 6/7 sets, lowers `FAR` on 7/7 sets, improves `Count` on 7/7 sets (`multi_msg_paste`: **`100.0%`**, `Ph = 0`, `Miss = 0`; `neon_vn_shorthand`: `FAR = 1.97%`, `Miss = 0`), cuts total phantoms **`252 → 138` (`-45%`)**, and reduces missed passengers **`15 → 13`**.
- **Current source, same model (new `review` rules, gender from an accepted CCCD):** over the 7 sets, `PEM` `67.76% → 71.53%`, `FAR` `6.24% → 4.14%`, coverage `87.97% → 86.72%` against `2.0.0`.
- **Memory & UB safety:** `clang++ -std=c++20 -O2 -fsanitize=address,undefined -Wall -Wextra -Werror` clean (0 warnings, 0 errors, 0 leaks); engine foundation (`aab36a7`) verified at 100.000% 4-head parity and passed 3-round independent audit (0 P0, 0 P1).
- **Native latency (`-O3`, Apple M2, v2 `516.8 KB`):** `test_neon p50 = 0.80 ms`, `sealed_v1 p50 = 0.29 ms`, `sealed_v2 p50 = 0.37 ms`, `multi_msg_paste p50 = 1.88 ms` (about 3.2x faster than `2.0.0`; not measured on a phone yet); JSI bridge overhead on iOS Simulator measured at `~0.14 ms`.

> **Data caveat:** All benchmarks are currently synthetic / AI-authored (`0` consented real agency messages). Validate on real anonymized traffic and target low-end Android devices before shipping as the sole default.

## Development & Example App

```sh
yarn install
yarn nitrogen          # Regenerate Nitro C++ specs & iOS/Android autolinking
yarn typecheck         # Strict TypeScript check
yarn lint              # ESLint + Prettier check
yarn prepare           # react-native-builder-bob (nitrogen + ESM module + .d.ts)
yarn test              # Excel, id-doc, OCR and runner tests (run `yarn prepare` first)

# Vanilla bare React Native 0.89.1 example app (see example/README.md)
yarn example bundle-install
yarn example pod
yarn example ios       # or: yarn example android
```

## Roadmap & Unified Packaging Strategy

`@datacomvn/tiny-aero-ner` ships as **one unified npm package** (Text NER C++20 + built-in `.xlsx` Excel import + OS-native Vision / ML Kit unbundled OCR & QR + pure-TS QR/MRZ parser) with **swappable `.pnr2` model binaries** instead of fragile npm prerelease tags like `^1.0.0-extend` (which break standard SemVer resolution because `1.0.0-extend < 1.0.0`).

- **`1.x.x` (published `1.0.0`):** Text NER pipeline with swappable `.pnr2` models (`v1` passenger-only today, `v1-extend` adding contact + VAT invoice extraction later).
- **`2.x.x` (current `main`):** Single unified package adding built-in `.xlsx` Excel import (`readPassengersFromXlsx`) and OS-native OCR/QR (`scanDocument` / `scanDocuments`, unbundled Play Services `~0.46 MB` Android / `~0 KB` iOS, document straightening, `~0.6 MB` MRZ line model).
- **`v2-extend`:** Adds contact + VAT invoice extraction on top of the multimodal `v2` pipeline via swappable `.pnr2` binaries.

```ts
import {
  loadModel,
  parse,
  readPassengersFromXlsx,
  readPnr2HeaderMeta,
  scanDocument,
} from '@datacomvn/tiny-aero-ner';

// Inspect header metadata before loading (passenger-only today, or future extended .pnr2)
const meta = readPnr2HeaderMeta(modelBuffer);
const isExtended = meta?.variant === 'extended';

// Same runtime API whether loading v1 passenger-only or future v1-extend model binary
if (!loadModel(modelBuffer)) throw new Error('Invalid PNR2 model buffer');
const result = JSON.parse(parse(rawText, '2026-08-20'));
console.log({ isExtended, passengers: result.passengers });

// Built-in Excel import (no /excel subpath)
const excelResult = readPassengersFromXlsx(xlsxBytes, {
  flightDate: '2026-08-20',
});

// Built-in OS-native OCR/QR (unbundled Play Services ML Kit)
const idResult = await scanDocument(imageUri, { flightDate: '2026-08-20' });
console.log(excelResult.passengers, idResult);
```

| Release                                        | Scope                                                                                                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **`v1` (`1.0.0`)** _(published on npm)_        | Quick passenger extraction from text (Zalo/Messenger, multi-message pastes, pasted tables, GDS/PNR).                                            |
| **`v1-extend`** _(swappable `.pnr2` on `1.x`)_ | Add extraction for **contact details** (contact name, phone, email) and **VAT invoice details** (company name, tax ID, address, billing email). |
| **`v2` (`2.x`, on `main`)**                    | **Single unified package:** `v1` Text NER + **built-in `.xlsx` Excel import** + **OS-native OCR/QR** (CCCD 2021, Căn cước 2024, passport).      |
| **`v2-extend`** _(swappable `.pnr2` on `2.x`)_ | Add **contact details** and **VAT invoice details** extraction on top of the multimodal `v2` pipeline.                                          |

## Publishing (npm)

`package.json` targets the public npm registry (`"publishConfig": { "registry": "https://registry.npmjs.org/" }`) with:

```sh
yarn prepare && yarn release   # runs: npm publish --access public
```

Ensure you are authenticated to npm locally or in CI (never commit tokens to the repository).
