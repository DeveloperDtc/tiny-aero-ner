# PassengerNER

Ultra-tiny, offline, zero-API-cost quick-input passenger extraction research & prototype workspace for the LBA React Native airline booking app.

Architected via **2-round joint research & cross-review** between **`claude-opus-5-6`** and **`gemini-4-neon`**.

## Highlights

- **Pure TypeScript runtime (0 KB native binary delta):** 100% compatible with `@revopush/react-native-code-push` OTA updates and Hermes (all 17 modules compile cleanly via `hermesc`).
- **Compact 9-tag sparse int8 linear-chain CRF:** `2,956 bytes` (**2.9 KB** raw, sorted `uint32` FNV-1a + `uint8` label + `int8` weight), `99.624%` tag parity with `python-crfsuite`.
- **Single-source-of-truth feature bridge:** TypeScript (`src/crf/features.ts`) extracts features for both Python training and mobile inference — **0% train/serve skew**.
- **Safety-first contract:** `FieldResult<T>` distinguishes `accepted`, `review`, and `missing`; `data` exposes only `accepted` fields (zero silent autofill of ambiguous passports, CCCD mismatches, column pastes, or age conflicts).
- **Zero hallucinations:** Extractive span-based architecture with exact raw UTF-16 offsets and strict UTC date validation.

## Quick Results (Independent 300-msg / 419-pax Sealed Set)

| Engine | PEM | DEM | Count Acc | Coverage | FAR | Hallucinations | No-JIT p95/pax | Size |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` (LBA baseline) | `10.02%` | `40.43%` | `73.00%` | `63.16%` | `32.10%` | `14` | — | 0 KB |
| `hybrid` (default shipped) | `50.12%` | `79.33%` | `82.67%` | `78.17%` | `6.85%` | `0` | `0.11 ms` | 0 KB |
| `hybrid+crf` (optional flag) | `53.70%` | `88.15%` | `92.33%` | `82.52%` | `3.66%` | `0` | `1.02 ms` | `2.9 KB` |

See full per-slice tables, paired bootstrap CIs, and gate verdict in [`docs/results.md`](docs/results.md).

## Commands

```bash
npm run typecheck                             # tsc --noEmit (strict, erasableSyntaxOnly)
TZ=UTC npm test && TZ=America/New_York npm test  # Regression + CRF parity tests
npm run gen -- --seed 42 --n 20000            # Generate anti-leakage synthetic dataset
npm run features                              # Export TS single-source-of-truth features
uv --directory training run python train.py   # Train L1/L2 CRF (python-crfsuite 0.9.12)
uv --directory training run python export.py  # Pack sorted uint32/int8 binary -> weights.generated.ts
npm run eval -- --set dev --compare --slices  # Dev evaluation
npm run eval -- --set sealed --compare --slices  # One-shot sealed evaluation
npm run bench                                 # Latency benchmark (Node JIT)
bash scripts/check-hermes.sh                  # Transpile & compile with LBA's hermesc
```

## Demo App (Expo SDK 58 — Isolated from LBA)

An interactive Expo demo app lives in [`demo/`](demo/) so non-AI stakeholders can test presets or paste real messages and compare `Legacy`, `Hybrid`, and `Hybrid + CRF (2.9 KB)` side-by-side (including real on-device Hermes latency and an honest `react-native-executorch` explainer tab).

```bash
cd demo
npx expo start --ios   # or: npx expo start (scan QR with Expo Go)
```

## Documentation

- [`docs/results.md`](docs/results.md) — Sealed benchmark results, CIs, latency, and next steps
- [`docs/wsp-feasibility.md`](docs/wsp-feasibility.md) — Technical verdict on Weight-Space Programming, Chotu-TTS, and ONNX Runtime
- [`docs/app-integration-notes.md`](docs/app-integration-notes.md) — App-side bugs discovered in LBA repo (kept untouched)
