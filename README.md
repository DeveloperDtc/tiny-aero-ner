# tiny-aero-ner (`PassengerNER` v0.5 + Track B Iter 5)

Bộ trích xuất thông tin hành khách hàng không (Quick Input NER) **100% offline, chi phí API bằng 0, chạy bằng TypeScript thuần** (tương thích hoàn toàn Hermes và cập nhật nóng RevoPush OTA) cho ứng dụng đặt vé máy bay **LBA**.

- **Phiên bản & trạng thái hiện hành:** **`v0.5` + Track B Neural AI Iter 3 (`0a27e72`, nhánh `main`)** — mặc định `src/hybrid.ts` vẫn giữ **`Rule v0.5`** (`0 KB` model); đồng thời có nhánh AI-first opt-in **`src/neural/index.ts`** (`HierSepCNN_CRF`, `107,423` params, `132.7 KB` INT8, **0 từ điển họ-tên-stopword**) và **`applyDisagreementGuard`** (**Dual-Track Guard**).
- **Tình trạng repo LBA:** Workspace này hoàn toàn độc lập; **chưa chỉnh sửa bất kỳ file nào** trong repo ứng dụng LBA.
- **Kiểm chứng kỹ thuật (`0a27e72`):** `56/56` test PASS trên cả `TZ=UTC` và `TZ=America/New_York` | `28/28` module biên dịch sạch qua `hermesc` (0 lỗi) | Live PyTorch INT8 ↔ Pure-TS **3-head parity `100.000%`** (`BIO 2,753/2,753`, `Title 119/119`, `Link 340/340`) | Demo Expo SDK 58 export `635 modules → 1.9 MB .hbc` (0 lỗi, lazy-load weights `133 KB`).

---

## Bảng số liệu chuẩn `v0.5` (Content-Aligned Evaluator + Phantom Penalty)

> [!IMPORTANT]
> **Cảnh báo trung thực về dữ liệu:** Toàn bộ số liệu bên dưới được đo trên tập dữ liệu **synthetic / AI-authored** (`0` tin nhắn khách hàng thật đã consent). Không diễn giải là độ chính xác production thực tế. `test_neon` và `sealed_v2` đã được soi lỗi nên không còn là truly held-out. Từ `v0.5`, `scripts/evaluate.ts` dùng **content-aligned bipartite matching** (không lệch chỉ số do khách ảo), chấm thêm `SurGiv`, kiểm tra hallucination cả `fullName` + `documentCode`, kiểm tra giá trị `reviewFields`, và tính `Cov` = **trường accepted đúng / tổng trường gold**.

### 1. Tập Zalo đời thường giả lập — `data/realistic/test_neon.jsonl` (`100 msgs / 191 pax`)

| Engine | PEM | ValPEM | DEM | Count | Coverage *(đúng)* | FAR *(đã phạt khách ảo)* | Hall | Swaps | Ph | SurGiv |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` *(LBA cũ)* | `0.52%` | `0.52%` | `64.19%` | `29.00%` | `35.71%` | `52.86%` (416/787) | `298` | `0` | `141` | `0.0%` |
| **`hybrid`** *(mặc định, 0 KB)* | `71.20%` | `80.63%` | `93.24%` | `87.00%` | `88.55%` | `5.06%` (49/969) | **`0`** | **`0`** | `16` | `88.5%` |
| `hybrid+crf` *(47.9 KB)* | `71.73%` | `81.15%` | `93.24%` | `87.00%` | `88.84%` | `4.85%` (47/970) | **`0`** | **`0`** | `16` | `90.1%` |

### 2. Tập Edge-case — `data/sealed_v2.jsonl` (`300 msgs / 450 pax`)

| Engine | PEM | ValPEM | DEM | Count | Coverage *(đúng)* | FAR *(đã phạt khách ảo)* | Hall | Swaps | Ph | SurGiv |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` *(LBA cũ)* | `4.44%` | `5.11%` | `53.96%` | `62.67%` | `43.45%` | `44.66%` (811/1816) | `371` | `3` | `235` | `0.0%` |
| **`hybrid`** *(mặc định, 0 KB)* | **`61.56%`** | **`82.00%`** | `86.59%` | `90.00%` | **`79.51%`** | **`4.47%`** (86/1925) | **`0`** | **`0`** | `43` | `87.8%` |
| `hybrid+crf` *(47.9 KB)* | `60.44%` | `80.67%` | `86.59%` | `90.00%` | `79.20%` | `4.88%` (94/1926) | **`0`** | **`0`** | `44` | `86.2%` |

### 3. Tập Sealed v1 — `data/sealed.jsonl` (`300 msgs / 419 pax`)

