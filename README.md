# tiny-aero-ner (`PassengerNER` — Track A v2 Nitro C++20 & Rule v0.5)

Bộ trích xuất thông tin hành khách hàng không (Quick Input NER) **100% offline, chi phí API bằng 0, bảo vệ PII ngay trên thiết bị**.

- **Phiên bản & nhánh hiện hành:** **`main`** (model hiện hành **Track A `v3.1`** tại **`8db44fe`**, nền tảng C++20 `aab36a7`) gồm **1 package duy nhất `@datacomvn/tiny-aero-ner`** trong `packages/react-native/` *(đã gộp lại OCR unbundled & đưa `example/` về lại `packages/react-native/example/` sau review kép Opus 5.6 + Gemini 4 Neon)*:
  1. **`packages/react-native/` (`@datacomvn/tiny-aero-ner`)** — **1 thư viện duy nhất** gồm:
     - **Text NER end-to-end (Nitro C++20):** `parse(rawText, flightDate?, today?)`, `parseAsync()`, `loadModel()` (**0 JS heuristic / 0 regex cue-word / 0 `tryParseGds`**).
     - **Import Excel `.xlsx` thuần TS (`fflate`) tích hợp trực tiếp:** `readPassengersFromXlsx` (**không tách `/excel`**, không dùng `xlsx@0.18.5`).
     - **OCR & QR native siêu nhẹ:** `scanDocument()`, `scanDocuments()`, `openDocumentScanner()` (màn quét của Google, chỉ Android) (Apple Vision `~0 KB` iOS / Android ML Kit **unbundled Play Services `~0.46 MB`**, không đính kèm model ML Kit) + nắn phẳng giấy tờ và đọc lại dòng MRZ bằng model FastMRZ INT8 `~0.6 MB` (C++ của thư viện, không ONNX Runtime) + parser QR/MRZ thuần TS (`parseIdDocument`, `dedupeIdDocumentResults`, cũng có ở subpath `/id-doc`).
  2. **`packages/react-native/example/` (`@datacomvn/tiny-aero-ner-example`)** — Yarn workspace bare React Native `0.89.1`, demo trọn bộ 4 tab (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`).
  3. **`models/`** — Artifact nhị phân `PNR2` INT8 dùng chung (web hoặc nền tảng khác lấy trực tiếp file trong `models/`):
     - **`models/hiersepcnn-v2/model.pnr2`** (`529,188 B` ≈ `516.8 KB` INT8, **472,946** params, 4 heads gồm `doc_type_head`, **Track A `v3.1`**, SHA-256 `8723985d...407a`).
     - **`models/hiersepcnn-v1/model.pnr2`** (`135,924 B` ≈ `132.7 KB` INT8, **107,423** params, 3 heads, giữ cho tương thích ngược & `PureTS`).
  4. **`src/` + `neural/` + `training/` + `scripts/` + `data/`** — Nghiên cứu, `Rule v0.5` (`src/hybrid.ts`, mặc định an toàn `0 KB` model), `Dual-Track Guard` (`src/neural/disagreement.ts`), và pipeline huấn luyện/đánh giá/kiểm thử.
- **Đã có trong mã nguồn, chưa phát hành npm** (chi tiết ở [CHANGELOG](packages/react-native/CHANGELOG.md) mục `Unreleased`): Text NER nhanh hơn khoảng `3.2x`, thêm luật `review` ([ADR-009](docs/research/05-decision-log-and-escalation-criteria.md)), tự điền giới tính theo CCCD (ADR-010), nắn phẳng giấy tờ và model dòng MRZ (ADR-011), sửa lỗi quét ảnh trên bản Android bật R8.
- **Tình trạng kiểm chứng (2026-12-26):**
  - Tests: `59/59` ở thư mục gốc (8 suites, `TZ=UTC` & `TZ=America/New_York`), `57/57` ở `packages/react-native`; `yarn typecheck && yarn lint && yarn prepare` 0 lỗi / 0 cảnh báo.
  - C++20: test parser, kernel và bộ đọc MRZ sạch với `ASan+UBSan`; Tokenizer C++ ↔ TS khớp `100.000%` (`984/984 msgs`, `43,041` tokens, đo trên bản `2.0.0`); 4-head parity `100.000%` xác minh trên nền `aab36a7`.
  - App mẫu đã chạy trên iPhone 18 Pro Max Simulator và máy ảo Android 17 (Debug, Release, Release + R8).
  - **Chưa kiểm:** điện thoại thật, giấy tờ thật, việc tải model ML Kit qua Play Store và màn quét của Google.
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

**Bảng trên là số của bản `2.0.0`.** Mã nguồn hiện tại dùng cùng model `v3.1`, tính gộp 7 bộ (`multi_msg_paste` đã sửa đáp án, nên không so trực tiếp với từng dòng ở bảng trên):

| Bản | PEM | FAR *(thấp hơn tốt hơn)* | Cov |
|---|---:|---:|---:|
| `2.0.0` | `67.76%` | `6.24%` | `87.97%` |
| Hiện tại (ADR-009 + ADR-010) | `71.53%` | `4.14%` | `86.72%` |

*Độ trễ `p50` hiện tại (Apple M2, `-O3`): `test_neon` `0.80 ms`, `sealed_v1` `0.29 ms`, `sealed_v2` `0.37 ms`, `multi_msg_paste` `1.88 ms`. Cách đo và giới hạn: [ADR-009, ADR-010](docs/research/05-decision-log-and-escalation-criteria.md).*

---

## Lộ trình phát hành & Định hướng đóng gói (`1` package duy nhất)

| Phiên bản | Phạm vi |
|---|---|
| **`v1` (`1.0.x`)** *(npm hiện có `1.0.0`)* | **Text NER** nhập nhanh hành khách (Zalo/Messenger, paste nhiều tin, bảng text, GDS/PNR). |
| **`v1-extend`** *(model `.pnr2` hoán đổi trên `1.x`)* | Bổ sung tách **thông tin liên lạc** (tên, SĐT, email) và **thông tin xuất hóa đơn** (tên công ty, MST, địa chỉ, email hóa đơn) qua cùng `loadModel()` + `parse()`. |
| **`v2` (`2.x`, đang có trên nhánh `main`)** | **1 package duy nhất `@datacomvn/tiny-aero-ner`** gộp trọn **Text NER C++20 + import Excel `.xlsx` (`fflate`) + OCR/QR native siêu nhẹ** (Apple Vision `~0 KB` / Android ML Kit unbundled `~0.46 MB`, nắn phẳng giấy tờ, model dòng MRZ `~0.6 MB`) + parser QR/MRZ thuần TS (CCCD 2021, Căn cước 2024, hộ chiếu VN & quốc tế). |
| **`v2-extend`** *(model `.pnr2` hoán đổi trên `2.x`)* | Bổ sung tách **thông tin liên lạc** và **thông tin xuất hóa đơn** cho luồng `v2`. |

> **Chiến lược phân phối & định hướng phát triển (chốt cuối cùng):**
> 1. **Gom toàn bộ vào đúng 1 package npm `@datacomvn/tiny-aero-ner`:** vì OCR native unbundled rất nhẹ (`~1.1 KB` gzip JS, `~0 KB` iOS, `~0.46 MB` Android, cộng model dòng MRZ `~0.6 MB`), không cần tách riêng gói OCR hay `/excel` — người dùng chỉ cài 1 thư viện duy nhất.
> 2. **Hoán đổi model `.pnr2`** (`passengers` vs `extended`) qua cùng `loadModel()` + `parse()` — tránh hoàn toàn bẫy SemVer của nhãn prerelease như `^1.0.0-extend` (`1.0.0-extend < 1.0.0`).
> 3. **Giữ lõi AI gọn nhẹ, không over-engineering:** không nhúng ONNX Runtime/TFLite/Hugging Face OCR models (ngoại lệ duy nhất: model dòng MRZ `~0.6 MB`, [ADR-011](docs/research/05-decision-log-and-escalation-criteria.md)), không đưa text OCR giấy tờ vào `model.pnr2`, từ chối CMND 9 số cũ (`CMND_NO_LONGER_VALID`).

---

## Hệ thống Tài liệu

### 1. Gói hợp nhất trong `packages/`
- [`AGENTS.md`](AGENTS.md) — **Quy tắc bắt buộc cho agent:** đồng bộ xuyên suốt Text NER (`cpp/`), Excel (`src/excel/`), OCR (`src/ocr/`, `ios/`, `android/`), `src/id-doc/`, và `example/`.
- [`packages/react-native/README.md`](packages/react-native/README.md) — Thư viện duy nhất `@datacomvn/tiny-aero-ner` (**Text NER C++20 + Excel `.xlsx` + OCR/QR unbundled + `/id-doc`**).
- [`packages/react-native/CHANGELOG.md`](packages/react-native/CHANGELOG.md) — Thay đổi theo từng bản. [`THIRD_PARTY_NOTICES.md`](packages/react-native/THIRD_PARTY_NOTICES.md) — Giấy phép của model MRZ, phải đi kèm gói npm.
- [`packages/react-native/example/README.md`](packages/react-native/example/README.md) — App mẫu bare React Native `0.89.1` demo trọn bộ (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`).

