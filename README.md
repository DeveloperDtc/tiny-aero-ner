# tiny-aero-ner (`PassengerNER` — Track A v2 Nitro C++20 & Rule v0.5)

Bộ trích xuất thông tin hành khách hàng không (Quick Input NER) **100% offline, chi phí API bằng 0, bảo vệ PII ngay trên thiết bị**.

- **Phiên bản & nhánh hiện hành:** **`main`** (nền tảng Track A v2 **`aab36a7`**, thêm quy tắc năm sinh 2 số `<2000` & `2k*` + tài liệu mới) gồm 3 phần trong cùng một monorepo:
  1. **`packages/react-native/` (`@datacomvn/tiny-aero-ner`)** — Thư viện **React Native Nitro Module (C++20)** chạy end-to-end **Track A v2**: `rawText → Tokenizer.cpp → Chunker (≤ 512) → Pnr2Engine.cpp → NativeParser.cpp` qua một hàm duy nhất `parse(rawText, flightDate?, today?)`, **0 JS heuristic / 0 regex cue-word / 0 `tryParseGds`**.
  2. **`models/`** — Artifact nhị phân `PNR2` INT8 dùng chung (web hoặc nền tảng khác lấy trực tiếp file trong `models/`):
     - **`models/hiersepcnn-v2/model.pnr2`** (`529,188 B` ≈ `516.8 KB` INT8, **472,946** params, 4 heads gồm `doc_type_head`, SHA-256 `d24d107a...`).
     - **`models/hiersepcnn-v1/model.pnr2`** (`135,924 B` ≈ `132.7 KB` INT8, **107,423** params, 3 heads, giữ cho tương thích ngược & `PureTS`).
  3. **`src/` + `neural/` + `training/` + `scripts/` + `data/`** — Nghiên cứu, `Rule v0.5` (`src/hybrid.ts`, mặc định an toàn `0 KB` model), `Dual-Track Guard` (`src/neural/disagreement.ts`), và pipeline huấn luyện/đánh giá/kiểm thử.
- **Tình trạng kiểm chứng (`aab36a7`):** `57/57` tests PASS (8 suites) | `packages/react-native` `yarn typecheck && yarn lint && yarn prepare` 0 lỗi / 0 cảnh báo | **4-head parity PyTorch INT8 ↔ C++20 `100.000%`** (`BIO 1,832/1,832`, `Title 54/54`, `Link 177/177`, `DocType 53/53`) | **Tokenizer C++ ↔ TS `100.000%`** (`984/984 msgs`, `43,041` tokens, `132/132` VN NFD→NFC) | Review **Gemini 4 Neon 3 vòng: `PASS`** (0 P0, 0 P1, ASan + UBSan `-Wall -Wextra -Werror` sạch) | Chạy thực tế trên iPhone 18 Pro Max Simulator (`0.14 ms` JSI overhead).
- **Tình trạng repo ứng dụng LBA:** Workspace này hoàn toàn độc lập; **chưa chỉnh sửa bất kỳ file nào** trong repo ứng dụng LBA.

---

## Bảng so sánh chuẩn (Zero-Heuristic C++20 vs Rule v0.5)

> [!IMPORTANT]
> **Cảnh báo trung thực về dữ liệu:** Toàn bộ số liệu bên dưới được đo trên dữ liệu **synthetic / AI-authored** (`0` tin nhắn khách hàng thật đã consent). Không diễn giải là độ chính xác production thực tế.
> - `test_neon` và `sealed_v2` đã được soi lỗi nên không còn truly held-out.
> - `sealed_v1` từng có rò rỉ mẫu câu trong Iter 5 (`ma don #`, `tuoi ghe`, comment trích `sealed_057`).
> - `multi_msg_paste` bám sát phân phối `generate-v2.ts` nên cần coi chênh lệch là cận trên.
> - Điểm yếu chính còn lại của `v2` là tăng khách ảo (`Ph`) trên cụm câu OOD/hội thoại lạ (ví dụ `opus_hard_cases`: `Ph = 106`, `test_neon`: `Ph = 19`).

| Bộ benchmark (`msgs / pax`) | `Rule v0.5` (`0 KB`) PEM | Track A `v1` (`133 KB`, 0 heur) PEM / ValPEM / FAR / Ph | Track A `v2` (`517 KB`, 0 heur) PEM / ValPEM / FAR / Ph | C++20 `-O3` arm64 `p50` (`p95`) |
|---|---:|---:|---:|---:|
| **`test_neon`** (`100 / 191`) | `71.20%` | `68.1% / 77.0% / 2.89% / 2` | **`73.8% / 84.8%`** `/ 4.43% / 19` | `2.72 ms` (`4.95 ms`) |
| **`sealed_v1`** (`300 / 419`) | `58.00%` | `49.6% / 77.3% / 3.05% / 11` | **`56.3% / 86.9%`** `/ 3.04% / 13` | `0.93 ms` (`2.77 ms`) |
| **`sealed_v2`** (`300 / 450`) | `61.56%` | `54.7% / 78.4% / 3.29% / 10` | **`67.3% / 85.8%`** `/ 3.41% / 18` | `1.24 ms` (`3.05 ms`) |
| **`multi_msg_paste`** (`120 / 357`) | `51.82%` | `57.1% / 72.5% / 3.41% / 8` | **`75.9% / 83.5%`** `/ 5.27% / 20` | `6.41 ms` (`8.16 ms`) |
| **`opus_hard_cases`** (`80 / 170`) | `41.18%` | `32.4% / 48.8% / 20.59% / 74` | **`38.2% / 51.8%`** `/ 24.37% / 106` | `3.73 ms` (`10.59 ms`) |
| **`neon_hard_cases`** (`80 / 175`) | `48.57%` | `56.6% / 74.3% / 8.44% / 25` | `56.6% / 73.7% / 15.23% / 69` | `4.75 ms` (`9.19 ms`) |

