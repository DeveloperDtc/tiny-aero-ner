# `@datacomvn/tiny-aero-ner` Example App

Vanilla bare **React Native `0.89.1`** example app located at `packages/react-native/example/` demonstrating the **single unified `@datacomvn/tiny-aero-ner` library**:

- **Text NER C++20** (`parse()`, `516.8 KB` INT8 Track A v2) alongside `Rule v0.5`, `Legacy`, and `So sánh`
- **Built-in `.xlsx` Excel import** (`readPassengersFromXlsx`, pure-TS + `fflate`)
- **Built-in OS-native OCR / QR** (`scanDocument()`, Apple Vision / Android ML Kit unbundled) + pure-TS QR/MRZ parser (`parseIdDocument()`)

## Tabs

- **`Text NER`**: 4 engine modes (`Rule v0.5`, `Neural AI`, `Legacy cũ`, `So sánh`) + **15 presets** (`src/demo/presets.ts`).
- **`Excel`**: Interactive `.xlsx` import presets (`src/demo/sampleXlsx.ts` + `readPassengersFromXlsx` from `@datacomvn/tiny-aero-ner`).
- **`OCR / ID`**: Live status & `scanDocument(uri)` runner (using real device UTC date) plus pure-TS QR/MRZ presets (`CCCD 2021`, `Căn cước 2024 >7 trường`, `TD3` matching / 1-char repair `O→0`, `CMND_NO_LONGER_VALID`).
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
```

Or run `yarn example start` to launch Metro separately.

## Updating the Embedded Model

If you retrain `models/hiersepcnn-v2/model.pnr2`, regenerate `src/model-v2.generated.ts` (keep the `/* eslint-disable prettier/prettier */` header) and rebuild the app.
