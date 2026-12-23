# 04. Hướng dẫn Mở rộng Luật & Huấn luyện lại CRF

## 1. Cookbook: Thêm luật mới một cách an toàn

Mỗi khi gặp một mẫu tin nhắn mới cần hỗ trợ (tên riêng, danh xưng, cột bảng Excel, hoặc mẫu GDS), hãy tuân theo đúng quy trình 5 bước sau:

### Bước 1: Chọn đúng file cần chỉnh
| Tình huống cần sửa | File phụ trách |
|---|---|
| Thêm định dạng bảng Excel / CSV / cột tiêu đề mới | `src/parsers/table.ts` (`classifyHeaderCell`, `parseTable*`) |
| Thêm mẫu dòng GDS / PNR / `SSR DOCS` | `src/parsers/gds.ts` |
| Thêm định dạng ngày sinh hoặc từ khóa `hạn` / `ngay bay` | `src/detect/dob.ts` & `src/lexicon.ts` |
| Thêm định dạng hộ chiếu / CCCD / mã hãng bay IATA | `src/detect/document.ts` & `src/lexicon.ts` |
| Thêm danh xưng, cụm xưng hô (`Bé trai`, `Em gái`...) hoặc tránh nhầm tên thật | `src/detect/title.ts` |
| Tinh chỉnh tách tên, chống cắt họ, lọc từ văn xuôi | `src/detect/name.ts` & `src/lexicon.ts` |
| Chỉnh cách gom nhóm nhiều khách / phát hiện paste cột / lọc nhiễu trơ | `src/segment.ts` |
| Chỉnh quy tắc chéo CCCD hoặc khoảng tuổi LBA | `src/validate.ts` |

### Bước 2: Viết unit test tái hiện trước
Thêm test vào `test/regression.test.ts`, `test/special-names.test.ts` hoặc `test/opus-review-fixes.test.ts` (luôn truyền rõ `{ flightDate: '2026-06-15', today: '2026-01-10', useCrf: false }`).

### Bước 3: Chạy test trên 2 múi giờ + kiểm tra hồi quy
```bash
npm run typecheck
TZ=UTC npm test && TZ=America/New_York npm test
npm run eval -- --set dev --compare
npm run eval -- --set sealed_v2 --compare
npm run eval -- --set data/realistic/test_neon.jsonl --compare
npm run check:hermes
```

> **Quy tắc vàng:** Một luật mới chỉ được giữ nếu **không làm tăng `FAR`** và không gây rớt `PEM`/`ValPEM` trên các bộ hồi quy.

---

## 2. Quy trình huấn luyện lại CRF (0% Train/Serve Skew)

Điểm cốt lõi của PassengerNER là **TypeScript là nguồn trích xuất đặc trưng duy nhất** (`src/crf/features.ts`). Python chỉ đọc đặc trưng do TypeScript xuất ra để tối ưu trọng số, nên mô hình chạy trên mobile khớp gần như tuyệt đối (`99.602%`) với lúc train.

Nếu bạn chỉnh sửa `src/crf/features.ts`, `src/lexicon.ts`, `scripts/generate.ts`, hoặc bổ sung dữ liệu huấn luyện mới, hãy chạy **đầy đủ theo đúng thứ tự 6 lệnh sau**:

```bash
# 1. Sinh dữ liệu tổng hợp chống rò rỉ (24,000 mẫu dùng cho v0.2–v0.4; mặc định package.json là 20,000)
npm run gen -- --seed 42 --n 24000

# 2. Chạy TypeScript trích xuất đặc trưng BIO -> data/generated/*.features.jsonl
npm run features

# 3. Huấn luyện CRF (L-BFGS + 3-fold LTF-CV) bằng uv & python-crfsuite 0.9.12
uv run --project training python training/train.py

# 4. Nén lượng tử hóa int8 -> artifacts/crf_weights.bin & src/crf/weights.generated.ts (<= 150 KB)
uv run --project training python training/export.py

# 5. Kiểm tra parity TS vs Python, unit test 2 múi giờ, và chấm điểm lại
TZ=UTC npm test && TZ=America/New_York npm test
npm run eval -- --set data/realistic/test_neon.jsonl --compare --slices
npm run eval -- --set sealed_v2 --compare --slices

# 6. Xác minh 19/19 module biên dịch sạch qua Hermes
npm run check:hermes
```