### 2. Tài liệu Nghiên cứu — Senior AI Researcher Track ([docs/research/README.md](docs/research/README.md))
- [01. Định nghĩa bài toán & Tổng quan nghiên cứu liên quan](docs/research/01-problem-formulation-and-related-work.md)
- [02. Kiến trúc hệ thống & Đặc tả CRF thuần TypeScript](docs/research/02-system-architecture-and-crf-spec.md)
- [03. Bộ dữ liệu, Phương pháp sinh mẫu & Chống rò rỉ](docs/research/03-datasets-methodology-and-anti-leakage.md)
- [04. Thực nghiệm, Benchmark & Phân tích lỗi (v0.1–v0.4)](docs/research/04-experiments-benchmarks-and-error-analysis.md)
- [05. Nhật ký Quyết định (ADR-001 → ADR-011, ADR-008 ở tài liệu 08) & Tiêu chí nâng cấp](docs/research/05-decision-log-and-escalation-criteria.md)
- [06. Track B — Nghiên cứu AI-First (`HierSepCNN_CRF` v1 INT8, Iter 1–5)](docs/research/06-track-b-neural-hiersepcnn-crf.md)
- [07. Track A v2 — End-to-End Nitro C++20 (`parse()`, 4-head `516.8 KB` INT8)](docs/research/07-track-a-end-to-end-nitro-v2.md)
- [08. ADR-008 — v2 Lean: OCR Companion & Excel tích hợp](docs/research/08-v2-lean-ocr-excel-spec.md)

