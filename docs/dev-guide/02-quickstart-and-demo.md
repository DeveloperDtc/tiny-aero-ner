# 02. Bắt đầu nhanh (Quickstart) & Chạy App Demo

## 1. Bản đồ thư mục dự án

```text
/Users/datacom/Desktop/PassengerNER
├── src/                        # Lõi TypeScript thuần (19 module, tương thích Hermes)
│   ├── index.ts                # Cổng export API công khai
│   ├── types.ts                # Kiểu dữ liệu FieldResult, ParseResult, ReasonCode, LBA types
│   ├── parse.ts                # Bộ điều phối chính parsePassengers() + CRF fusion
│   ├── normalize.ts            # Chuẩn hóa chữ, dấu tiếng Việt, giữ offset UTF-16 gốc
│   ├── tokenize.ts             # Tách token hỗ trợ Unicode tiếng Việt & layout dòng/tab
│   ├── lexicon.ts              # Từ điển mềm (họ/đệm VN, mã sân bay/hãng bay IATA, nhãn)
│   ├── segment.ts              # Gom cụm hành khách 2 chiều + phát hiện paste cột
│   ├── validate.ts             # Kiểm tra tuổi LBA (ADT/CHD/INF) & chéo CCCD
│   ├── parsers/                # Pre-parser xác định: gds.ts (GDS/PNR) & table.ts (Excel/CSV/Pipe)
│   ├── detect/                 # 4 bộ nhận diện: dob.ts, document.ts, title.ts, name.ts
│   ├── crf/                    # Giải mã CRF thuần TS: features.ts, hash.ts, viterbi.ts, weights.generated.ts
│   └── adapters/lba.ts         # Adapter drop-in khớp chữ ký processString() của LBA
├── test/                       # 45 bài kiểm thử (regression, v0.2, special-names, opus-review-fixes, crf-parity)
├── scripts/                    # Công cụ CLI: generate, export-features, evaluate, bench, check-hermes.sh
├── training/                   # Pipeline Python (uv + python-crfsuite 0.9.12): train.py & export.py
├── data/                       # Bộ test dev/sealed/sealed_v2/realistic & thư mục generated/
├── baseline/                   # Bản đóng băng bộ regex cũ của LBA để so sánh công bằng
├── demo/                       # Ứng dụng Expo SDK 58 độc lập (không chạm repo LBA)
└── docs/                       # Tài liệu chuẩn hóa (research/, dev-guide/, archive/, app-integration-notes.md)
```

---

## 2. Yêu cầu môi trường

- **Node.js `>= 22.18` / `24.x`** (dự án dùng native TypeScript type stripping `erasableSyntaxOnly` để chạy trực tiếp file `.ts` bằng `node`).
- **npm** (cài devDependencies gồm `typescript` và `@types/node`).
- **`uv`** (chỉ cần khi bạn muốn chạy pipeline Python huấn luyện lại CRF trong `training/`, yêu cầu Python `3.12`).
- **Expo Go** trên iPhone/Android (hoặc iOS Simulator / Android Emulator) nếu muốn mở app demo trong `demo/`.

---

## 3. Các lệnh chạy hằng ngày

Đứng tại thư mục gốc `/Users/datacom/Desktop/PassengerNER`:

```bash
# 1. Kiểm tra kiểu TypeScript nghiêm ngặt (strict + erasableSyntaxOnly)
npm run typecheck

# 2. Chạy toàn bộ 45 bài test trên CẢ 2 múi giờ (bắt buộc để bắt lỗi lệch ngày sinh!)
TZ=UTC npm test && TZ=America/New_York npm test

# 3. Đánh giá điểm số trên các bộ benchmark
npm run eval -- --set dev --compare --slices
npm run eval -- --set sealed_v2 --compare --slices
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices

# 4. Đo tốc độ thực thi (10 khách/batch) và dung lượng file trọng số CRF
npm run bench

# 5. Kiểm tra biên dịch Hermes bằng hermesc của LBA (read-only, 19/19 modules)
npm run check:hermes
```

> **Lưu ý khi đo độ trễ tắt JIT (proxy gần sát Hermes):**
> Không chạy trực tiếp `node --jitless scripts/bench.ts` trên Node 24 vì trình strip TypeScript (`amaro`) cần WebAssembly. Để đo không-JIT, chạy trên bản JS CommonJS đã biên dịch trong `artifacts/hermes-check/` (sau `npm run check:hermes`).

---

## 4. Hướng dẫn chạy App Demo (Expo SDK 58)

Ứng dụng demo nằm tách biệt hoàn toàn tại `demo/` (`expo ~58.1.5`, `react 19.3.0`, `react-native 0.88.2`) để Product, QA hoặc nhân viên đại lý có thể dán tin nhắn thật hoặc bấm chọn preset và so sánh trực quan 3 bộ máy (`Legacy` vs `Hybrid` vs `Hybrid + CRF 48KB`).

