# tiny-aero-ner (`PassengerNER` — Track A v2 Nitro C++20 & Rule v0.5)

Bộ trích xuất thông tin hành khách hàng không (Quick Input NER) **100% offline, chi phí API bằng 0, bảo vệ PII ngay trên thiết bị**.

- **Phiên bản & nhánh hiện hành:** **`main`** (model hiện hành **Track A `v3.1`** tại **`8db44fe`**, nền tảng C++20 `aab36a7`) gồm 3 phần trong cùng một monorepo:
  1. **`packages/react-native/` (`@datacomvn/tiny-aero-ner`)** — Thư viện **React Native Nitro Module (C++20)** chạy end-to-end **Track A `v3.1`**: `rawText → Tokenizer.cpp → Chunker (≤ 512) → Pnr2Engine.cpp → NativeParser.cpp` qua một hàm duy nhất `parse(rawText, flightDate?, today?)`, **0 JS heuristic / 0 regex cue-word / 0 `tryParseGds`**.
  2. **`models/`** — Artifact nhị phân `PNR2` INT8 dùng chung (web hoặc nền tảng khác lấy trực tiếp file trong `models/`):
     - **`models/hiersepcnn-v2/model.pnr2`** (`529,188 B` ≈ `516.8 KB` INT8, **472,946** params, 4 heads gồm `doc_type_head`, **Track A `v3.1`**, SHA-256 `8723985d...407a`).
     - **`models/hiersepcnn-v1/model.pnr2`** (`135,924 B` ≈ `132.7 KB` INT8, **107,423** params, 3 heads, giữ cho tương thích ngược & `PureTS`).
  3. **`src/` + `neural/` + `training/` + `scripts/` + `data/`** — Nghiên cứu, `Rule v0.5` (`src/hybrid.ts`, mặc định an toàn `0 KB` model), `Dual-Track Guard` (`src/neural/disagreement.ts`), và pipeline huấn luyện/đánh giá/kiểm thử.
- **Tình trạng kiểm chứng (`8db44fe`):** `58/58` tests PASS (8 suites, `TZ=UTC` & `TZ=America/New_York`) | `packages/react-native` `yarn typecheck && yarn lint && yarn prepare` 0 lỗi / 0 cảnh báo | **Tokenizer C++ ↔ TS `100.000%`** (`984/984 msgs`, `43,041` tokens, `132/132` VN NFD→NFC) | C++20 `ASan+UBSan -Wall -Wextra -Werror` sạch | Chạy thực tế trên iPhone 18 Pro Max Simulator (`0.14 ms` JSI overhead). *(4-head parity `100.000%` được xác minh trên nền `aab36a7`.)*
- **Tình trạng repo ứng dụng LBA:** Workspace này hoàn toàn độc lập; **chưa chỉnh sửa bất kỳ file nào** trong repo ứng dụng LBA.

---

## Bảng so sánh chuẩn (Zero-Heuristic C++20 vs Rule v0.5)

> [!IMPORTANT]
> **Cảnh báo trung thực về dữ liệu:** Toàn bộ số liệu bên dưới được đo trên dữ liệu **synthetic / AI-authored** (`0` tin nhắn khách hàng thật đã consent). Không diễn giải là độ chính xác production thực tế.
> - `test_neon` và `sealed_v2` đã được soi lỗi nên không còn truly held-out.
> - `sealed_v1` từng có rò rỉ mẫu câu trong Iter 5 (`ma don #`, `tuoi ghe`, comment trích `sealed_057`).
> - `multi_msg_paste` bám sát phân phối `generate-v2.ts` nên cần coi chênh lệch là cận trên.
> - Điểm yếu chính còn lại của `v2` là tăng khách ảo (`Ph`) trên cụm câu OOD/hội thoại lạ (ví dụ `opus_hard_cases`: `Ph = 106`, `test_neon`: `Ph = 19`).

