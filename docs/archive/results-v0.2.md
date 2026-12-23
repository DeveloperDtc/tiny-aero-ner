> [!WARNING]
> **Tài liệu lưu trữ lịch sử (`v0.2`, pre-phantom scoring).** Số liệu trong file này được đo **trước commit `3cfc7bf`** khi `scripts/evaluate.ts` chưa cộng phạt khách ảo (`Ph`) vào `FAR`. Không trộn lẫn với số liệu `v0.4` hiện hành tại [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md).

# PassengerNER v0.2 — Benchmark Results (Frozen)

> **Important:** All scores are **synthetic / agent-authored benchmarks**, NOT production accuracy on real consented customer pastes. Neither `data/sealed.jsonl` nor `data/sealed_v2.jsonl` was opened or tuned against during v0.2 development.

## 1. Test Integrity & Artifacts

- **New independent test set:** `data/sealed_v2.jsonl` (300 messages, 450 passengers, 25 messages × 12 slices, 11 zero-pax adversarial messages, `source: "agent"`, independently authored without reading `src/`, `scripts/`, or v0.1 files).
- **SHA-256 (`sealed_v2.jsonl`):** `8fcd1d754c03cb28f2ff8c6e80522d9e87a2bbe4682f3f94d196b247b89f0f64`
- **Historical comparison set (`sealed.jsonl` v1, comparison only):** `4edbaa04b8555867ad8ee936e5b5c19a24a8612a754362ea195ac22418d22b21`
- **v0.2 CRF binary (`src/crf/weights.generated.ts`):** `6,396` non-zero int8 entries, **38,716 bytes (37.8 KB raw)**, selected via 3-fold Leave-Template-Family-Out CV (`93.98%` Name F1 across 16 train families; `c1=0.0, c2=0.3, minfreq=3`, `possible_transitions=True`).
- **TS vs Python int8 CRF tag agreement:** **`99.801%` (3,514 / 3,521 tokens)** across 100 unseen test vectors.
- **Native binary delta:** **0 KB** (100% pure TypeScript, Expo Go & RevoPush OTA compatible).
- **Hermes compilation (`hermesc`):** **19 / 19 JS modules compiled with 0 errors**.

## 2. Official One-Shot `data/sealed_v2.jsonl` Results (`300 msgs / 450 pax`)

| Engine | PEM | ValPEM | DEM | Count Acc | Coverage | FAR | Hall | Swaps | No-JIT p95/pax | Size |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`legacy`** (LBA baseline) | `2.22%` | `2.89%` | `34.76%` | `62.67%` | `61.18%` | `45.37%` (642/1415) | `25` | `72` | — | 0 KB |
| **`v0.2 hybrid`** (default) | **`59.78%`** | **`74.00%`** | **`82.32%`** | **`80.00%`** | **`80.20%`** | **`5.98%`** (111/1855) | **`0`** | `26` | **`0.13 ms`** | **0 KB** |
| **`v0.2 hybrid+crf`** (`37.8 KB`) | `56.67%` | `70.67%` | `82.32%` | `80.00%` | `80.24%` | `7.00%` (130/1856) | **`0`** | `26` | `1.31 ms` | `37.8 KB` |

### Paired Bootstrap on `sealed_v2.jsonl` (`hybrid+crf - hybrid`, 2,000 resamples)

- **PEM diff:** `-3.11 pp` (`95% CI: [-5.08, -1.45]`)
- **Coverage diff:** `+0.04 pp` (`95% CI: [0.00, +0.14]`)
- **FAR diff:** `+1.02 pp`
- **Gate Verdict:** **`STOP AT HYBRID` (`useCrf: false` default).** Do NOT ship ExecuTorch or force-enable the synthetic-trained CRF.

## 3. Per-Slice Breakdown on `data/sealed_v2.jsonl`

