# AGENTS.md — Repository Rules for AI Agents

Guidance for any agent working in `PassengerNER` (`@datacomvn/tiny-aero-ner` monorepo).

## Package Layout (`packages/` — 3 folders)

| Folder | Package | Role |
|---|---|---|
| `packages/react-native/` | `@datacomvn/tiny-aero-ner` | **Core package:** end-to-end C++20 Nitro Text NER (`parse()`, `loadModel()`) **+ built-in pure-TS `.xlsx` Excel import (`readPassengersFromXlsx`, NO `/excel` subpath)** + pure-TS `/id-doc` subpath (`parseIdDocument`, `dedupeIdDocumentResults`, normalization helpers). |
| `packages/ocr/` | `@datacomvn/tiny-aero-ner-ocr` | **Optional OS-native OCR/QR companion Nitro module:** Apple Vision / Android ML Kit unbundled by default. Keeps ML Kit at **0 KB** for apps that only use text + Excel. **Depends on `@datacomvn/tiny-aero-ner` via `peerDependencies` (does NOT duplicate native `TinyAeroNer` C++ or `model.pnr2`).** |
| `packages/example/` | `@datacomvn/tiny-aero-ner-example` | Standalone bare React Native `0.89.1` app demonstrating **both** packages (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`). |

## Mandatory Sync Rule: Core (`react-native`) ↔ OCR (`ocr`) ↔ Example (`example`)

> **Every feature, breaking change, API/type update, or bug fix in `@datacomvn/tiny-aero-ner` (`packages/react-native/`) MUST be checked for impact on `@datacomvn/tiny-aero-ner-ocr` (`packages/ocr/`) and `packages/example/`, and updated in the same change/commit when affected.**

### Sync Checklist

1. **Changes to `@datacomvn/tiny-aero-ner/id-doc` (`packages/react-native/src/id-doc/*`)**
   - Exports, types (`DocumentResult`, `ParseIdDocumentOptions`, `IdDocReasonCode`), QR (`>= 7` fields), MRZ TD1/TD3, or normalization changes → check & update `packages/ocr/src/index.ts`, `packages/ocr/README.md`, and `packages/example/src/demo/components/OcrDemoTab.tsx`.
2. **Version / peerDependency / Nitro changes**
   - Bumping `@datacomvn/tiny-aero-ner` or `react-native-nitro-modules` → check & update `packages/ocr/package.json` (`peerDependencies`), `packages/ocr/tsconfig.json`, and `packages/example/package.json`.
   - Changing any `*.nitro.ts` → re-run `nitrogen` in the corresponding package.
3. **Domain validation bug fixes** (e.g. Trà Vinh `084…` CCCD leading-zero handling, civil dates/UTC age bounds, `flightDate`/`today`, `CMND_NO_LONGER_VALID`)
   - Audit **all** places sharing that rule: `packages/react-native/cpp/NativeParser.cpp`, `packages/react-native/src/id-doc/normalize.ts`, `packages/react-native/src/excel/parse.ts`, and `packages/ocr/src/index.ts` (options/error passthrough).
4. **Changes to core API (`src/index.tsx`) or Excel (`src/excel/*`)**
   - Keep Excel exported directly from `@datacomvn/tiny-aero-ner` — **do NOT re-introduce a separate `/excel` subpath**.
   - Update `packages/example/src/App.tsx` / `ExcelDemoTab.tsx` when API signatures or demo presets change.
5. **Documentation**
   - Update affected READMEs (`README.md`, `packages/react-native/README.md`, `packages/ocr/README.md`, `packages/example/README.md`) and `docs/research/08-v2-lean-ocr-excel-spec.md` when packaging or strategy changes.

## Hard Constraints (Do Not Violate)

- Do **NOT** bundle/duplicate native `TinyAeroNer` C++ sources or `model.pnr2` inside `packages/ocr/`. Always reference `@datacomvn/tiny-aero-ner` via `peerDependencies` so apps never link two copies of the Nitro module.
- Do **NOT** create a separate `/excel` subpath or use `xlsx@0.18.5` to read untrusted uploaded files.
- Do **NOT** feed raw OCR ID-document text into `model.pnr2`.
- Do **NOT** add custom ONNX/TFLite/Hugging Face OCR models to `packages/ocr/`.
- Do **NOT** log QR payloads, MRZ lines, or PII in native or JS code.

## Verification Commands Before Committing

```sh
# 1. Core package
cd packages/react-native && yarn typecheck && yarn lint && yarn prepare && yarn test

# 2. OCR companion package
cd ../ocr && ../react-native/node_modules/.bin/tsc --noEmit && ../react-native/node_modules/.bin/tsc -p tsconfig.build.json

# 3. Example app (typecheck)
cd ../example && ../react-native/node_modules/.bin/tsc --noEmit

# 4. Root repo
cd ../.. && npm run typecheck && npm test
```