| Bộ benchmark (`msgs / pax`) | `Rule v0.5` (`0 KB`) PEM | Track A `v2` (`517 KB`, 0 heur) PEM / FAR / Ph | **Track A `v3.1`** (`517 KB`, 0 heur) PEM / ValPEM / FAR / Ph | C++20 `-O3` arm64 `p50` |
|---|---:|---:|---:|---:|
| **`test_neon`** (`100 / 191`) | `71.20%` | `73.8% / 4.58% / 19` | **`74.3% / 83.8% / 3.03% / 9`** | `2.72 ms` |
| **`sealed_v1`** (`300 / 419`) | `58.00%` | `56.6% / 3.08% / 13` | **`58.2% / 87.8% / 2.18% / 9`** | `0.93 ms` |
| **`sealed_v2`** (`300 / 450`) | `61.56%` | `68.0% / 3.44% / 16` | **`70.9% / 88.7% / 2.37% / 7`** | `1.21 ms` |
| **`multi_msg_paste`** (`120 / 357`) | `51.82%` | `75.9% / 5.37% / 19` | **`78.7% / 85.2% / 2.27% / 0`** | `6.44 ms` |
| **`opus_hard_cases`** (`80 / 170`) | `41.18%` | `39.4% / 23.99% / 104` | **`40.6% / 58.8% / 18.92% / 77`** | `3.73 ms` |
| **`neon_hard_cases`** (`80 / 175`) | `48.57%` | `56.0% / 13.72% / 69` | `52.6% / 70.3% /` **`8.85% / 32`** | `4.77 ms` |
| **`neon_vn_shorthand`** (`60 / 121`) | `56.20%` | `77.7% / 4.37% / 12` | **`79.3% / 91.7% / 1.97% / 4`** | `3.30 ms` |

*Trên tổng `1,040` tin (`7` bộ): **`v3.1` tăng `PEM` 6/7 bộ, giảm `FAR` 7/7 bộ, tăng `Count` 7/7 bộ (`multi_msg_paste`: `100.0%`, `Ph=0`, `Miss=0`), giảm khách ảo `Ph` từ `252 → 138` (`-45%`), giảm bỏ sót `Miss` từ `15 → 13`.***

---

## Lộ trình phát hành (`@datacomvn/tiny-aero-ner`)

| Phiên bản | Phạm vi |
|---|---|
| **`v1` (`1.0.0`)** *(release npm hiện tại)* | Chỉ phục vụ **nhập nhanh thông tin hành khách** (tin nhắn Zalo/Messenger, paste gộp nhiều tin, bảng text, GDS/PNR). |
| **`v1` mở rộng (`v1-extend`)** | Bổ sung tách **thông tin liên lạc** (tên, SĐT, email) và **thông tin xuất hóa đơn** (tên công ty, MST, địa chỉ, email hóa đơn). |
| **`v2` (`2.x`)** | `v1` + **xử lý ảnh** (CCCD, hộ chiếu, hỗ trợ nhiều ảnh cùng lúc) và **import file Excel**. |
| **`v2` mở rộng (`v2-extend`)** | Bổ sung tách **thông tin liên lạc** và **thông tin xuất hóa đơn** cho luồng `v2`. |

> **Chiến lược phân phối 1 thư viện, đổi model `.pnr2` linh hoạt:** Ứng dụng chỉ cần cài duy nhất một gói npm `@datacomvn/tiny-aero-ner@^1.0.0` (và sau này `^2.0.0` cho luồng ảnh/Excel), rồi nạp file model `.pnr2` tương ứng (`v1` chỉ hành khách hoặc `v1-extend` có thêm liên lạc + hóa đơn) qua cùng một API `loadModel()` + `parse()`. Cách này tránh hoàn toàn bẫy SemVer của nhãn prerelease như `^1.0.0-extend` (vì theo chuẩn SemVer `1.0.0-extend < 1.0.0`, dễ gây xung đột nâng cấp trên npm/yarn).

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