*Tham khảo lịch sử: bản `v1` + JS decode fixes (`817ccd1`, Iter 5 TS) đạt `PEM` `75.39%` (`test_neon`), `53.22%` (`sealed_v1`), `58.44%` (`sealed_v2`), `76.19%` (`multi_msg_paste`), `47.65%` (`opus_hard_cases`), `70.29%` (`neon_hard_cases`).*

---

## Hệ thống Tài liệu

### 1. Gói React Native Nitro C++20
- [`packages/react-native/README.md`](packages/react-native/README.md) — Hướng dẫn cài đặt, API `parse()` / `loadModel()`, phân phối npm `@datacomvn/tiny-aero-ner`.
- [`packages/react-native/example/README.md`](packages/react-native/example/README.md) — Chạy app mẫu bare React Native `0.89.1` với **15 presets** (không phụ thuộc Expo).

### 2. Tài liệu Nghiên cứu — Senior AI Researcher Track ([docs/research/README.md](docs/research/README.md))
- [01. Định nghĩa bài toán & Tổng quan nghiên cứu liên quan](docs/research/01-problem-formulation-and-related-work.md)
- [02. Kiến trúc hệ thống & Đặc tả CRF thuần TypeScript](docs/research/02-system-architecture-and-crf-spec.md)
- [03. Bộ dữ liệu, Phương pháp sinh mẫu & Chống rò rỉ](docs/research/03-datasets-methodology-and-anti-leakage.md)
- [04. Thực nghiệm, Benchmark & Phân tích lỗi (v0.1–v0.4)](docs/research/04-experiments-benchmarks-and-error-analysis.md)
- [05. Nhật ký Quyết định (ADR-001 → ADR-007) & Tiêu chí nâng cấp](docs/research/05-decision-log-and-escalation-criteria.md)
- [06. Track B — Nghiên cứu AI-First (`HierSepCNN_CRF` v1 INT8, Iter 1–5)](docs/research/06-track-b-neural-hiersepcnn-crf.md)
- [07. Track A v2 — End-to-End Nitro C++20 (`parse()`, 4-head `516.8 KB` INT8)](docs/research/07-track-a-end-to-end-nitro-v2.md)

### 3. Hướng dẫn Lập trình viên — Developer Guide Track ([docs/dev-guide/README.md](docs/dev-guide/README.md))
- [01. Tổng quan dễ hiểu (Tiếng Việt đời thường)](docs/dev-guide/01-overview-plain-vietnamese.md)
- [02. Bắt đầu nhanh & Chạy App Example bare RN](docs/dev-guide/02-quickstart-and-demo.md)
- [03. Hướng dẫn API & Tích hợp vào LBA](docs/dev-guide/03-api-and-integration-guide.md)
- [04. Hướng dẫn Mở rộng luật & Huấn luyện lại CRF](docs/dev-guide/04-how-to-extend-and-retrain.md)
- [05. Hướng dẫn Neural AI (Track B TS & Track A Nitro C++20)](docs/dev-guide/05-track-b-neural-ai-guide.md)

### 4. Tài liệu Tích hợp & Lưu trữ Lịch sử
- [docs/app-integration-notes.md](docs/app-integration-notes.md) — 11 điểm bắt buộc xử lý phía ứng dụng LBA trước khi tích hợp.
- [docs/archive/README.md](docs/archive/README.md) — Lưu trữ các báo cáo snapshot cũ (`v0.1` → `v0.3`) và memo WSP gốc.

---

## Quickstart

```bash
# Lõi nghiên cứu & Rule v0.5
npm run typecheck                                              # Kiểm tra TypeScript strict
TZ=UTC npm test && TZ=America/New_York npm test                # 58/58 tests trên 2 múi giờ
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices
npm run bench && npm run check:hermes

# Thư viện @datacomvn/tiny-aero-ner & App Example bare RN (0.89.1)
cd packages/react-native
yarn install
yarn typecheck && yarn lint && yarn prepare                    # nitrogen + ESM module + .d.ts
yarn example bundle-install && yarn example pod && yarn example ios   # hoặc yarn example android
```