| Slice | Pax | Hybrid PEM | Hybrid+CRF PEM | Hybrid DEM | Hybrid Cov | Hybrid FAR | Hybrid+CRF FAR |
|---|---:|---:|---:|---:|---:|---:|---:|
| `adversarial` | 14 | **50.0%** | 50.0% | 88.9% | 72.1% | 8.2% | 8.2% |
| `bug_regression` | 25 | **84.0%** | 76.0% | **100.0%** | 98.5% | 2.3% | 3.8% |
| `column_paste` | 61 | **34.4%** | 34.4% | 86.5% | 44.2% | **0.0%** | **0.0%** |
| `family_age` | 63 | **71.4%** | 61.9% | 86.7% | 95.6% | 10.4% | 12.5% |
| `foreign_name` | 26 | **92.3%** | 92.3% | 92.3% | 92.3% | **0.0%** | **0.0%** |
| `gds_excel` | 51 | **56.9%** | 56.9% | 80.6% | 85.3% | 6.1% | 6.1% |
| `legacy` | 25 | **80.0%** | 76.0% | **100.0%** | 95.0% | **0.0%** | 1.5% |
| `multiline_multi` | 66 | **71.2%** | 68.2% | 87.5% | 90.4% | 6.0% | 6.9% |
| `multiline_single` | 25 | **68.0%** | 68.0% | 69.6% | 73.1% | 1.9% | 3.7% |
| `punctuation_reorder` | 25 | **72.0%** | 64.0% | 82.6% | 82.9% | 1.7% | 4.1% |
| `typo_partial` | 25 | 36.0% | **44.0%** | 90.0% | 75.8% | 4.1% | **2.1%** |
| `zalo_prose` | 44 | **25.0%** | 18.2% | 41.2% | 58.8% | 24.3% | 26.4% |

## 4. Historical Comparison (`v0.1` vs `v0.2` — comparison only)

| Split | Engine | PEM | ValPEM | DEM | Count Acc | Coverage | FAR | Hall | Swaps |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `test_unseen` (2,400 msgs / 4,168 pax) | `legacy` | 0.00% | 0.00% | 8.02% | 27.79% | 50.93% | 74.90% | 115 | 851 |
| `test_unseen` (2,400 msgs / 4,168 pax) | `v0.2 hybrid` | 84.12% | 84.12% | 99.36% | 98.67% | 97.19% | **1.52%** | 0 | 6 |
| `test_unseen` (2,400 msgs / 4,168 pax) | `v0.2 hybrid+crf` | **85.10%** | **85.10%** | **99.40%** | **98.71%** | **97.73%** | 1.75% | 0 | 6 |
| `sealed.jsonl` v1 (300 msgs / 419 pax) | `v0.1 hybrid` | 50.12% | — | 79.33% | 82.67% | 78.17% | 6.85% | 0 | — |
| `sealed.jsonl` v1 (300 msgs / 419 pax) | `v0.2 hybrid` | **51.31%** | **83.05%** | **81.76%** | **86.33%** | **78.67%** | **5.35%** | 0 | 24 |
| `sealed.jsonl` v1 (300 msgs / 419 pax) | `v0.2 hybrid+crf` | 50.84% | 82.34% | 81.76% | 86.33% | 78.67% | 5.47% | 0 | 24 |
| `dev.jsonl` (36 msgs / 45 pax) | `v0.2 hybrid` | 95.56% | **100.00%** | **100.00%** | **100.00%** | 94.78% | **0.00%** | 0 | 0 |

## 5. Key Engineering Takeaways

1. **Deterministic upgrades paid off enormously:** `v0.2 hybrid` beat `legacy` by **+57.56 pp PEM** (`2.22% → 59.78%`), **+71.11 pp ValPEM** (`2.89% → 74.00%`), eliminated hallucinations (`25 → 0`), cut FAR **7.6×** (`45.37% → 5.98%`), hit **`0.0% FAR`** on `foreign_name`, `column_paste`, and `legacy`, and **`100.0% DEM`** on `bug_regression` and `legacy` — all in **0.13 ms/pax** (`node --jitless`) with **0 KB native binary overhead**.
2. **Why bigger synthetic CRF slightly *hurt* `sealed_v2`:** The 37.8 KB CRF improved synthetic `test_unseen` (`84.12% → 85.10%`, `95% CI: [+0.48, +1.55]`) and `typo_partial` (`36% → 44%`, FAR `4.1% → 2.1%`), **yet overfit the 16 synthetic templates** enough to drop `sealed_v2` PEM by `-3.11 pp`! This proves **real-world data diversity — not model size or ExecuTorch — is now the #1 bottleneck.**
3. **Why ExecuTorch / native neural is NOT recommended yet:** Jumping to ExecuTorch right now would add megabytes of native runtime, break Expo Go and OTA updates, and still train on synthetic data lacking real Vietnamese chat distribution (specifically `zalo_prose` at `25.0%` PEM / `24.3%` FAR).
4. **Next highest-ROI step:** Collect **200–500 anonymized, consented real agent Zalo/Messenger pastes** (especially conversational multi-passenger messages!). Only then run the offline `CharCNN-BiGRU-CRF` (~41–145K params) bake-off — and if it wins on *real* data, ship a tiny custom C++/Nitro kernel or ExecuTorch `.pte` dev build.
