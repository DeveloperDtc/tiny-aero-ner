> [!WARNING]
> **Tài liệu lưu trữ lịch sử (`v0.1.0`, pre-phantom scoring).** Số liệu trong file này được đo **trước commit `3cfc7bf`** khi `scripts/evaluate.ts` chưa cộng phạt khách ảo (`Ph`) vào `FAR`. Không trộn lẫn với số liệu `v0.4` hiện hành tại [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md).

# PassengerNER — Benchmark Results (Frozen v0.1.0)

> **Important:** All scores below are **synthetic / agent-authored benchmarks**, NOT production accuracy on real consented customer pastes. No source files were tuned after opening `data/sealed.jsonl`.

## 1. Test Integrity & Artifacts

- **Frozen sealed set:** `data/sealed.jsonl` (300 messages, 419 passengers, 25 messages × 12 slices, `source: "agent"`, independently authored without reading `src/`, `scripts/`, or `data/dev.jsonl`).
- **SHA-256:** `4edbaa04b8555867ad8ee936e5b5c19a24a8612a754362ea195ac22418d22b21`
- **Model binary (`src/crf/weights.generated.ts`):** `436` non-zero int8 state features + 9×9 transitions = **2,956 bytes (2.9 KB raw)**, `3,944` base64 chars (`4.1 KB` TS file).
- **TS vs Python int8 CRF tag agreement:** **`99.624%` (2,917 / 2,928 tokens)** across 100 unseen test vectors.
- **Native binary delta:** **0 KB** (100% pure TypeScript, RevoPush OTA compatible).
- **Hermes compilation (`hermesc` from LBA app, read-only):** **17 / 17 JS modules compiled with 0 errors**.

## 2. Headline Results — One-Shot Sealed Evaluation (`300 msgs / 419 pax`)

| Engine | PEM | DEM | Count Acc | Coverage | FAR (wrong accepted / accepted) | Hallucinations |
|---|---:|---:|---:|---:|---:|---:|
| **`legacy`** (frozen LBA regex) | `10.02%` | `40.43%` | `73.00%` | `63.16%` | `32.10%` (443 / 1,380) | `14` |
| **`hybrid`** (pure TS rules + dual-dir accumulator) | `50.12%` | `79.33%` | `82.67%` | `78.17%` | `6.85%` (117 / 1,708) | `0` |
| **`hybrid+crf`** (+ 2.9 KB int8 9-tag CRF) | **`53.70%`** | **`88.15%`** | **`92.33%`** | **`82.52%`** | **`3.66%` (66 / 1,803)** | `0` |

### Paired Bootstrap (`hybrid+crf - hybrid`, 2,000 message-clustered resamples)

- **PEM diff:** `+3.58 pp` (`95% CI: [-0.72, +8.62]`)
- **Coverage diff:** `+4.35 pp` (`95% CI: [+1.62, +7.09]`)
- **FAR diff:** **`-3.19 pp`** (wrong accepted fields cut from 117 → 66, nearly **−47% relative**)

### Pre-Registered Gate Verdict

- **Rule:** Ship CRF by default iff `FAR diff <= 0` AND (`PEM diff >= +2 pp` with `CI lower > 0` OR `Cov diff >= +5 pp` with `CI lower > 0`).
- **Outcome:** **`STOP AT HYBRID` (default `useCrf = false`)** — `PEM CI` lower bound slightly crossed zero (`-0.72 pp`) and `Cov diff` (`+4.35 pp`) was just below `+5.00 pp`, even though `hybrid+crf` improved **every** aggregate metric on `sealed.jsonl` (cutting FAR from 6.85% to 3.66%, lifting Count Accuracy +9.66 pp and DEM +8.82 pp).
- Note: Do **not** re-tune against `data/sealed.jsonl`. Any v0.2 iteration must be evaluated on a **new** sealed set (`sealed_v2.jsonl`) and ideally **real anonymized consented booking pastes**.

## 3. Per-Slice Breakdown on `data/sealed.jsonl`

