# ADR-008: v2 Lean Architecture — Unified Package (Text NER + Excel + OS-Native OCR/QR)

> **Status:** Consensus signed off (`claude-opus-5-6` + `gemini-4-neon`, Round 2), **consolidated into a single package** (`@datacomvn/tiny-aero-ner` in `packages/react-native/` with `example/` inside) per user decision after measuring OCR footprint (`~1.1 KB` gzip JS, `~0 KB` iOS Vision, `~0.46 MB` Android ML Kit unbundled), and hardened with P0/P1/P2 fixes from the dual review (`claude-opus-5-6` + `gemini-4-neon`).
> **Pre-publish gate:** Physical iOS/Android verification on consented real cards (CCCD 2021, Thẻ Căn cước 2024 incl. <14y, VN & intl passports) with `0` silently wrong `accepted` fields.

## 1. Scope & Non-Goals

- **In scope:** Text NER (C++20 `PNR2`), `.xlsx` passenger imports (`fflate`), Vietnamese CCCD chip (2021), Thẻ Căn cước (2024), passports (VN & international), and gallery single/multi-select images — all shipped inside **`@datacomvn/tiny-aero-ner`**.
- **Explicit non-goals (will NOT do):**
  1. Custom ONNX Runtime / TFLite / Hugging Face OCR models, **except the 0.6 MB MRZ line model approved in [ADR-011](05-decision-log-and-escalation-criteria.md)** (which runs in our own C++, without ONNX Runtime) (`viesvtr` is `CC-BY-NC-4.0` non-commercial; `PP-OCRv4`/`docTR`/`asterNet` duplicate OS OCR while adding ~10–43 MB; `vietocr-handwriting` targets handwriting; `phobert-cccd-ner` is 538 MB trained on synthetic data).
  2. `phatdatpq/vietnerm-cccd-dataset`: audited train split has only `85/1,774` valid 12-digit province codes, `0` rows matching province + gender/century + birth year simultaneously, and `0` CMND rows.
  3. Feeding raw ID OCR text into `model.pnr2` (`v3.1` produced 9 phantom passengers, including `DOC LAP TU DO HANH PHUC` as `accepted`).
  4. Training a new `.pnr2` branch for legacy 9-digit CMND (expired **2025-01-01** under Luật Căn cước 2023, Điều 46; returns `CMND_NO_LONGER_VALID`).
  5. Zalo/email screenshot OCR, handwriting, PDF, live camera frame processors, NFC, eKYC liveness, `.xls` (BIFF8), or reading untrusted uploads with `xlsx@0.18.5`.
  6. Copying `id-scanner` JS parsers (confirmed P0 bugs on names containing `Nam`/`Nữ`, `.filter(Boolean)` QR slot shift, missing TD1, missing ICAO check digits, Android EXIF skip).

## 2. Final Decisions

