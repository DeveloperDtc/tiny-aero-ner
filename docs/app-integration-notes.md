# LBA App Integration Notes (Do Not Edit App Repo Until Approved)

> **Xem thêm:** Hướng dẫn gọi API đầy đủ và ví dụ tích hợp bằng tiếng Việt tại [docs/dev-guide/03-api-and-integration-guide.md](dev-guide/03-api-and-integration-guide.md) và các quyết định kiến trúc tại [docs/research/05-decision-log-and-escalation-criteria.md](research/05-decision-log-and-escalation-criteria.md).

During Round 1 & Round 2 research, `claude-opus-5-6` and `gemini-4-neon` verified several app-side issues **outside** `utils.ts` that must be addressed when integrating PassengerNER into `/Users/datacom/Desktop/datacom/LBA/Code/App`:

1. **Premature accent/case stripping (`quick-input-passenger-info.tsx:55`):**
   - Current code runs `inputValue.current.trim().toLocaleLowerCase().removeAccent()` *before* calling `processString`.
   - This destroys useful cues (e.g., Vietnamese `năm` vs. `nam`, capitalization of foreign/given names, `Nữ` vs. `nu`).
   - **Fix:** Pass raw `inputValue.current` directly to `parsePassengers()` / `processString()`.

2. **Document silently dropped when `type` is missing (`passengers/index.tsx:59`):**
   - Current code checks `if (!!passenger.type && !!passenger.documentCode)`.
   - **Fix:** Check `if (passenger.documentCode && passenger.documentType)`.

3. **`Gender.FEMALE === 0` truthiness trap (`constants.ts:391`):**
   - Never write `if (passenger.gender)` — always check `passenger.gender !== undefined`.

4. **Slot filling ignores passenger `type` (`passengers/index.tsx:40`):**
   - Current code fills form slot `i` with parsed passenger `i`, even if an `INF` or `CHD` was pasted before an `ADT`.
   - **Fix:** Match parsed passengers to booking form slots by `type` (`ADT`/`CHD`/`INF`) first, and warn/report any unmatched or extra passengers instead of silently dropping them.

5. **Stale fields survive re-paste (`passengers/index.tsx:40-90`):**
   - When a new paste omits `documentCode` or has an out-of-range `birthday`, the slot's previous values stay intact.
   - **Fix:** Explicitly clear stale fields on replacement (or let the user confirm in a review UI before applying).

6. **No review UI for ambiguous fields:**
   - The legacy `QuickInputPassengerInfo[]` return shape cannot surface `review` / `alternatives` / `warnings`.
   - **Fix:** Show a confirmation step displaying `needsReview` badges (`BARE_P_PASSPORT_AMBIGUOUS`, `CCCD_DOB_MISMATCH`, `CCCD_GENDER_MISMATCH`, `COLUMN_PASTE_REVIEW`, `PAX_TYPE_AGE_MISMATCH`, `CHD_OR_INF_AMBIGUOUS`, `CMND_NO_LONGER_VALID`, `CCCD_INFERRED_GENDER`, `LOW_CONFIDENCE`) before committing values to the booking form.

7. **OTA compatibility (`@revopush/react-native-code-push 2.6.3`):**
   - Because PassengerNER ships as **pure TypeScript** (0 KB native binary delta), updates ship over RevoPush OTA without requiring App Store / Play Store releases.
   - This holds for the rule-based TypeScript engine (`src/hybrid.ts`) only. `@datacomvn/tiny-aero-ner` (C++ Text NER, OCR, MRZ model) contains native code: adding or upgrading it needs a new store build.

8. **`rxFullName` output constraint (`src/utils/regex/index.ts:32-58`):**
   - Booking form requires ASCII uppercase letters, single spaces, ≥ 2 words (`/^[a-zA-Z]+(?: [a-zA-Z]+)+$/`). PassengerNER normalizes `Đ/đ -> D` and outputs uppercase ASCII matching this rule, while flagging 1-word names as `SINGLE_WORD_NAME`.

9. **Exact `getMaxMinPassengerBirthday` bounds (`src/features/flight/utils.ts:427-452`):**
   - `ADT`: `[flightDate - 108y, flightDate - 12y]`
   - `CHD`: `[flightDate - 12y + 1d, flightDate - 2y]`
   - `INF`: `[flightDate - 2y + 1d, today - 7d]` (upper bound is relative to `today`, **not** `flightDate`).

10. **Always pass explicit `flightDate` from booking context (`src/core.ts`):**
    - When `opts.flightDate` is omitted, `parsePassengers()` falls back to `today` (and from `v0.5` flags `type` as `review` when DOB sits within ±1 year of the 2y/12y boundary).
    - **Fix:** Always pass the selected itinerary's departure date (`YYYY-MM-DD`) in `parsePassengers(raw, { flightDate })`.

11. **`"undefined undefined"` name leak (`quick-input-passenger-info.tsx:73`, Opus 5.6 audit):**
    - When a passenger's name is `review` or `missing`, the adapter omits `fullName`/`surname`/`givenName`.
    - Current LBA code interpolates `${surname} ${givenName}` directly → `"undefined undefined"` → normalized to **`UNDEFINED UNDEFINED`**, which **passes `rxFullName`!**
    - **Fix:** Guard with `if (!passenger.surname || !passenger.givenName)` and skip autofill / show review prompt instead of filling the form.

12. **Use the 0-KB-weights pure Hybrid entry (`src/hybrid.ts`):**
    - Import `parsePassengers` / `processString` from `src/hybrid.ts` (or `src/adapters/lba.ts`, which now routes through `src/core.ts`) so `weights.generated.ts` (`64.1 KB`) is never pulled into the LBA / RevoPush OTA bundle.

13. **Scanning ID photos with `@datacomvn/tiny-aero-ner`:**
    - Pass the raw picker URI to `scanDocument(uri)` / `scanDocuments(uris)`. Do not convert HEIC in JS first.
    - For new photos on Android, try `openDocumentScanner()` and fall back to the app's camera screen when it returns `unavailable` (iOS, or no Google Play Services).
    - Autofill only `accepted` fields. Printed text and a gender taken from the CCCD number stay in `review`.
    - `MODEL_NOT_READY` means Play Services is still downloading the ML Kit models: ask the user to try again later. `PLAY_SERVICES_UNAVAILABLE` means the device cannot scan: keep manual entry available.
    - Before release, test on real phones with real cards. So far only simulated photos were measured (ADR-011).
