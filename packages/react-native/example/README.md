# `@datacomvn/tiny-aero-ner` Example App

Vanilla bare **React Native `0.89.1`** example app located at `packages/react-native/example/` demonstrating the **single unified `@datacomvn/tiny-aero-ner` library**:

- **Text NER C++20** (`parse()`, `516.8 KB` INT8 Track A v2) alongside `Rule v0.5`, `Legacy`, and `So sánh`
- **Built-in `.xlsx` Excel import** (`readPassengersFromXlsx`, pure-TS + `fflate`)
- **Built-in OS-native OCR / QR** (`scanDocument()`, Apple Vision / Android ML Kit unbundled, document straightening, MRZ line model) + pure-TS QR/MRZ parser (`parseIdDocument()`)

## Tabs

- **`Text NER`**: 4 engine modes (`Rule v0.5`, `Neural AI`, `Legacy cũ`, `So sánh`) + **15 presets** (`src/demo/presets.ts`).
- **`Excel`**: Pick real `.xlsx` files from device (`@react-native-documents/picker` → `readPassengersFromXlsx`) or test 5 interactive `.xlsx` presets (`src/demo/sampleXlsx.ts`), including manual column mapping on `needs_mapping`.
- **`OCR / ID`**: Live status with refresh (`getOcrStatus(true)`), **multi-photo gallery picker** (`react-native-image-picker` with `assetRepresentationMode: 'current'` → `scanDocuments()` auto-dedupe), **camera capture** (`scanDocument()`), **Google's scan screen on Android** (`openDocumentScanner()`), manual URI input, field-level `(review)` badges for printed OCR enrichments (`Ngày cấp`, `Nơi cấp`, `HSD`, `Quê quán`), plus 5 pure-TS QR/MRZ presets (`CCCD 2021`, `Căn cước 2024 >7 trường`, `TD3` matching / 1-char repair `O→0`, `CMND_NO_LONGER_VALID`).
- **`Số liệu`**: Track A v2 benchmarks, 4-head parity, latency, unified package overview, and synthetic-data caveats.

## Run Locally

From `packages/react-native/`:

```sh
yarn install
yarn prepare

# iOS (CocoaPods)
yarn example bundle-install
yarn example pod
yarn example ios

# Android
yarn example android
yarn example build:android:release  # APK: android/app/build/outputs/apk/release/app-release.apk
```

> Release APK is signed with `debug.keystore` for quick device testing. Set `enableProguardInReleaseBuilds = true` in `android/app/build.gradle` when verifying R8/minified builds (`consumer-rules.pro`).

Or run `yarn example start` to launch Metro separately.

## Updating the Embedded Model

If you retrain `models/hiersepcnn-v2/model.pnr2`, regenerate `src/model-v2.generated.ts` (keep the `/* eslint-disable prettier/prettier */` header) and rebuild the app.
