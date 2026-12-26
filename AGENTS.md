# AGENTS.md — Repository Rules for AI Agents

Guidance for any agent working in `PassengerNER` (`@datacomvn/tiny-aero-ner` monorepo).

## Unified Single-Package Layout (`packages/react-native/`)

| Folder | Package | Role |
|---|---|---|
| `packages/react-native/` | `@datacomvn/tiny-aero-ner` | **Single unified library:** end-to-end C++20 Nitro Text NER (`parse()`, `parseAsync()`, `loadModel()`) **+ built-in pure-TS `.xlsx` Excel import (`readPassengersFromXlsx`, NO `/excel` subpath)** **+ OS-native OCR/QR (`scanDocument()`, `scanDocuments()`, `openDocumentScanner()`, Apple Vision / Android ML Kit unbundled only)** **+ pure-TS identity document parser (`parseIdDocument()`, `dedupeIdDocumentResults()`, also available at `/id-doc`)**. |
| `packages/react-native/example/` | `@datacomvn/tiny-aero-ner-example` | Yarn workspace bare React Native `0.89.1` app demonstrating all features (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`). |

## Mandatory Sync Rule: Text NER ↔ Excel ↔ OCR/ID-Doc ↔ Example

> **Every feature, breaking change, API/type update, or domain bug fix in `@datacomvn/tiny-aero-ner` MUST be audited across all shared modules (`cpp/`, `src/excel/`, `src/id-doc/`, `src/ocr/`, `ios/`, `android/`) and `example/` in the same commit.**

### Sync Checklist

1. **Domain validation bug fixes** (e.g. Trà Vinh `084…` CCCD leading-zero handling, century/gender digits `0–9`, civil dates/UTC age bounds, `flightDate`/`today`, `CMND_NO_LONGER_VALID`)
   - Audit **all** places sharing that rule: `packages/react-native/cpp/NativeParser.cpp`, `packages/react-native/src/id-doc/normalize.ts`, `packages/react-native/src/id-doc/parse.ts`, `packages/react-native/src/excel/parse.ts`, and `packages/react-native/src/ocr/index.ts`.
2. **Native Nitro specs / OS bridges (`*.nitro.ts`, `ios/*.swift`, `android/.../*.kt`)**
   - Changing `TinyAeroNer.nitro.ts` or `TinyAeroNerOcr.nitro.ts` → re-run `yarn nitrogen` (via `yarn prepare`).
   - Keep Android ML Kit **unbundled only** (Play Services; do **NOT** re-add bundled ML Kit dependencies or a Gradle toggle). Do NOT inject empty `com.google.mlkit.vision.DEPENDENCIES` `<meta-data>` into `AndroidManifest.xml` (breaks host manifest merging).
   - Keep `consumer-rules.pro` keeping `HybridTinyAeroNerOcr` for R8 release builds.
3. **Subpath / Export hygiene**
   - Export Text NER, Excel, OCR, and id-doc helpers directly from `@datacomvn/tiny-aero-ner` (`src/index.tsx`).
   - Keep `/id-doc` subpath only for pure-TS consumers wanting zero Nitro imports; **do NOT re-introduce a separate `/excel` subpath or split OCR back into a second npm package** unless explicitly requested.
4. **Example app (`packages/react-native/example/`)**
   - Keep `Text NER`, `Excel`, `OCR / ID`, and `Số liệu` tabs updated whenever APIs or presets change.
5. **Documentation**
   - Add user-visible changes to `packages/react-native/CHANGELOG.md` under `[Unreleased]`.
   - Update affected READMEs (`README.md`, `packages/react-native/README.md`, `packages/react-native/example/README.md`), `docs/research/05-decision-log-and-escalation-criteria.md`, and `docs/research/08-v2-lean-ocr-excel-spec.md` whenever strategy or packaging changes.

## Hard Constraints (Do Not Violate)

- Do **NOT** split OCR back into a separate package or create a `/excel` subpath.
- Do **NOT** use `xlsx@0.18.5` to read untrusted uploaded files.
- Do **NOT** feed raw OCR ID-document text into `model.pnr2`.
- Do **NOT** add custom ONNX/TFLite/Hugging Face OCR models. **Only exception (user-approved, ADR-011):** `assets/mrz_ocr.bin`, the FastMRZ line model that re-reads MRZ rows in our own C++ (`cpp/MrzReader.cpp`). No ONNX Runtime, no other model, and keep `THIRD_PARTY_NOTICES.md` shipped with it.
- The MRZ model only supplies text. Do **NOT** let it bypass check digits, the printed name/number cross-check, or the accepted/review rules in `src/id-doc/`.
- Do **NOT** set `libraryName` in `packages/react-native/android/build.gradle` (the host app would include a codegen header that is never generated).
- Do **NOT** log QR payloads, MRZ lines, or PII in native or JS code.

## Verification Commands Before Committing

```sh
# 1. Unified package (@datacomvn/tiny-aero-ner)
cd packages/react-native && yarn typecheck && yarn lint && yarn prepare && yarn test

# 2. Example app (typecheck)
cd example && ../node_modules/.bin/tsc --noEmit

# 3. Root repo
cd ../../.. && npm run typecheck && npm test
```

When `cpp/` changes, also run the C++ tests listed in `docs/dev-guide/02-quickstart-and-demo.md` (section 3).