```bash
cd /Users/datacom/Desktop/PassengerNER/demo
npm install        # chỉ chạy lần đầu
npx expo start     # quét mã QR bằng Expo Go trên điện thoại
# hoặc mở trực tiếp trình giả lập:
npx expo start --ios
npx expo start --android
```

> **Lưu ý về Expo Go:** Vì PassengerNER hiện chạy **100% bằng TypeScript thuần** (không có thư viện native C++), app demo chạy trực tiếp trên **Expo Go** bình thường. *(Nếu trong tương lai dự án có gắn runtime native như `react-native-executorch` hoặc Nitro C++ module thì mới cần chuyển sang dev build `expo run:ios` / `expo run:android` và không chạy được trên Expo Go.)*

### Các tab trong App Demo
- **Thử nghiệm & So sánh (`CompareView` + `PassengerCard`):** Chọn preset hoặc dán tin nhắn tùy ý, xem từng thẻ hành khách với badge màu xanh (tự điền) / vàng (cần xác nhận) và thời gian xử lý thực tế trên máy.
- **Thông tin AI (`AiInfoTab`):** Biểu đồ thanh trực quan kết quả `v0.4` (đã tính phạt khách ảo), giải thích rõ về `react-native-executorch`, và xác nhận repo LBA chưa bị sửa đổi.

---

## 5. Danh sách đầy đủ 13 Preset có sẵn trong Demo (`demo/src/presets.ts`)

Ngày bay mặc định trong demo là `flightDate = '2026-06-15'`, ngày hiện tại là `today = '2026-01-10'`.

| # | ID | Nhãn hiển thị | Tag | Mục đích kiểm thử |
|---:|---|---|---|---|
| 1 | `bug_suite` | 4 lỗi cũ | `Bug LBA` | 4 lỗi kinh điển của LBA cũ: tên `PHUONG`/`PHUC` bị nhầm hộ chiếu, chuyến bay `VN210`, SĐT `0912345678` |
| 2 | `zalo_prose` | Tin nhắn Zalo | `Tự nhiên` | Câu chat Zalo có timestamp `[14:32]`, 2 khách liền nhau, ngày tiếng Việt, chặng bay & SĐT liên hệ |
| 3 | `multiline_single` | 1 khách nhiều dòng | `Form dọc` | 1 hành khách tách 4 dòng có nhãn (`Họ và tên`, `Giới tính`, `Ngày sinh`, `Số CCCD`) |
| 4 | `group_list` | Danh sách đoàn | `Nhiều khách` | Danh sách 4 người đánh số (2 `ADT`, 1 `CHD`, 1 `INF`) kèm lời mở đầu & dòng `Liên hệ em:` |
| 5 | `ambiguous_review` | Mơ hồ & cảnh báo | `An toàn` | 3 ca cần cờ vàng: hộ chiếu `P1234567` thiếu nhãn, CCCD lệch năm sinh (`1995` vs `001190...`), `Mstr` thiếu DOB |
| 6 | `vn_role_names` | Tên trùng danh xưng | `Tiếng Việt` | Tên chứa từ dễ nhầm danh xưng/giới tính: `Nguyễn Hoàng Anh`, `Lê Văn Nam`, `Phạm Thanh Nữ`, `Châu Trọng Lộc` |
| 7 | `foreign` | Khách nước ngoài | `Quốc tế` | Tên có `/`, `'`, `-` và tên Hàn/Nhật: `SMITH/JOHN`, `O'Connor Jean-Luc`, `KIM MIN JUN`, `TANAKA YUKI` |
| 8 | `column_paste` | Paste cột Excel | `Kiểm tra` | Dán tách cột (2 tên trên, 2 ngày sinh dưới) → luôn bật cờ `COLUMN_PASTE_REVIEW` |
| 9 | `gds_ssr` | GDS / PNR | `Mới v0.2` | Dòng `NM1` có danh xưng dính liền `ANMR`, kèm dòng `SSR DOCS` và `1.1TRAN/THI BINH MS` |
| 10 | `excel_table` | Bảng Excel TSV | `Mới v0.2` | Bảng copy từ Excel phân tách tab (`STT`, `Họ tên`, `Giới tính`, `Ngày sinh`, `CCCD`) |
| 11 | `zalo_family_real` | Gia đình Zalo | `Mới v0.3` | Gia đình 4 người (`Chồng`, `Vợ` tên `Hân`, `Bé trai`, `Bé gái`), tuyến Đà Nẵng, footer liên hệ + email |
| 12 | `special_names` | Dân tộc & Nam/Nữ | `Đặc biệt` | 8 khách gồm tên dân tộc (`A Sủ`, `H'Hen Niê`, `Sùng A Phủ`, `Rơ Chăm H'Yến`), `Nam`/`Nữ`, tên Ả Rập/Mã Lai |
| 13 | `legacy_example` | Chuẩn LBA cũ | `Legacy` | Mẫu đơn chuẩn LBA cũ: `Nguyễn Văn A Mr 01/01/1990 P321123321111` |

---

**Đọc tiếp:** [03. Hướng dẫn API & Tích hợp vào LBA](03-api-and-integration-guide.md)
