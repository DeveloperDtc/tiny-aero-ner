# 02. Bắt đầu nhanh (Quickstart) & Chạy App Example (bare RN `0.89.1`)

## 1. Bản đồ thư mục dự án

```text
tiny-aero-ner/
├── packages/react-native/      # 1 package duy nhất @datacomvn/tiny-aero-ner
│   ├── cpp/                    # Tokenizer, Pnr2Engine (kernel ở PackedLinear.hpp), NativeParser, MrzReader; test ở cpp/tests/
│   ├── ios/ & android/         # Apple Vision / Android ML Kit unbundled (~0 KB iOS / ~0.46 MB Android), nắn phẳng giấy tờ
│   ├── src/                    # TinyAeroNer*.nitro.ts, NitroRunner, excel/, id-doc/, ocr/
│   ├── test/                   # 57 tests: Excel, id-doc, OCR, runner
│   ├── assets/                 # Model đọc dòng MRZ (FastMRZ INT8, ~0.6 MB)
│   └── example/                # App mẫu bare RN 0.89.1 (Text NER, Excel, OCR / ID, Số liệu)
├── models/                     # Artifact PNR2 INT8 dùng chung (web & mobile)
│   ├── hiersepcnn-v2/          # Track A v2 (516.8 KB, 472,946 params, 4 heads, khuyến nghị)
│   └── hiersepcnn-v1/          # Track B v1 (132.7 KB, 107,423 params, 3 heads, tương thích ngược)
├── src/                        # Lõi nghiên cứu TS thuần (Rule v0.5 hybrid + neural v1 + disagreement guard)
├── neural/                     # Pipeline PyTorch huấn luyện & export PNR2 INT8 (v1 & v2)
├── training/                   # Pipeline Python CRF cũ (uv + python-crfsuite)
├── scripts/                    # CLI: generate, generate-v2, evaluate, bench, check-hermes.sh, export-mrz-model.py
├── test/                       # 59 tests (8 suites: regression, parity, special-names, v0.5...)
├── data/                       # dev, sealed, sealed_v2, realistic, distill/
├── baseline/                   # Bản đóng băng bộ regex cũ để đối chiếu công bằng
└── docs/                       # research/, dev-guide/, archive/, app-integration-notes.md
```

---

## 2. Yêu cầu môi trường

- **Node.js `>= 22.18` / `24.x`** (native TypeScript type stripping `erasableSyntaxOnly`).
- **npm** (root) và **Yarn 4** (`packages/react-native/` — đã bundle sẵn qua `.yarnrc.yml`).
- **Xcode + CocoaPods** (iOS) hoặc **Android SDK + NDK** (Android) để build `packages/react-native/example/`.
- **`uv` / Python `3.12`** (chỉ cần khi huấn luyện lại mô hình trong `neural/` hoặc `training/`).

---

## 3. Các lệnh chạy hằng ngày (tại thư mục gốc)

```bash
# 1. Kiểm tra kiểu TypeScript nghiêm ngặt
npm run typecheck

# 2. Chạy toàn bộ 59 bài test (8 suites) trên CẢ 2 múi giờ
TZ=UTC npm test && TZ=America/New_York npm test

# 3. Đánh giá benchmark chuẩn (thêm --neural / --guard nếu muốn đối chiếu Track B v1)
npm run eval -- --set dev --compare --slices
npm run eval -- --set sealed_v2 --compare --slices
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices

# 4. Đo tốc độ thực thi & kiểm tra biên dịch Hermes
npm run bench
npm run check:hermes
```

Trong `packages/react-native/`:

```bash
# 5. Kiểm tra gói npm (57 tests)
yarn typecheck && yarn lint && yarn prepare && yarn test

# 6. Test C++ (cần khi sửa cpp/)
F="-std=c++20 -O2 -Wall -Wextra -fsanitize=address,undefined"
clang++ $F cpp/tests/native_parser_test.cpp cpp/NativeParser.cpp cpp/Pnr2Engine.cpp cpp/Tokenizer.cpp -o /tmp/parser_test
/tmp/parser_test ../../models/hiersepcnn-v2/model.pnr2
clang++ $F -Wno-unused-function cpp/tests/pnr2_kernel_test.cpp -o /tmp/kernel_test && /tmp/kernel_test
clang++ $F cpp/tests/mrz_reader_test.cpp cpp/MrzReader.cpp -o /tmp/mrz_test
/tmp/mrz_test assets/mrz_ocr.bin cpp/tests/fixtures/mrz_td3.pgm
```

> Dùng `bash` để chạy khối lệnh C++: `zsh` không tách `$F` thành nhiều tham số.

---

## 4. Hướng dẫn chạy App Example (bare React Native `0.89.1` + Nitro C++20)

App mẫu nằm tại [`packages/react-native/example/`](../../packages/react-native/example/), dùng template bare React Native thuần (không Expo) để demo trọn bộ **`@datacomvn/tiny-aero-ner`** (**Nitro C++20 `parse()`** + **Excel `.xlsx`** + **OCR / QR native & `/id-doc`**).

