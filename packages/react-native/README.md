# `@datacomvn/tiny-aero-ner`

Offline AI passenger extraction library for Vietnamese airline apps (chat, multi-message pastes, Excel, and future batch CCCD/passport OCR) — **pure-TS + Nitro C++**.

## Dual-Runtime, Single-Binary (`PNR2`) Architecture

Both runtimes consume the **exact same `model.pnr2` (~132.7 KB INT8)** binary artifact (`ArrayBuffer`):

| Runner | Target Environments | Execution Path |
| --- | --- | --- |
| `NitroRunner` | React Native production (iOS & Android) | Shared C++20 Nitro HybridObject (`TinyAeroNer`) directly over JSI |
| `PureTsRunner` | Expo Go, Web, Node, RevoPush JS-only OTA | Pure TypeScript mathematical mirror |

```ts
import { createNerRunner } from '@datacomvn/tiny-aero-ner';

const runner = createNerRunner(); // NitroRunner on RN native, PureTsRunner on Expo Go / Web / Node
runner.loadModel(pnr2ArrayBuffer);

const info = runner.getEngineInfo();
const result = runner.infer({
  text: '1. NGUYEN VAN A 01/02/1990',
  source: 'chat',
});
```

## Development Scripts

```sh
yarn install
yarn nitrogen    # Regenerate Nitro C++ specs & iOS/Android autolinking
yarn typecheck   # Strict TypeScript check
yarn lint        # ESLint + Prettier check
yarn prepare     # Run react-native-builder-bob (nitrogen + ESM module + .d.ts)
```

## Private Registry Notes (GitHub Packages)

`package.json` configures `"publishConfig": { "registry": "https://npm.pkg.github.com" }` for private `@datacomvn` distribution. Configure authentication in your local/CI `~/.npmrc` (never commit tokens to the repository).

## Roadmap (Post-Iter 5)

1. Freeze `models/hiersepcnn-v1/model.pnr2` (~132.7 KB INT8) after Iter 5 training completes.
2. Port the ~300-line C++20 `PNR2` `HierSepCNN_CRF` kernel into `cpp/HybridTinyAeroNer.cpp` (replacing the current `inferJson` stub).
3. Wire the monorepo's pure-TS `src/neural/` engine into `PureTsRunner` as the default `PureTsKernel`.