| Area | Decision | Key Reason |
|---|---|---|
| **Packaging** | **Single package `@datacomvn/tiny-aero-ner`** (`packages/react-native/` + `example/` workspace inside); exports Text NER, `.xlsx` Excel, OS-native OCR/QR, and `/id-doc` pure-TS parser together (no `/excel` subpath, no separate OCR package) | Unbundled OCR adds only `~1.1 KB` gzip JS, `~0 KB` iOS, `~0.46 MB` Android; single install and single `nitrogen` lifecycle eliminates version skew |
| **Android ML Kit** | Unbundled Play Services only (`~0.26 MB` OCR + `~0.2 MB` QR, no bundled ML Kit models); `consumer-rules.pro` keeps `HybridTinyAeroNerOcr`; no empty `DEPENDENCIES` `<meta-data>` in library manifest | Tiny APK for GMS devices; avoids host manifest merger conflicts and bundled compile divergence; distinguishes `PLAY_SERVICES_UNAVAILABLE` vs `MODEL_NOT_READY`; bounded `Tasks.await` timeouts |
| **Image Decoding** | iOS: single-pass `CGImageSourceCreateThumbnailAtIndex` + `autoreleasepool` + safe `file://` URL fallback (`#`/`?`/Unicode) + `isFinite` guard + **row-grouped vertical sort** + **QR-only 3× upscale fallback (cap `3072 px`) for `320–1799 px` photos**. Android: single combined rotation+scale `Matrix` (fixed EXIF 5/7) + concurrent tasks + **atomic ref-counted bitmap recycling** + **row-grouped vertical sort** + **matching QR-only 3× upscale fallback** | Avoids Swift `SIGILL` traps, iOS 15–16 URI failures, Android 24/48 MP triple-bitmap OOM, TimSort non-transitive crashes, post-timeout bitmap recycling, and dense CCCD QR misses on `960–1300 px` images (failure reproduced on iPhone 12 mini; 3× fix benchmarked on macOS Vision, pending re-test on iOS/Android hardware) |
| **Document Flattening (ADR-011)** | Only when pass 1 finds no QR. iOS: `VNDetectDocumentSegmentationRequest` + `CIPerspectiveCorrection`, then QR + text again. Android: ML Kit has no document finder for existing photos, so the text-line angle gives rotation + crop + enlarge (no perspective correction); `openDocumentScanner()` opens Google's scan screen for new photos | Straightens photos with OS kits only; a readable QR still ends the work after pass 1 |
| **MRZ Line Model (ADR-011)** | `MrzReader` (C++20, INT8 FastMRZ weights, `assets/mrz_ocr.bin`) re-reads rows that look like an MRZ; TypeScript parses every reading and keeps the best one | OS OCR is not trained on OCR-B and often misreads `<`; the model never decides `accepted` |
| **QR Parser** | Positional `|` split (no `.filter(Boolean)`), accepts `>= 7` fields, ignores/never leaks fields `7+`; century/gender digits `0–9` all validated | Căn cước 2024 (Thông tư 16/2024) may include >7 fields; rejects corrupt century digits `4–9` |
| **MRZ Parser** | ICAO 9303 TD1 (`VNM` 12-digit CCCD only; non-`VNM` TD1 → `UNSUPPORTED_DOCUMENT_TYPE`; tolerates split adjacent fragments, `<+` filler drift on lines 1–3, and `1DVNM`/`LDVNM` prefix repair always `review`) & TD3; max 1-char repair always `review`; **cross-check printed name (single-line or split Surname/Given) AND printed TD3 document number**; reject malformed `<<` names & unverified sex; never accept failed/repaired MRZ expiry over QR; prefix-aware `dedupeIdDocumentResults` | Closes ALL mod-10 blind spots (`G↔6`, `1↔L`, etc.), cuts TD1 misses by ~85% on 200k-card fuzz test (`0` wrong `accepted`), and preserves per-field trust status across front+back merges |
| **Printed-Text Fallback** | Pure-TS (`src/id-doc/printed.ts`): triggers ONLY when QR & MRZ both fail (excludes CMND, driving licences, passports); extracts front fields + back `issueDate`/`issuePlace` (`Bộ Công an` / `Cục Cảnh sát QLHC về TTXH`); **always returns `status: 'review'` (`PRINTED_TEXT_FALLBACK`)**. When enriching a verified QR/MRZ card, optional printed fields (`placeOfOrigin`, `issuePlace`, printed `issueDate`/`expiryDate`) **always keep field-level `status: 'review'`** while QR/MRZ identity fields remain `accepted`; unkeyed back metadata merges ONLY for strict 2-photo batches (`1 CCCD + 1 back, 0 rejected`). `scanDocument()` retries at `3200 px` even when `2048 px` fell back to `ocr-text` and keeps the higher-ranked result | Handles covered/blurry QR & real-world back-side photos without risking silent wrong `accepted` fields or cross-card contamination |
| **Excel Reader** | Pure-TS + `fflate` (`1900`/`1904` serial dates, zip-bomb guards, contact denylist, split-name join) exported directly from `@datacomvn/tiny-aero-ner` | ~8 KB vs `xlsx@0.18.5` CVEs; OTA-safe; 500 rows parsed in ~12 ms |

## 3. Open Items to Verify on Real Hardware/Cards

1. Exact QR field ordering beyond field `[7]` on Thẻ Căn cước 2024 (including under-14 cards).
2. MRZ expiry representation (`<<<<<<` vs `999999` vs `991231`) on indefinite-expiry Vietnamese cards.
3. Android Gradle Debug + **Release (R8/minified)** builds (unbundled Play Services), plus devices without Google Play Services (`PLAY_SERVICES_UNAVAILABLE`).
4. iOS device build (`pod install` + HEIC + all 8 EXIF orientations + filenames with spaces/Vietnamese/`#`, on iOS 15/16 if supported and current iOS).
5. ~~Join MRZ fragments on the same row in native code (Opus 5.6 P1-1).~~ Done in `MrzReader` (ADR-011) for rows sent to the MRZ model.
6. LBA integration note: pass raw URI directly from `expo-image-picker` (avoid `src/utils/file/index.ts:611` pre-converting all HEIC images via `Promise.all`).
7. Document flattening and the MRZ model on real phones and consented real cards; so far only simulated images on macOS Vision were measured.
