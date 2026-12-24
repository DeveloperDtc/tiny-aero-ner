# `@datacomvn/tiny-aero-ner-ocr`

Optional **OS-native OCR & QR** companion Nitro module for `@datacomvn/tiny-aero-ner`.

- **Zero custom OCR models / zero ONNX Runtime bloat.**
- **Separate package** so text-only and Excel-only apps using `@datacomvn/tiny-aero-ner` (which already includes `.xlsx` Excel import directly) pay **0 KB** ML Kit via React Native autolinking.
- **Requires core peer dependency:** `@datacomvn/tiny-aero-ner-ocr` does **not** bundle or duplicate `@datacomvn/tiny-aero-ner` (it declares `"@datacomvn/tiny-aero-ner": ">=1.0.1"` in `peerDependencies` and imports `@datacomvn/tiny-aero-ner/id-doc` to keep QR/MRZ parsing OTA-safe). Apps that want **Text NER + Excel + OCR** must install both packages:
  ```sh
  yarn add @datacomvn/tiny-aero-ner @datacomvn/tiny-aero-ner-ocr react-native-nitro-modules
  ```
- **Sync rule for maintainers & agents:** Every change or bug fix in `@datacomvn/tiny-aero-ner` must be checked against `@datacomvn/tiny-aero-ner-ocr` and `packages/example/` — see [`../../AGENTS.md`](../../AGENTS.md).
- **Demo app:** See [`packages/example/`](../example/README.md) (`OCR / ID` tab) to test both `@datacomvn/tiny-aero-ner` and `@datacomvn/tiny-aero-ner-ocr` side by side.
- **iOS:** Apple `Vision` (`VNDetectBarcodesRequest` `.qr` + `VNRecognizeTextRequest` `.accurate`, `usesLanguageCorrection = false`), single-pass EXIF-aware downscaled decode (`CGImageSourceCreateThumbnailAtIndex`).
- **Android:** Google ML Kit **unbundled Play Services by default** (`~0.26 MB` OCR + `~0.2 MB` QR), with opt-in bundled mode via `tinyAeroNerOcrBundled=true` in `android/gradle.properties`. Checks readiness via `ModuleInstallClient` and returns `MODEL_NOT_READY` instead of falsely reporting unreadable documents.
- **OTA-safe architecture:** Native Swift/Kotlin only decode images, scan QR barcodes, and read text lines. All QR (`>= 7` fields) and ICAO 9303 MRZ TD1/TD3 parsing lives in `@datacomvn/tiny-aero-ner/id-doc`.
- **Privacy:** Never logs QR payloads, MRZ lines, or personal data. Never sends images to a server.

> **LBA integration note:** Pass the raw gallery URI straight from `expo-image-picker` into `scanDocument(uri)` / `scanDocuments(uris)` — do not pre-convert every HEIC image in JS.

## Usage

```ts
import { scanDocument, scanDocuments } from '@datacomvn/tiny-aero-ner-ocr';

// Single image (gallery or camera)
const result = await scanDocument(uri, { flightDate: '2026-08-20' });

// Multi-select batch (sequential, partial-error safe, auto-dedupes front/back CCCD)
const results = await scanDocuments(uris, {
  flightDate: '2026-08-20',
  onProgress: (done, total) => console.log(`${done}/${total}`),
});
```

## Scope (intentionally lean)

- Supported: Vietnamese CCCD chip (2021), Thẻ Căn cước (2024), passports (VN & international).
- Rejected cleanly: legacy 9-digit CMND (`CMND_NO_LONGER_VALID`, expired 2025-01-01 under Luật Căn cước 2023).
- Not included: Zalo/email screenshot OCR, handwriting, NFC, live camera frame processors, liveness/eKYC, custom ONNX models.

## Pre-publish verification required

Before publishing to npm, verify on physical iOS and Android devices with consented sample cards:
1. CCCD chip (2021) front & back.
2. Thẻ Căn cước (2024), including under-14 card (confirm exact QR field order beyond field 7).
3. Indefinite-expiry card MRZ format.
4. Vietnamese & international passports (HEIC, rotated, compressed).
5. **Gate:** `0` silently wrong `accepted` fields.