### 3. Hướng dẫn Lập trình viên — Developer Guide Track ([docs/dev-guide/README.md](docs/dev-guide/README.md))
- [01. Tổng quan dễ hiểu (Tiếng Việt đời thường)](docs/dev-guide/01-overview-plain-vietnamese.md)
- [02. Bắt đầu nhanh & Chạy App Example bare RN](docs/dev-guide/02-quickstart-and-demo.md)
- [03. Hướng dẫn API & Tích hợp vào LBA](docs/dev-guide/03-api-and-integration-guide.md)
- [04. Hướng dẫn Mở rộng luật & Huấn luyện lại CRF](docs/dev-guide/04-how-to-extend-and-retrain.md)
- [05. Hướng dẫn Neural AI (Track B TS & Track A Nitro C++20)](docs/dev-guide/05-track-b-neural-ai-guide.md)

### 4. Tài liệu Tích hợp & Lưu trữ Lịch sử
- [docs/app-integration-notes.md](docs/app-integration-notes.md) — 13 điểm cần xử lý phía ứng dụng LBA khi tích hợp.
- [docs/archive/README.md](docs/archive/README.md) — Lưu trữ các báo cáo snapshot cũ (`v0.1` → `v0.3`) và memo WSP gốc.

---

## Quickstart

```bash
# Lõi nghiên cứu & Rule v0.5
npm run typecheck                                              # Kiểm tra TypeScript strict
TZ=UTC npm test && TZ=America/New_York npm test                # 59/59 tests trên 2 múi giờ
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices
npm run bench && npm run check:hermes

# Thư viện @datacomvn/tiny-aero-ner (Text NER + Excel + OCR/QR) & App Example bare RN (0.89.1)
cd packages/react-native
yarn install
yarn typecheck && yarn lint && yarn prepare && yarn test
yarn example bundle-install && yarn example pod && yarn example ios   # hoặc yarn example android
```