| Slice | Pax | Hybrid PEM | Hybrid+CRF PEM | Hybrid DEM | Hybrid+CRF DEM | Hybrid Cov | Hybrid+CRF Cov | Hybrid FAR | Hybrid+CRF FAR |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `adversarial` | 21 | 19.0% | **23.8%** | 88.9% | 88.9% | 74.1% | 75.9% | 2.3% | 3.4% |
| `bug_regression` | 25 | 68.0% | 68.0% | 84.0% | **88.0%** | 93.2% | **96.6%** | 2.2% | 2.8% |
| `column_paste` | 66 | 12.1% | 12.1% | 93.3% | 93.3% | 32.7% | 32.7% | 6.8% | 6.8% |
| `family_age` | 38 | **76.3%** | 68.4% | 90.0% | 90.0% | 88.2% | 87.7% | 1.8% | 3.7% |
| `foreign_name` | 26 | **96.2%** | 88.5% | 100.0% | 100.0% | 98.7% | 98.7% | **0.0%** | 1.3% |
| `gds_excel` | 45 | 26.7% | 24.4% | 64.5% | **77.4%** | 75.0% | 75.9% | 19.9% | **11.0%** |
| `legacy` | 28 | 75.0% | 75.0% | 83.3% | 83.3% | 92.4% | 92.4% | **0.0%** | **0.0%** |
| `multiline_multi` | 59 | 54.2% | **81.4%** | 72.2% | **96.3%** | 89.3% | **95.6%** | 18.5% | **1.5%** |
| `multiline_single` | 25 | 56.0% | **68.0%** | 77.3% | **95.5%** | 76.4% | **93.1%** | **0.0%** | 3.0% |
| `punctuation_reorder` | 26 | 76.9% | 76.9% | 92.3% | **96.2%** | 90.4% | **94.2%** | 0.7% | 1.4% |
| `typo_partial` | 25 | **64.0%** | 52.0% | **78.9%** | 68.4% | **84.4%** | 77.9% | **0.0%** | 3.2% |
| `zalo_prose` | 35 | 34.3% | **45.7%** | 50.0% | **73.5%** | 57.5% | **78.7%** | 10.9% | **8.0%** |

## 4. Reference Dev & Synthetic Unseen Benchmarks

| Split | Engine | PEM | DEM | Count Acc | Coverage | FAR | Hall |
|---|---|---:|---:|---:|---:|---:|---:|
| `dev.jsonl` (36 msgs / 45 pax) | `legacy` | 17.78% | 46.43% | 77.78% | 74.78% | 34.88% | 0 |
| `dev.jsonl` (36 msgs / 45 pax) | `hybrid` | **100.00%** | **100.00%** | **100.00%** | **95.65%** | **0.00%** | 0 |
| `dev.jsonl` (36 msgs / 45 pax) | `hybrid+crf` | 97.78% | 100.00% | 100.00% | 95.65% | 0.45% | 0 |
| `test_unseen.jsonl` (2,000 msgs / 3,450 pax) | `legacy` | 0.00% | 46.37% | 49.15% | 61.43% | 58.38% | 73 |
| `test_unseen.jsonl` (2,000 msgs / 3,450 pax) | `hybrid` | **65.83%** | 91.67% | **97.45%** | **91.04%** | **0.49%** | 0 |
| `test_unseen.jsonl` (2,000 msgs / 3,450 pax) | `hybrid+crf` | 59.80% | **92.05%** | 92.45% | 89.80% | 2.75% | 0 |

## 5. Latency Benchmark (Apple M2, 10-Passenger Batch)

| Mode | Engine | p50 (10 pax) | p95 (10 pax) | p95 / passenger |
|---|---|---:|---:|---:|
| Node v24.12 JIT | `hybrid` | `0.24 ms` | `0.33 ms` | **`0.03 ms`** |
| Node v24.12 JIT | `hybrid+crf` | `1.43 ms` | `1.75 ms` | **`0.18 ms`** |
| `node --jitless` (Hermes proxy) | `hybrid` | `1.07 ms` | `1.14 ms` | **`0.11 ms`** |
| `node --jitless` (Hermes proxy) | `hybrid+crf` | `9.52 ms` | `10.24 ms` | **`1.02 ms`** |

Device latency on low-end Android Hermes release builds remains unverified until integration testing.

## 6. Key Findings & Recommended Next Steps (v0.2)

1. **Both `hybrid` and `hybrid+crf` crush `legacy`** on every single metric (PEM **5×** higher, FAR **5×–9×** lower, hallucinations `14 → 0`, Count Acc `73% → 92.3%`).
2. **Where the 2.9 KB CRF shines massively:** Unstructured `multiline_multi` (**+27.2 pp PEM**, FAR `18.5% → 1.5%`), `zalo_prose` (**+11.4 pp PEM**, DEM `50% → 73.5%`), and `multiline_single` (**+12.0 pp PEM**, DEM `77.3% → 95.5%`) — proving that a tiny 2.9 KB pure-TS CRF beats pure rules dramatically on noisy multi-line/prose layouts where static header/stopword lists miss words.
3. **Why overall `hybrid` hasn't hit ≥ 90% PEM yet:** Independent `sealed.jsonl` surfaced real weaknesses in `column_paste` (`12.1%`), `gds_excel` (`26.7%`), `adversarial` (`19%–24%`), and `zalo_prose` (`34%–46%`).
4. **Before shipping or escalating to neural:**
   - Supply **200–500 anonymized real agent pastes** (highest-ROI step identified by both architects).
   - Add a **dedicated deterministic GDS / Excel parser** and strengthen `segment.ts` (consider DP segmenter fallback since `column_paste` & `gds_excel` dragged overall PEM down).
   - Expand training data for `typo_partial`, `foreign_name`, and `zalo_prose` **without** touching `sealed.jsonl`; validate v0.2 on a fresh `sealed_v2.jsonl`.
   - Fix the 6 app-side integration bugs documented in [`docs/app-integration-notes.md`](../app-integration-notes.md).
