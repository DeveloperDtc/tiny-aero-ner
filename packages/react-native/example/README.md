# `@datacomvn/tiny-aero-ner` Example App

Vanilla bare **React Native `0.89.1`** example app demonstrating end-to-end **Track A v2 (`516.8 KB` INT8)** passenger extraction through the **C++20 Nitro Module (`TinyAeroNer`)** — alongside `Rule v0.5`, `Legacy`, and a side-by-side comparison view.

## Features

- **4 Engine Modes:** `So sánh` (side-by-side), `Neural AI` (Nitro C++20 `parse()`), `Rule v0.5` (`0 KB`), and `Legacy`.
- **Lazy model loading:** The `516.8 KB` `v2` binary (`src/model-v2.generated.ts`) is loaded into C++ memory once on first neural use; falls back cleanly to `PureTS` if native bindings are missing.
- **15 Presets** (`src/demo/presets.ts`): Zalo chats, multi-message pastes, mixed chat + TSV table + GDS/SSR, Vietnamese role-word names, ethnic minority names, foreign names, column pastes, and ambiguity/review cases.
- **AI & Metrics Tab** (`AiInfoTab`): summarizes Track A v2 benchmarks, 4-head parity, latency, and honest synthetic-data caveats.

## Run Locally

From `packages/react-native/`:

```sh
yarn install

# iOS (CocoaPods)
yarn example bundle-install
yarn example pod
yarn example ios

# Android
yarn example android
```

Or run `yarn example start` to start Metro separately.

## Updating the Embedded Model

If you retrain `models/hiersepcnn-v2/model.pnr2`, regenerate `src/model-v2.generated.ts` (keep the `/* eslint-disable prettier/prettier */` header) and rebuild the app.