```bash
cd packages/react-native
yarn install
yarn prepare

# iOS (CocoaPods)
yarn example bundle-install
yarn example pod
yarn example ios

# Android
yarn example android
```

Xem chi tiết thêm tại [`packages/react-native/example/README.md`](../../packages/react-native/example/README.md).

### Các tab trong App Example
- **`Text NER`:** 4 chế độ (`Rule v0.5`, `Neural AI`, `Legacy cũ`, `So sánh`) + 15 preset tin nhắn, hiển thị badge xanh (`accepted`) / vàng (`review`) / trống (`missing`) và độ trễ thực tế.
- **`Excel`:** Demo `readPassengersFromXlsx` import trực tiếp từ `@datacomvn/tiny-aero-ner`.
- **`OCR / ID`:** Demo trạng thái native, chọn nhiều ảnh, chụp ảnh, nút **Quét giấy tờ** (màn quét của Google, chỉ Android), `scanDocument(uri)` (dùng ngày thực tế thiết bị) và các mẫu QR/MRZ thuần TS (`/id-doc`).
- **`Số liệu` (`AiInfoTab`):** Tóm tắt kết quả Track A v2, 4-head parity, overhead JSI, kiến trúc 1 gói duy nhất, và cảnh báo trung thực về dữ liệu giả lập.

---

## 5. Danh sách đầy đủ 15 Preset (`packages/react-native/example/src/demo/presets.ts`)

Ngày bay mặc định trong example: `flightDate = '2026-06-15'`, `today = '2026-01-10'`.

| # | ID | Nhãn hiển thị | Tag | Mục đích kiểm thử |
|---:|---|---|---|---|
| 1 | `bug_suite` | 4 lỗi cũ | `Bug cũ` | Tên `PHUONG`/`PHUC` bị nhầm hộ chiếu, mã chuyến bay `VN210`, SĐT `0912345678` |
| 2 | `zalo_prose` | Tin nhắn Zalo | `Tự nhiên` | Chat Zalo có timestamp `[14:32]`, 2 khách liền nhau, ngày tiếng Việt, SĐT liên hệ |
| 3 | `multiline_single` | 1 khách nhiều dòng | `Form dọc` | 1 hành khách tách 4 dòng có nhãn (`Họ và tên`, `Giới tính`, `Ngày sinh`, `Số CCCD`) |
| 4 | `group_list` | Danh sách đoàn | `Nhiều khách` | Danh sách 4 người đánh số (2 `ADT`, 1 `CHD`, 1 `INF`) kèm footer `Liên hệ em:` |
| 5 | `ambiguous_review` | Mơ hồ & cảnh báo | `An toàn` | Hộ chiếu `P1234567` thiếu nhãn, CCCD lệch năm sinh, `Mstr` thiếu DOB |
| 6 | `vn_role_names` | Tên trùng danh xưng | `Tiếng Việt` | `Nguyễn Hoàng Anh`, `Lê Văn Nam`, `Phạm Thanh Nữ`, `Châu Trọng Lộc` |
| 7 | `foreign` | Khách nước ngoài | `Quốc tế` | Tên có `/`, `'`, `-` và tên Hàn/Nhật |
| 8 | `column_paste` | Paste cột Excel | `Kiểm tra` | Dán tách cột (tên trên, ngày sinh dưới) → bật `COLUMN_PASTE_REVIEW` |
| 9 | `gds_ssr` | GDS / PNR | `Mới v0.2` | Dòng `NM1` danh xưng dính liền `ANMR`, `SSR DOCS`, `1.1TRAN/THI BINH MS` |
| 10 | `excel_table` | Bảng Excel TSV | `Mới v0.2` | Bảng copy từ Excel phân tách tab |
| 11 | `zalo_family_real` | Gia đình Zalo | `Mới v0.3` | Gia đình 4 người (`Chồng`, `Vợ` tên `Hân`, `Bé trai`, `Bé gái`) kèm footer liên hệ |
| 12 | `special_names` | Dân tộc & Nam/Nữ | `Đặc biệt` | 8 khách gồm tên dân tộc (`A Sủ`, `H'Hen Niê`...), `Nam`/`Nữ`, tên Ả Rập/Mã Lai |
| 13 | `multi_msg_zalo` | Paste nhiều tin Zalo | `Đa tin` | 5 tin Zalo liên tiếp của `Chị Trang` có timestamp, `ck`/`vk`, `HC: P8821049`, `bé trai`, SĐT |
| 14 | `multi_msg_mixed` | Gộp chat + bảng + GDS | `Đa định dạng` | Trộn chat + form dọc `Đoàn Thị Hân` (`Ngày cấp`) + bảng TSV tách `Họ`/`Tên` + `SSR DOCS` + MST hóa đơn |
| 15 | `legacy_example` | Chuẩn Legacy cũ | `Legacy` | Mẫu đơn chuẩn cũ: `Nguyễn Văn A Mr 01/01/1990 P321123321111` |

---

**Đọc tiếp:** [03. Hướng dẫn API & Tích hợp vào LBA](03-api-and-integration-guide.md)
