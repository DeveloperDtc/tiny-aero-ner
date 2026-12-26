# Changelog

All notable changes to `@datacomvn/tiny-aero-ner` are documented in this file.

## [2.1.0] - 2026-12-26

Better scans of tilted, small or blurry ID photos, a Text NER engine about `3.2x` faster, and stricter `review` rules. The bundled `.pnr2` models and existing function signatures do not change.

### Upgrading from 2.0.0
- **Rebuild the native app** (run `pod install` on iOS): C++, Swift and Kotlin code changed, so an OTA update alone is not enough.
- **Check code that reads `status` or `reasons` from Text NER:** more fields go to `review` (9-digit CMND, column paste, glued `P` codes, names without data) and `CMND_NO_LONGER_VALID` is a new Text NER reason. Gender taken from an accepted CCCD is now `accepted`.
- **App size:** about `0.6 MB` more on both platforms for the MRZ model, and about `0.3 MB` more on Android for Google's scan screen client.
- **Keep the license notice:** `THIRD_PARTY_NOTICES.md` covers the MRZ model.

### Added
- **Straightening tilted and small ID photos:** when the first pass finds no QR, the document is straightened, enlarged and read again. iOS corrects perspective (Vision + Core Image); Android rotates, crops and enlarges along the text lines.
- **MRZ line model:** MRZ rows are read a second time by the FastMRZ model (Apache-2.0, INT8, `606,420` bytes, `THIRD_PARTY_NOTICES.md`) in the library's own C++, without ONNX Runtime. Check digits, printed name/number checks and `accepted`/`review` rules do not change. On simulated images of fake documents, correct MRZ reads went from `119` to `144` (Vision on macOS) and from `71` to `143` (ML Kit on an Android 17 emulator) of 144 normal photos, and from `50` to `102` and `12` to `93` of 120 hard ones, with 0 wrong `accepted`. Not measured on phones or real cards yet.
- **`openDocumentScanner({ pageLimit })`:** opens Google's document scan screen on Android and returns photo URIs for `scanDocuments()`. Returns `unavailable` on iOS and without Google Play Services.

### Changed
- **Text NER speed:** about `3.2x` faster on an Apple M2 at `-O3`: p50 goes from `2.67` to `0.80 ms` on `test_neon` and from `6.27` to `1.88 ms` on `multi_msg_paste`. The pointwise layers (about 90% of inference time) and the character encoder now use weights packed at load time, 128-bit vectors (NEON/SSE via Clang vector extensions, no intrinsics) and a vectorized GELU; arm64 takes four tokens per pass. Extracted values are unchanged on the 1,040 benchmark messages for both the v1 and v2 models (largest confidence difference `1.9e-4`). Not measured on a phone yet.
- **Gender from the CCCD number:** when the text gives no gender and the CCCD is accepted, `gender` is now `accepted` with `source: 'cccd'` instead of always `review`. If the CCCD itself needs a check, the gender stays in review with `CCCD_INFERRED_GENDER`. The Excel reader fills a blank or absent gender from a 12-digit CCCD that passes its checks, and the ID-document parser fills a missing gender but keeps it in review.

### Fixed
- **Android app build:** `android/build.gradle` no longer sets the codegen `libraryName`. The React Native CLI used it to make the host app include `DatacomvnTinyAeroNerSpecs.h`, which this Nitro-only library never generates. If a build still reports the missing header, delete the app's `android/build/generated/autolinking` folder once.
- **Android release builds with R8 on AGP 9:** the library now keeps the constructors of the ML Kit registrars. R8 removed them, so every scan failed and `getOcrStatus()` reported `MODEL_NOT_READY`.
- **iOS OCR:** when Vision cannot run its QR request (the iOS simulator, for example), the scan now keeps the text instead of returning `OCR_READ_FAILED`.
- **Text NER passenger type:** a general child title (`bé`, `em bé`, `Mstr`, `Miss`, `CHD`) next to a DOB under 2 years no longer raises `PAX_TYPE_AGE_MISMATCH`; the DOB decides and `type` is accepted as `INF`. `INF` with an older DOB and adult/child contradictions still go to review. The Excel reader is unchanged: its explicit type column must still match the DOB.
- **Text NER column paste:** when names are listed on some lines and dates or documents on others, the paired fields now go to review with `COLUMN_PASTE_REVIEW` instead of being accepted on row order alone. Values are unchanged.
- **Text NER 9-digit CMND:** always goes to review with the new reason `CMND_NO_LONGER_VALID` (expired 2025-01-01), as in the OCR parser. This also stops 9-digit foreign passport numbers from being accepted as `CCCD`.
- **Text NER glued `P`:** codes like `PB1234567` go to review with `BARE_P_PASSPORT_AMBIGUOUS`; the value is kept as written and `alternatives[0]` holds `B1234567`.
- **Text NER names without data:** when other passengers in the message have a date or a document, a name with neither goes to review with `LOW_CONFIDENCE`. Plain name lists are not affected.

## [2.0.0] - 2026-12-24

First unified release combining **Text NER (C++20)**, **built-in `.xlsx` Excel import (`fflate`)**, **OS-native Vision / ML Kit unbundled OCR & QR**, and the **pure-TS identity document parser (`/id-doc`)** in a single npm package.

