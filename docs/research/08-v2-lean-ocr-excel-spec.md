# ADR-008: v2 Lean Architecture — ID Document OCR & Excel Import

> **Status:** Consensus signed off (`claude-opus-5-6` + `gemini-4-neon`, Round 2) and implemented locally across the 3 folders in `packages/`:
> - `packages/react-native/` — `@datacomvn/tiny-aero-ner` (`v1.0.1` text NER C++20 + **built-in `.xlsx` Excel import**, no `/excel` subpath, plus `/id-doc` pure-TS QR/MRZ parser).
> - `packages/ocr/` — `@datacomvn/tiny-aero-ner-ocr@0.1.0` (optional OS-native OCR/QR Nitro companion).
> - `packages/example/` — `@datacomvn/tiny-aero-ner-example` (standalone bare RN `0.89.1` demoing both packages).
>
> **Pre-publish gate:** Physical iOS/Android verification on consented real cards (CCCD 2021, Thẻ Căn cước 2024 incl. <14y, VN & intl passports) with `0` silently wrong `accepted` fields.

## 1. Scope & Non-Goals

- **In scope:** Vietnamese CCCD chip (2021), Thẻ Căn cước (2024), passports (VN & international), gallery single/multi-select images, and `.xlsx` passenger imports.
- **Explicit non-goals (will NOT do):**
  1. Custom ONNX Runtime / TFLite / Hugging Face OCR models (`viesvtr` is `CC-BY-NC-4.0` non-commercial; `PP-OCRv4`/`docTR`/`asterNet` duplicate OS OCR while adding ~10–43 MB; `vietocr-handwriting` targets handwriting; `phobert-cccd-ner` is 538 MB trained on synthetic data).
  2. `phatdatpq/vietnerm-cccd-dataset`: audited train split has only `85/1,774` valid 12-digit province codes, `0` rows matching province + gender/century + birth year simultaneously, and `0` CMND rows.
  3. Feeding raw ID OCR text into `model.pnr2` (`v3.1` produced 9 phantom passengers, including `DOC LAP TU DO HANH PHUC` as `accepted`).
  4. Training a new `.pnr2` branch for legacy 9-digit CMND (expired **2025-01-01** under Luật Căn cước 2023, Điều 46; returns `CMND_NO_LONGER_VALID`).
  5. Zalo/email screenshot OCR, handwriting, PDF, live camera frame processors, NFC, eKYC liveness, `.xls` (BIFF8), or reading untrusted uploads with `xlsx@0.18.5`.
  6. Copying `id-scanner` JS parsers (confirmed P0 bugs on names containing `Nam`/`Nữ`, `.filter(Boolean)` QR slot shift, missing TD1, missing ICAO check digits, Android EXIF skip).

## 2. Final Decisions

| Area | Decision | Key Reason |
|---|---|---|
| **Packaging** | Separate `@datacomvn/tiny-aero-ner-ocr` Nitro package (`packages/ocr/`); pure-TS Excel merged directly into `@datacomvn/tiny-aero-ner` root export (no `/excel` subpath); `/id-doc` subpath kept for OCR companion decoupling; unified demo in `packages/example/` | Text/Excel-only apps pay **0 KB** ML Kit; single core install covers text + Excel; parsers stay 100% OTA-hotfixable |
| **Android ML Kit** | Unbundled Play Services default (`~0.26 MB` OCR + `~0.2 MB` QR), opt-in bundled Gradle flag `tinyAeroNerOcrBundled=true` | Tiny APK for GMS devices; checks `ModuleInstallClient` → `MODEL_NOT_READY` |
| **QR Parser** | Positional `|` split (no `.filter(Boolean)`), accepts `>= 7` fields, ignores/never leaks fields `7+` | Căn cước 2024 (Thông tư 16/2024) may include >7 fields |
| **MRZ Parser** | ICAO 9303 TD1/TD3 `7/3/1` check digits; max 1-char repair (`O↔0`, `I↔1`, `B↔8`, `S↔5`, `Z↔2`) **always `review`**; **cross-check name vs printed OCR** | `G↔6` is mod-10 invisible; TD3 names & TD1 composite lack name protection |
| **Excel Reader** | Pure-TS + `fflate@0.8.4` (`1900`/`1904` serial dates, zip-bomb guards, contact denylist, split-name join) | ~8 KB vs `xlsx@0.18.5` CVEs; OTA-safe; 500 rows parsed in ~12 ms |
| **Phase 0 Hotfixes (`1.0.1`)** | `NitroRunner.infer()` routed via `parse()`, Trà Vinh `084` leading-zero guard, `parseAsync` on Nitro thread pool | Eliminates `inferJson({text})` bug, `84305123456` phone false-rejection, and UI blocking |

## 3. Open Items to Verify on Real Hardware/Cards

1. Exact QR field ordering beyond field `[7]` on Thẻ Căn cước 2024 (including under-14 cards).
2. MRZ expiry representation (`<<<<<<` vs `999999` vs fixed date) on indefinite-expiry Vietnamese cards.
3. Android Gradle sync/compile on both `tinyAeroNerOcrBundled=false` (default) and `tinyAeroNerOcrBundled=true` (verify `OptionalModuleApi` compatibility on bundled artifacts).
4. iOS device build (`pod install` + HEIC gallery images + rotated images).
5. LBA integration note: pass raw URI directly from `expo-image-picker` (avoid `src/utils/file/index.ts:611` pre-converting all HEIC images via `Promise.all`).
