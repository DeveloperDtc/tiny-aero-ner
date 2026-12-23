> [!WARNING]
> **Tài liệu lưu trữ lịch sử (`v0.3`, pre-phantom scoring).** Số liệu trong file này được đo **trước commit `3cfc7bf`** khi `scripts/evaluate.ts` chưa cộng phạt khách ảo (`Ph`) vào `FAR`. Không trộn lẫn với số liệu `v0.4` hiện hành tại [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md).

# PassengerNER v0.3 — Realistic Everyday Zalo Benchmark Results

> **Important:** `train_neon.jsonl` (200 msgs) and `test_neon.jsonl` (100 msgs) were authored independently by **`gemini-4-neon`** to resemble everyday Vietnamese Zalo/Messenger/SMS/email flight-booking messages without rare edge-case torture. Zero real customer PII was used. `test_neon.jsonl` was strictly held out from code edits and CRF training.

## 1. Official Independent Realistic Set — `data/realistic/test_neon.jsonl` (`100 msgs / 191 pax`)

- **SHA-256:** `7682cde09eb6782eabbc7ace18831e99265bb62e141c9eefe65cc7e951eebe0a`

| Engine | PEM | ValPEM | DEM | Count Acc | Coverage | FAR | Hall | Swaps |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`legacy`** (LBA cũ) | `0.52%` | `0.52%` | `15.54%` | `29.00%` | `46.87%` | `70.84%` (345/487) | `9` | `104` |
| **`v0.2 hybrid`** (trước) | `41.88%` | `45.03%` | `56.76%` | `38.00%` | `74.49%` | `22.61%` (175/774) | `0` | `64` |
| **`v0.3 hybrid`** | `68.06%` | `76.96%` | `89.19%` | `86.00%` | `89.99%` | `5.45%` (51/935) | `0` | `10` |
| **`v0.3 hybrid+crf` (`47.9 KB`)** | **`68.59%`** | **`78.01%`** | **`89.19%`** | **`86.00%`** | **`89.99%`** | **`4.92%`** (46/935) | `0` | `10` |

### Paired Bootstrap (`v0.3 hybrid+crf - hybrid`, 2,000 resamples)

- **PEM diff:** `+0.52 pp` (`95% CI: [0.00, +1.71]`)
- **FAR diff:** **`-0.53 pp`** (`5.45% → 4.92%`)
- **Key signal:** For the first time on held-out realistic Zalo data, the `47.9 KB` CRF **improved** `PEM`, `ValPEM` (`+1.05 pp`), `zalo_prose` (`38.6% → 40.9%`, `FAR 5.7% → 4.0%`), and `family_age` (`FAR 17.6% → 16.2%`) without hurting any slice! Under the strict `+2 pp CI > 0` gate, `useCrf` stays configurable (default `false`, toggleable in demo).

## 2. Per-Slice Breakdown on `test_neon.jsonl`

| Slice | Pax | Hybrid PEM | Hybrid+CRF PEM | Hybrid DEM | Hybrid Cov | Hybrid FAR | Hybrid+CRF FAR |
|---|---:|---:|---:|---:|---:|---:|---:|
| `adversarial` (0-pax) | 0 | **100.0%** | **100.0%** | 100.0% | 100.0% | **0.0%** | **0.0%** |
| `family_age` | 35 | 57.1% | 57.1% | 72.2% | 89.7% | 17.6% | **16.2%** |
| `foreign_name` | 6 | 83.3% | 83.3% | 83.3% | 88.9% | 3.1% | 3.1% |
| `legacy` | 9 | 88.9% | 88.9% | **100.0%** | **100.0%** | 2.1% | 2.1% |
| `multiline_multi` | 76 | **84.2%** | **84.2%** | **95.4%** | **95.4%** | **2.4%** | **2.4%** |
| `multiline_single` | 14 | 64.3% | 64.3% | **100.0%** | **95.2%** | 3.8% | 3.8% |
| `punctuation_reorder` | 7 | **100.0%** | **100.0%** | **100.0%** | **100.0%** | **0.0%** | **0.0%** |
| `zalo_prose` | 44 | 38.6% | **40.9%** | 78.1% | 74.7% | 5.7% | **4.0%** |

## 3. Side-Bonus: No-Regression Check on `data/sealed_v2.jsonl` (`300 msgs / 450 pax`)

| Version | PEM | ValPEM | DEM | Count Acc | Coverage | FAR | Swaps |
|---|---:|---:|---:|---:|---:|---:|---:|
| `legacy` | `2.22%` | `2.89%` | `34.76%` | `62.67%` | `61.18%` | `45.37%` | `72` |
| `v0.2 hybrid` | `59.78%` | `74.00%` | `82.32%` | `80.00%` | `80.20%` | `5.98%` | `26` |
| **`v0.3 hybrid`** | **`65.11%`** | **`80.67%`** | **`89.94%`** | **`90.33%`** | **`84.52%`** | **`2.66%`** | **`2`** |
| `v0.3 hybrid+crf` | `64.00%` | `79.33%` | `89.94%` | `90.33%` | `84.52%` | `3.07%` | `2` |

## 4. What Made v0.3 Jump So Much?
1. **Unanchored orphan noise pruning (`src/segment.ts`):** When a message already has anchored passengers (`DOB`/`DOC`/`TITLE`), drops stray destination/chat fragments (`Đà Nẵng`, `Phú Quốc`, `Xuất hóa đơn VAT`, `Mình ck xong`...) cleanly without hardcoding city lists.
2. **Email & contact-footer masking (`src/parse.ts`):** Masks `user@domain.tld`, `LH`/`Liên hệ`, `SĐT nhận vé`, `Mail nhận vé`, `Quê quán`, `Địa chỉ`.
3. **Vietnamese kinship & child gender phrases (`src/detect/title.ts`):** `Bé trai`/`Con trai` → `(M, CHD/INF)`, `Bé gái`/`Con gái` → `(F, CHD/INF)`, `vợ`/`chồng`/`chú`/`bác`/`em gái`/`em trai`.
4. **Diacritic-safe name preservation (`src/detect/name.ts`):** Fixed `Hân` vs airport `HAN`, `SN`/`NS` label stopping, and travel destination skipping after `đi`/`ra`/`tới`/`đến`/`bay`.
5. **Retrained pure-TS CRF (`47.9 KB` raw, `8,112` int8 weights):** Mixed `train_neon.jsonl` (×20) alongside 19,200 synthetic sequences; `99.602%` TS/Python parity; `19/19` modules compile via `hermesc`; `0.06 ms/pax` (`hybrid`) and `0.35 ms/pax` (`hybrid+crf`) in Node JIT.