### Added
- **Built-in `.xlsx` Excel reader (pure-TS + `fflate`, exported directly from main entrypoint — no `/excel` subpath):** `readPassengersFromXlsx`, `inferExcelColumns`, `decodeXlsxWorkbook`, `excelSerialToIsoDate`, `XlsxReadError`. Supports `sharedStrings`, `inlineStr`, `1900`/`1904` serial dates (incl. Lotus leap-year bug), zip-bomb guards, contact-column denylisting, split-name column joining (`Họ | Đệm | Tên`, `First | Last`), `needs_mapping` override, and strict leading-zero CCCD cross-validation.
- **Built-in OS-native OCR & QR (`scanDocument`, `scanDocuments`, `getOcrStatus`, `isOcrAvailable`):**
  - iOS: Apple Vision (`~0 KB` model), single-pass EXIF-aware decode (`CGImageSourceCreateThumbnailAtIndex`), safe `file://` URL handling, `autoreleasepool`.
  - Android: Google ML Kit **unbundled Play Services only** (`~0.46 MB` total; no bundled ML Kit models, no empty `DEPENDENCIES` `<meta-data>`), single-matrix EXIF rotation+scale (fixed `TRANSPOSE`/`TRANSVERSE`), `GoogleApiAvailability` + `ModuleInstallClient` status checks, atomic ref-counted bitmap recycling, and R8 `consumer-rules.pro`.
  - QR-only **3× upscale fallback** (capped at `3072 px`) for `320–1799 px` images on both iOS and Android (fixes dense CCCD QR misses on `960–1300 px` Safari/Zalo images).
  - Sequential multi-photo batching with `onProgress`, `3200 px` retry (including after `ocr-text` fallback) with ranked result selection, and zero PII logging.
- **Pure-TS identity document parser (`parseIdDocument`, `dedupeIdDocumentResults`, also exported at `@datacomvn/tiny-aero-ner/id-doc`):**
  - CCCD chip (2021) & Thẻ Căn cước (2024) QR (`>= 7` positional fields preserving `||`, exposes `issueDate` from slot `[6]`, never leaks extra fields `7+` or residential address).
  - ICAO 9303 MRZ TD1 (Vietnamese 12-digit CCCD only; non-`VNM` TD1 → `UNSUPPORTED_DOCUMENT_TYPE`) & TD3 (`7/3/1` check digits, max 1-char repair always `review`, OCR name & printed passport number cross-check, split-fragment joining, `<+` filler drift tolerance, `1DVNM`/`LDVNM` prefix repair always `review`).
  - Legacy 9-digit CMND rejection (`CMND_NO_LONGER_VALID`).
  - Printed-text fallback (`ocr-text`, always `review` / `PRINTED_TEXT_FALLBACK`) for Vietnamese CCCD / Thẻ Căn cước front & back (excludes CMND, driving licences, and passports), extracting `nationality`, `issueDate`, `issuePlace` (`Bộ Công an` / `Cục Cảnh sát QLHC về TTXH`), `expiryDate`, and `placeOfOrigin`.
  - Per-field provenance: optional printed enrichments keep field-level `status: 'review'` even on verified QR/MRZ cards; strict 2-photo unkeyed back-side merge prevents cross-card contamination.
  - Real-world MRZ chevron-noise repair: when TD1 line 3 misreads `<` as `K` (e.g. `NGOK MINHKHAI`) while ID/DOB/sex match the front printed card, adopts the clean printed name (`NGO MINH HAI`) marked `review`.
- **Text NER async API:** `parseAsync()` running on Nitro's background thread pool.
- **Example app (`packages/react-native/example/`):** 4 tabs (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`), real multi-photo/camera pickers (`react-native-image-picker`), real `.xlsx` picker (`@react-native-documents/picker`), and `build:android:release` script.

### Fixed
- **iOS Vision text-line order:** fixed inverted Y-sort (`b.midY - a.midY` → descending `midY`) and switched both iOS and Android to strictly transitive row-grouped sorting (prevents TimSort `IllegalArgumentException` crashes).
- **Android RN Gradle codegen duplicate dex classes:** scoped `react { jsRootDir = file("../src") }` and disabled unused codegen tasks in `android/build.gradle` so Nitro-only builds never emit duplicate `RNCSafeAreaProviderManagerInterface` / `NativeDocumentPicker` classes.
- **Text NER (`v1.0.1` fixes included in `2.0.0`):** routed `NitroRunner.infer()` through `parse()` (never leaking `review` values into accepted data) and guarded Trà Vinh `084…` CCCD numbers from being swallowed by the `84…` phone rule.
- **Printed-text parsing edge cases:** prevented `"Nam"` in `"Việt Nam"` from flipping female gender to `'M'`, handled `Có giá trị đến22/02/2031` (no space before date, Hermes-safe), handled `NATIONALIY VIET NAM` typo, prevented Thẻ Căn cước 2024 `Ngày, tháng, năm sinh / hết hạn` from leaking into `issueDate`, rejected `Personal identification number` from triggering back-side metadata, and keyed CCCDs solely on `documentCode`.

### Security & Privacy
- Zero custom ONNX/TFLite/Hugging Face OCR models.
- Never feeds raw ID-document OCR text into `model.pnr2`.
- Zero logging of QR payloads, MRZ lines, or PII in native or JS code.
- Reads untrusted `.xlsx` files with pure-TS + `fflate` (not `xlsx@0.18.5`).

## [1.0.0] - 2026-12-23

- Initial published release of `@datacomvn/tiny-aero-ner` with end-to-end C++20 Nitro Text NER (`parse()`, `loadModel()`, `readPnr2HeaderMeta()`).
