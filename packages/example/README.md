# `@datacomvn/tiny-aero-ner` Example App

Standalone bare **React Native `0.89.1`** example app located at `packages/example/` demonstrating **both** sibling packages side by side:

1. **`@datacomvn/tiny-aero-ner`** (`packages/react-native/`) — Text NER (**Track A v2**, `516.8 KB` INT8 via Nitro C++20 `parse()`) **and** built-in pure-TS `.xlsx` Excel import (`readPassengersFromXlsx`, no `/excel` subpath).
2. **`@datacomvn/tiny-aero-ner-ocr`** (`packages/ocr/`) — Optional OS-native OCR/QR companion (Apple Vision / Android ML Kit unbundled) paired with pure-TS `@datacomvn/tiny-aero-ner/id-doc`.

## Tabs

- **`Text NER`**: 4 engine modes (`Rule v0.5`, `Neural AI`, `Legacy cũ`, `So sánh`) + **15 presets** (`src/demo/presets.ts`).
- **`Excel`**: Interactive `.xlsx` import presets (`src/demo/sampleXlsx.ts` + `readPassengersFromXlsx` imported directly from `@datacomvn/tiny-aero-ner`) covering `sharedStrings`, serial dates, contact-column denylisting, zero-stripped Trà Vinh CCCD `084…`, split `First/Last Name`, and `needs_mapping` override.
- **`OCR / ID`**: Live status & `scanDocument(uri)` runner for `@datacomvn/tiny-aero-ner-ocr` plus pure-TS QR/MRZ presets (`CCCD 2021`, `Căn cước 2024 >7 trường`, `TD3` matching / 1-char repair `O→0`, `CMND_NO_LONGER_VALID`).
- **`Số liệu`**: Track A v2 benchmarks, 4-head parity, latency, package split overview, and synthetic-data caveats.

## Run Locally

From `packages/example/`:

```sh
# Make sure sibling packages are built first:
#   cd ../react-native && yarn prepare
#   cd ../ocr && npx tsc -p tsconfig.build.json

# iOS (CocoaPods — re-run after moving from packages/react-native/example)
bundle exec pod install --project-directory=ios
yarn ios

# Android
yarn android
```

Or run `yarn start` to launch Metro separately. `metro.config.js` and `react-native.config.js` automatically resolve both `../react-native` and `../ocr`.

## Updating the Embedded Model

If you retrain `models/hiersepcnn-v2/model.pnr2`, regenerate `src/model-v2.generated.ts` (keep the `/* eslint-disable prettier/prettier */` header) and rebuild the app.
