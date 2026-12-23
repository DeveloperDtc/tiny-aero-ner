# PassengerNER (`v0.4`)

Bộ trích xuất thông tin hành khách hàng không (Quick Input NER) **100% offline, chi phí API bằng 0, chạy bằng TypeScript thuần** (tương thích hoàn toàn Hermes và cập nhật nóng RevoPush OTA) cho ứng dụng đặt vé máy bay **LBA**.

- **Phiên bản & trạng thái hiện hành:** `v0.4` (commit `3cfc7bf`, nhánh `main`) — **Quyết định cổng: `STOP AT HYBRID`** (mặc định `useCrf: false`, giữ CRF lượng tử hóa `int8` `47.9 KB` ở chế độ tùy chọn `useCrf: true`).
- **Tình trạng repo LBA:** Workspace này hoàn toàn độc lập; **chưa chỉnh sửa bất kỳ file nào** trong repo ứng dụng LBA.
- **Kiểm chứng kỹ thuật tại `3cfc7bf`:** `45/45` test PASS trên cả `TZ=UTC` và `TZ=America/New_York` | `19/19` module biên dịch sạch qua `hermesc` (0 lỗi) | TS vs Python int8 CRF tag parity `99.602%` (`3,507/3,521` tokens) | Demo Expo SDK 58 export `1.8 MB` `.hbc` (0 lỗi).

---

## Bảng số liệu chuẩn tại `3cfc7bf` (Đã bật Phantom Passenger Scoring)

> [!IMPORTANT]
> **Cảnh báo trung thực về dữ liệu:** Toàn bộ số liệu bên dưới được đo trên tập dữ liệu **synthetic / AI-authored** (`0` tin nhắn khách hàng thật đã consent). Không diễn giải là độ chính xác production thực tế. Ngoài ra, `test_neon` và `sealed_v2` đã được soi lỗi trong quá trình sửa bug v0.4 nên không còn là tập truly held-out.

### 1. Tập Zalo đời thường giả lập — `data/realistic/test_neon.jsonl` (`100 msgs / 191 pax`)

| Engine | PEM | ValPEM | DEM | Count | Coverage | FAR *(đã phạt khách ảo)* | Hall | Swaps | Ph |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` *(LBA cũ)* | `0.52%` | `0.52%` | `15.54%` | `29.00%` | `75.75%` | `81.96%` (645/787) | `9` | `104` | `137` |
| **`hybrid`** *(mặc định)* | `70.68%` | `79.58%` | `89.19%` | `86.00%` | `93.46%` | `8.34%` (81/971) | `0` | `10` | `18` |
| `hybrid+crf` *(47.9 KB)* | `71.73%` | `81.15%` | `89.19%` | `86.00%` | `93.46%` | `7.52%` (73/971) | `0` | `10` | `18` |

### 2. Tập Edge-case — `data/sealed_v2.jsonl` (`300 msgs / 450 pax`)

| Engine | PEM | ValPEM | DEM | Count | Coverage | FAR *(đã phạt khách ảo)* | Hall | Swaps | Ph |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` *(LBA cũ)* | `2.22%` | `2.89%` | `34.76%` | `62.67%` | `78.51%` | `57.43%` (1043/1816) | `25` | `72` | `221` |
| **`hybrid`** *(mặc định)* | **`63.11%`** | **`83.33%`** | `84.15%` | `89.67%` | `83.35%` | **`5.65%`** (109/1928) | `0` | `2` | `41` |
| `hybrid+crf` *(47.9 KB)* | `61.78%` | `81.78%` | `84.15%` | `89.67%` | `83.40%` | `6.17%` (119/1929) | `0` | `2` | `42` |

*Độ trễ (`node scripts/bench.ts`, Node v24.12.0, Apple M2, batch 10 khách): `hybrid` `p95 = 0.27 ms` (`0.03 ms/pax`), `hybrid+crf` `p95 = 1.08 ms` (`0.11 ms/pax`).*

---

## Hệ thống Tài liệu (Chọn lối vào theo vai trò)

### 1. Tài liệu Nghiên cứu — Senior AI Researcher Track ([docs/research/README.md](docs/research/README.md))
- [01. Định nghĩa bài toán & Tổng quan nghiên cứu liên quan](docs/research/01-problem-formulation-and-related-work.md) — Bài toán hình thức, hàm mục tiêu ưu tiên an toàn, so sánh paradigm & phản biện WSP / Chotu-TTS / ExecuTorch / ONNX.
- [02. Kiến trúc hệ thống & Đặc tả CRF thuần TypeScript](docs/research/02-system-architecture-and-crf-spec.md) — Sơ đồ tổng thể, 9-tag BIO, single-source-of-truth feature bridge, định dạng nhị phân `PNER` v1 (`49,012` B), BIO-masked Forward-Backward & fusion rules.
- [03. Bộ dữ liệu, Phương pháp sinh mẫu & Chống rò rỉ](docs/research/03-datasets-methodology-and-anti-leakage.md) — Kiểm kê 5 dataset kèm SHA-256, gold policy, 20 template families & phân tích contamination/bias.
- [04. Thực nghiệm, Benchmark & Phân tích lỗi](docs/research/04-experiments-benchmarks-and-error-analysis.md) — Kết quả chuẩn `3cfc7bf`, tiến hóa v0.1 → v0.4, ablation `mua/chang/nay`, và công khai đầy đủ nợ kỹ thuật P1–P2 sau Opus 5.6 review.
- [05. Nhật ký Quyết định (ADR) & Tiêu chí nâng cấp](docs/research/05-decision-log-and-escalation-criteria.md) — 5 ADR, cổng điều kiện nâng cấp lên CRF / Tiny Neural / C++ JSI Nitro trên dữ liệu thật & danh mục tham khảo.

### 2. Hướng dẫn Lập trình viên — Developer Guide Track ([docs/dev-guide/README.md](docs/dev-guide/README.md))
- [01. Tổng quan dễ hiểu (Tiếng Việt đời thường)](docs/dev-guide/01-overview-plain-vietnamese.md) — Giải thích trực quan, vì sao chạy AI bằng TS thuần và bảng so sánh nhanh.
- [02. Bắt đầu nhanh & Chạy App Demo Expo](docs/dev-guide/02-quickstart-and-demo.md) — Cấu trúc thư mục, lệnh chạy hằng ngày, hướng dẫn mở app demo & danh sách 13 presets.
- [03. Hướng dẫn API & Tích hợp vào LBA](docs/dev-guide/03-api-and-integration-guide.md) — Ví dụ `parsePassengers()`, 3 trạng thái `accepted`/`review`/`missing`, bảng `ReasonCode` & adapter `processString()`.
- [04. Hướng dẫn Mở rộng luật & Huấn luyện lại CRF](docs/dev-guide/04-how-to-extend-and-retrain.md) — Cookbook thêm luật, pipeline zero-skew retrain & 7 cạm bẫy thường gặp.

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
cd demo && npx expo start                                # Mở app demo Expo SDK 58 (quét QR bằng Expo Go)
```