| Engine | PEM | ValPEM | DEM | Count | Coverage *(đúng)* | FAR *(đã phạt khách ảo)* | Hall | Swaps | Ph | SurGiv |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` *(LBA cũ)* | `10.02%` | `14.08%` | `58.97%` | `73.00%` | `52.04%` | `35.14%` (616/1753) | `322` | `0` | `191` | `0.0%` |
| **`hybrid`** *(mặc định, 0 KB)* | **`58.00%`** | **`91.17%`** | `93.92%` | `96.67%` | **`81.42%`** | **`1.28%`** (23/1802) | **`0`** | **`0`** | `7` | `94.7%` |
| `hybrid+crf` *(47.9 KB)* | `58.00%` | `91.17%` | `93.92%` | `96.67%` | `81.42%` | `1.33%` (24/1803) | **`0`** | **`0`** | `7` | `94.7%` |

*Độ trễ (`node scripts/bench.ts`, Node v24.12.0, Apple M2, batch 10 khách hợp lệ `sanity=10 pax, 10 DOBs`): `hybrid` `p95 = 0.39 ms` (`0.04 ms/pax`), `hybrid+crf` `p95 = 1.93 ms` (`0.19 ms/pax`).*

---

## Hệ thống Tài liệu (Chọn lối vào theo vai trò)

### 1. Tài liệu Nghiên cứu — Senior AI Researcher Track ([docs/research/README.md](docs/research/README.md))
- [01. Định nghĩa bài toán & Tổng quan nghiên cứu liên quan](docs/research/01-problem-formulation-and-related-work.md) — Bài toán hình thức, hàm mục tiêu ưu tiên an toàn, so sánh paradigm & phản biện WSP / Chotu-TTS / ExecuTorch / ONNX.
- [02. Kiến trúc hệ thống & Đặc tả CRF thuần TypeScript](docs/research/02-system-architecture-and-crf-spec.md) — Sơ đồ tổng thể, 9-tag BIO, single-source-of-truth feature bridge, định dạng nhị phân `PNER` v1 (`49,012` B), BIO-masked Forward-Backward & fusion rules.
- [03. Bộ dữ liệu, Phương pháp sinh mẫu & Chống rò rỉ](docs/research/03-datasets-methodology-and-anti-leakage.md) — Kiểm kê 5 dataset kèm SHA-256, gold policy, 20 template families & phân tích contamination/bias.
- [04. Thực nghiệm, Benchmark & Phân tích lỗi](docs/research/04-experiments-benchmarks-and-error-analysis.md) — Kết quả chuẩn `3cfc7bf`, tiến hóa v0.1 → v0.4, ablation `mua/chang/nay`, và công khai đầy đủ nợ kỹ thuật P1–P2 sau Opus 5.6 review.
- [05. Nhật ký Quyết định (ADR) & Tiêu chí nâng cấp](docs/research/05-decision-log-and-escalation-criteria.md) — 6 ADR (gồm ADR-006 cho Track B), cổng điều kiện nâng cấp trên dữ liệu thật & danh mục tham khảo.
- [06. Track B — Nghiên cứu AI-First (`HierSepCNN_CRF` INT8)](docs/research/06-track-b-neural-hiersepcnn-crf.md) — Quá trình Iter 1 → Review kép → Iter 3 (`0a27e72`), thực nghiệm bác bỏ `BiGRU`, Dual-Track Guard, parity 3 heads & lệnh tái lập.

### 2. Hướng dẫn Lập trình viên — Developer Guide Track ([docs/dev-guide/README.md](docs/dev-guide/README.md))
- [01. Tổng quan dễ hiểu (Tiếng Việt đời thường)](docs/dev-guide/01-overview-plain-vietnamese.md) — Giải thích trực quan, vì sao chạy AI bằng TS thuần và bảng so sánh nhanh.
- [02. Bắt đầu nhanh & Chạy App Demo Expo](docs/dev-guide/02-quickstart-and-demo.md) — Cấu trúc thư mục, lệnh chạy hằng ngày, hướng dẫn mở app demo & danh sách 13 presets.
- [03. Hướng dẫn API & Tích hợp vào LBA](docs/dev-guide/03-api-and-integration-guide.md) — Ví dụ `parsePassengers()`, 3 trạng thái `accepted`/`review`/`missing`, bảng `ReasonCode` & adapter `processString()`.
- [04. Hướng dẫn Mở rộng luật & Huấn luyện lại CRF](docs/dev-guide/04-how-to-extend-and-retrain.md) — Cookbook thêm luật, pipeline zero-skew retrain & 7 cạm bẫy thường gặp.
- [05. Track B Neural AI (Dễ hiểu cho Dev)](docs/dev-guide/05-track-b-neural-ai-guide.md) — Tóm tắt quá trình Iter 1 → Iter 3, 3 cách gọi (`hybrid` / `neural` / `applyDisagreementGuard`) & chạy thử Demo.

### 3. Tài liệu Tích hợp & Lưu trữ Lịch sử
- [docs/app-integration-notes.md](docs/app-integration-notes.md) — Danh sách các lỗi phía app LBA bắt buộc phải sửa trước khi tích hợp.
- [docs/archive/README.md](docs/archive/README.md) — Kho lưu trữ các báo cáo snapshot cũ (`v0.1` → `v0.3`, pre-phantom scoring) và memo WSP gốc.

---

## Quickstart 5 dòng

```bash
npm run typecheck                                        # Kiểm tra TypeScript strict
TZ=UTC npm test && TZ=America/New_York npm test          # Chạy 45 unit/regression/parity tests trên 2 múi giờ
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices  # Đánh giá benchmark chuẩn
npm run bench && npm run check:hermes                    # Đo độ trễ & kiểm tra biên dịch Hermes
cd packages/react-native && yarn example pod && yarn example ios  # App mẫu bare RN + Nitro Module (hoặc yarn example android)
```