*(Lưu ý: Lệnh `uv --directory training run python train.py` cũng tương đương `uv run --project training python training/train.py`.)*

---

## 3. Các cạm bẫy thường gặp (Bài học rút từ lỗi thật)

Đây là 7 cạm bẫy đã từng xảy ra trong quá trình phát triển và được phát hiện trong đợt Opus 5.6 review — hãy luôn kiểm tra mỗi khi sửa code:

1. **Bẫy `Gender.FEMALE === 0` (JavaScript falsy):**
   Trong `src/types.ts` và app LBA, `LBA_Gender.FEMALE = 0`, `LBA_Gender.MALE = 1`. Nếu viết `if (passenger.gender)` sẽ làm mất giới tính của **tất cả hành khách nữ**! Luôn viết `if (passenger.gender !== undefined)`.
2. **Bẫy bỏ dấu làm trùng từ (`Hân` vs `hạn`, `Võ` vs `vợ`, `Đạt` vs `đặt`):**
   Khi bỏ dấu tiếng Việt, tên `Bùi Thị Ngọc Hân` biến thành `han` — trùng với `hạn` (hết hạn). Nếu kiểm tra cue chỉ dựa trên `token.fold` mà quên kiểm tra `token.clean` có dấu, hệ thống sẽ vứt luôn ngày sinh đứng sau tên `Hân`!
3. **Bẫy từ điển họ Việt Nam trùng từ đặt vé (`mua`, `chang`, `nay`, `doan`):**
   Thêm `mua`, `chang`, `nay` vào `VN_SURNAMES` từng làm tụt ngay **`-1.05 pp` PEM** vì đụng `mua vé`, `chặng bay`, `hôm nay`, `đoàn này`. Với họ `Đoàn`, cần kiểm tra ngữ cảnh đứng sau `ds`/`gửi`/`đi` vs đứng trước tên đệm Việt (`Đoàn Văn Hậu`).
4. **Bẫy bỏ trống `flightDate`:**
   `parsePassengers(text)` nếu không truyền `opts.flightDate` sẽ tạm lấy `today`. Với trẻ em sắp tròn 2 tuổi hoặc 12 tuổi trước ngày khởi hành thật, loại khách `INF`/`CHD`/`ADT` sẽ bị tính sai. **Luôn truyền `flightDate` từ chuyến bay đang chọn.**
5. **Tuyệt đối KHÔNG sửa tay `src/crf/weights.generated.ts`:**
   Đây là file tự động sinh bởi `training/export.py` chứa chuỗi Base64 của nhị phân `PNER` v1 (`49,012` bytes, `8,112` entries). Mọi chỉnh sửa tay đều làm hỏng checksum/bố cục nhị phân hoặc gây lệch train/serve.
6. **Bẫy quên kiểm tra múi giờ (`TZ`):**
   Chỉ chạy `npm test` trên máy đặt múi giờ Việt Nam (`UTC+7`) có thể che giấu lỗi lệch ngày `YYYY-MM-DD` khi chuyển sang ISO. Luôn chạy cả hai: `TZ=UTC npm test && TZ=America/New_York npm test`.
7. **Bẫy không đồng bộ `features.ts` với `parity_vectors.json`:**
   Hiện tại `test/crf-parity.test.ts` chỉ phát lại mảng đặc trưng đã lưu sẵn trong `artifacts/parity_vectors.json`. Vì vậy, sau mỗi lần sửa `src/crf/features.ts`, bạn **bắt buộc** phải chạy lại đầy đủ pipeline `npm run features` → `train.py` → `export.py` để làm mới cả `weights.generated.ts` lẫn `parity_vectors.json`.
