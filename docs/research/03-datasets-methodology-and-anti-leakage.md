# 03. Bộ dữ liệu, Phương pháp Sinh mẫu & Phân tích Chống rò rỉ (Anti-Leakage)

> [!CAUTION]
> **Tuyên bố minh bạch bắt buộc:** Tại thời điểm commit `3cfc7bf`, dự án có **0 tin nhắn khách hàng thật đã được chấp thuận (consented real customer messages)**. Toàn bộ 5 bộ dữ liệu kiểm thử/huấn luyện dưới đây đều là dữ liệu **synthetic** hoặc **AI-authored**. Không được sử dụng kết quả trên các bộ dữ liệu này để khẳng định độ chính xác production trên lưu lượng thực tế.

---

## 1. Bảng kiểm kê đầy đủ 5 bộ dữ liệu (tại commit `3cfc7bf`)

| Bộ dữ liệu | Đường dẫn | Số dòng (msgs) | Số khách (pax) | Nguồn (`source`) | Mục đích & Trạng thái hiện tại | SHA-256 |
|---|---|---:|---:|---|---|---|
| **Dev set** | `data/dev.jsonl` | 36 | 45 | `human` / `agent` (curated) | Phát triển nhanh & kiểm tra hồi quy các case cốt lõi | `3de14b54712f8a2dfa83b6acf170344a787b906743d5a8ec0aa304602b4fb8a0` |
| **Sealed v1** | `data/sealed.jsonl` | 300 | 419 | `agent` (12 slices × 25) | Benchmark độc lập vòng v0.1; hiện dùng làm **no-regression reference** | `4edbaa04b8555867ad8ee936e5b5c19a24a8612a754362ea195ac22418d22b21` |
| **Sealed v2** | `data/sealed_v2.jsonl` | 300 | 450 | `agent` (12 slices × 25, có 11 tin 0-pax) | Benchmark độc lập vòng v0.2 (nhiều edge-case); **đã bị soi lỗi sau v0.3 → không còn truly held-out** | `8fcd1d754c03cb28f2ff8c6e80522d9e87a2bbe4682f3f94d196b247b89f0f64` |
| **Realistic Train** | `data/realistic/train_neon.jsonl` | 200 | 358 *(1,324 BIO spans)* | `agent` (`gemini-4-neon`) | Tin nhắn Zalo/Messenger/SMS/Email đời thường dùng để phân tích mẫu & trộn train CRF (`×20`) | `db1ff16227e3fd3b75261a974adf97fbac6237018ec8f84019e2d2ad678fe0c7` |
| **Realistic Test** | `data/realistic/test_neon.jsonl` | 100 | 191 | `agent` (`gemini-4-neon`) | Benchmark đời thường vòng v0.3–v0.4; **đã bị soi lỗi khi sửa bug v0.4 → không còn truly held-out** | `7682cde09eb6782eabbc7ace18831e99265bb62e141c9eefe65cc7e951eebe0a` |

Ngoài ra, pipeline huấn luyện tạo các tập tổng hợp tạm trong `data/generated/` (bằng `scripts/generate.ts`, seed mặc định `42`):
- Với `--n 20000` (mặc định trong `package.json`): `train.jsonl` (`16,000`), `dev_syn.jsonl` (`2,000`), `test_unseen.jsonl` (`2,000`).
- Với `--n 24000` (cấu hình đã dùng khi train mô hình v0.2/v0.3/v0.4): `train.jsonl` (`19,200`), `dev_syn.jsonl` (`2,400`), `test_unseen.jsonl` (`2,400`).

---

## 2. Chính sách gán nhãn chuẩn (Gold Annotation Policy)

Lược đồ chuẩn (`DatasetRecord` và `EvalPassengerGold` trong `src/types.ts`) áp dụng các nguyên tắc nghiêm ngặt nhằm ngăn mô hình học các suy diễn không an toàn:

1. **Nguyên tắc văn bản tường minh (Explicit-Evidence Only):**
   - Gold **chỉ** gán trường mà văn bản nêu rõ hoặc suy ra xác định theo luật nghiệp vụ.
   - Không gán `gender` nếu văn bản chỉ ghi `Bé`, `Trẻ em`, `Em bé`, `Con`, `INF` mà không có từ chỉ giới tính (`trai`/`gái`, `MSTR`/`MISS`, `Nam`/`Nữ`).
   - Khi không có danh xưng, `gender` suy từ 12 số CCCD theo trạng thái của chính số đó (ADR-010). Các bộ dữ liệu hiện có gán nhãn theo quy tắc cũ (`gender` luôn `review`) không đồng nhất; chưa sửa nhãn, xem cách tính ở ADR-010.
2. **Quy tắc tiền tố `P` trên hộ chiếu:**
   - Có nhãn hộ chiếu (`HC:`, `PP:`, `Passport:`, `Hộ chiếu:`): giữ nguyên mã hộ chiếu verbatim (kể cả chữ `P` đầu nếu có).
   - Không có nhãn và rơi vào mẫu mơ hồ `P\d{7,8}` hoặc `P[A-Z]\d{7}`: kỳ vọng trạng thái `review` (`BARE_P_PASSPORT_AMBIGUOUS`) chứ không silent accept.
   - Tiền tố legacy kiểu `P321123321111` (dài bất thường): cắt chữ `P` đầu.
3. **Quy tắc `MSTR` / `MISS` và tuổi:**
   - Khi có cả `MSTR`/`MISS` và `DOB`: tuổi tính theo `flightDate` và `today` sẽ quyết định rõ `CHD` hay `INF` → `accepted`.
   - Khi chỉ có `MSTR`/`MISS` mà thiếu `DOB`: kỳ vọng `review` (`CHD_OR_INF_AMBIGUOUS`).
4. **Cơ chế `reviewFields` trong Gold:**
   - Mỗi bản ghi gold có thể chỉ định `reviewFields: (keyof PassengerData)[]` cho các trường buộc phải chuyển sang `review` (ví dụ hộ chiếu `P1234567` thiếu cue, CCCD lệch năm sinh, năm sinh 2 chữ số, dán cột).
   - Nếu hệ thống tự tin điền (`accepted`) một trường nằm trong `reviewFields`, bộ chấm điểm phạt lỗi `wrongAcceptedFields` (tăng `FAR` và làm trượt `PEM`).
5. **12 phân nhóm đánh giá (`slice`):**
   `legacy`, `bug_regression`, `punctuation_reorder`, `multiline_single`, `multiline_multi`, `zalo_prose`, `family_age`, `foreign_name`, `typo_partial`, `adversarial`, `gds_excel`, `column_paste`.

---

## 3. Bộ sinh dữ liệu tổng hợp chống rò rỉ (`scripts/generate.ts`)

Để tránh việc CRF học thuộc tên hoặc học thuộc mẫu câu rồi đạt điểm giả trên tập kiểm thử tổng hợp, `scripts/generate.ts` thiết kế **hai trục tách biệt (disjoint splits)**:

### 3.1. Tách biệt hoàn toàn tập tên (Disjoint Name Pools)
- **Họ/Đệm/Tên Việt Nam:** `TRAIN_SURNAMES` (15 họ), `TRAIN_MID_M/F`, `TRAIN_GIVEN_M/F` tách biệt hoàn toàn với `UNSEEN_SURNAMES` (14 họ như `Lý`, `Đinh`, `Đoàn`, `Đào`, `Trịnh`, `Trương`...), `UNSEEN_MID_M/F`, `UNSEEN_GIVEN_M/F`.
- **Tên nước ngoài có dấu gạch nối / nháy đơn:** Xuất hiện ở **cả hai** tập train (`D'Angelo`, `Jean-Luc`, `Marie-Claire`, `Seo-Jun`...) và unseen (`O'Connor`, `Nguyen-Le`, `O'Brien`, `Anne-Marie`, `Jean-Marc`...) nhưng **không trùng họ** giữa train và unseen.

### 3.2. Tách biệt 20 Template Families (16 Train + 4 Held-Out Unseen)
*(Ghi chú: comment đầu file `scripts/generate.ts` ghi nhầm là "16 (12 train + 4 unseen)", trong khi mảng thực tế trong code có **16 train + 4 unseen = 20 template families**.)*

- **16 Train Templates (`TRAIN_TEMPLATES`):**
  1. `legacy_line` — 1 dòng 1 khách cách khoảng trắng
  2. `legacy_slash` — `SURNAME/GIVEN`
  3. `comma_punct` — phân cách dấu phẩy
  4. `doc_first` — đặt `CCCD:` / `HC:` lên đầu dòng trước tên
  5. `labeled_block` — form nhiều dòng có nhãn (`Họ tên:`, `Giới tính:`, `Ngày sinh:`, `CCCD:`)
  6. `zalo_prose_single` — câu đặt vé Zalo 1 khách kèm timestamp `[14:32]`, chuyến bay, SĐT
  7. `zalo_inline_multi` — 2 khách trên cùng một câu (`... và ...`)
  8. `zalo_kinship` — gia đình theo quan hệ (`Chồng:`, `Vợ:`, `Bố:`, `Mẹ:`, `Con:`)
  9. `zalo_list` — danh sách đánh số/bullet (`1.`, `1)`, `-`, `•`) kèm câu mở đầu và dòng liên hệ
  10. `excel_tsv_header` — bảng phân tách tab `\t` (85% có header, 15% không header)
  11. `pipe_table_header` — bảng phân tách ` | `
  12. `gds_nm1` — dòng `NM1...` / `1.1...` (30% có danh xưng dính liền `MR`/`MS`)
  13. `gds_ssr_docs` — cặp dòng GDS + `SSR DOCS`
  14. `typo_chat` — lỗi gõ nhãn phổ biến (`ngay sih`, `ngy sinh`, `ho chiu`, `ccdc`)
  15. `zero_pax_chat` — tin nhắn 0 hành khách (hỏi giá, báo chuyển khoản STK, cảm ơn, PNR)
  16. `column_paste` — dán dọc theo cột (`name_dob_doc`, `dob_name_doc`, `name_doc`)
- **4 Held-Out Unseen Templates (`UNSEEN_TEMPLATES`, chỉ có trong `test_unseen.jsonl`):**
  1. `reversed_labeled_unseen` — đảo ngược thứ tự các dòng nhãn
  2. `csv_split_name_unseen` — CSV tách 2 cột `Họ` và `Tên`
  3. `inline_family_unseen` — câu gộp người lớn + `cùng bé`
  4. `mixed_bracket_unseen` — SĐT đứng đầu + danh xưng trong ngoặc `(...)` + `- NS:` + `- PP:/CC:`

### 3.3. Các tầng nhiễu tổng hợp (Noise Layers)
- **Bỏ dấu & đảo hoa/thường:** 42% tên Việt bị bỏ dấu; 35% toàn chữ hoa, 20% toàn chữ thường, 45% giữ hoa đầu từ.
- **Định dạng ngày sinh đa dạng (7 kiểu):** `DD/MM/YYYY`, `D/M/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, `YYYY-MM-DD`, `D tháng M năm YYYY`, `DDMMMYYYY`.
- **Nhiễu hàng không đi kèm:** 20%–50% chèn thêm số chuyến bay (`VN210`, `VJ152`...), chặng bay (`HAN-SGN`, `SG HN`...), mã đặt chỗ PNR (`ABC123`...), hoặc SĐT di động Việt Nam.

---

## 4. Phân tích Contamination, Bias & Giới hạn Anti-Leakage

Đánh giá nghiêm khắc quy trình hiện tại chỉ ra **5 vấn đề phương pháp luận bắt buộc phải công khai** trước khi ra quyết định nâng cấp mô hình:

### 4.1. Post-hoc inspection làm mất tính "truly held-out" của `test_neon` và `sealed_v2`
- Ban đầu, `sealed.jsonl` (v0.1), `sealed_v2.jsonl` (v0.2), và `test_neon.jsonl` (v0.3) đều được mở one-shot.
- Tuy nhiên, trong quá trình chẩn đoán lỗi để phát triển bản `v0.4` (`3cfc7bf`, bao gồm sửa các phát hiện của Opus 5.6 review), các ví dụ lỗi trên `test_neon.jsonl` và `sealed_v2.jsonl` đã được kiểm tra trực tiếp.
- **Hệ quả:** `test_neon.jsonl` và `sealed_v2.jsonl` **không còn là tập held-out thuần túy**; điểm số tăng từ v0.3 lên v0.4 phản ánh đồng thời sửa lỗi thực chất và lợi thế từ việc đã biết một phần mẫu lỗi. Mọi vòng đánh giá tiếp theo (v0.5+) bắt buộc phải dùng tập kiểm thử mới (tốt nhất là dữ liệu thật đã consent).

### 4.2. Same-Generator / Same-Model Bias
- Cả `train_neon.jsonl` và `test_neon.jsonl` đều được soạn bởi cùng một mô hình (`gemini-4-neon`). Dù đã tách tập tin nhắn, hai tập vẫn chia sẻ phân phối văn phong, cách viết tắt và phân bố độ dài của cùng một tác giả AI — điều này có thể khiến `hybrid+crf` trông tốt hơn trên `test_neon` so với phân phối mở ngoài đời thực.

### 4.3. `train_neon ×20` bị loại khỏi Leave-Template-Family-Out CV
- Trong `training/train.py`, việc chọn siêu tham số `(c1, c2, minfreq)` dùng 3-fold Leave-Template-Family-Out CV trên tối đa `6,000` dòng lấy thuần từ `train.jsonl` (16 template tổng hợp).
- Sau khi chọn xong siêu tham số, bước train cuối cùng ghép `combined_train = train_rows + (neon_rows * 20)` (`19,200 + 4,000 = 23,200` chuỗi).
- **Hệ quả:** Hệ số điều chuẩn (`c1`, `c2`) và hệ số upsampling `×20` chưa từng được chọn bằng CV trên phân phối Zalo thực tế; việc nhân bản 20 lần 200 tin nhắn cũng làm tăng nguy cơ nhớ vẹt các đặc trưng lexical riêng của `train_neon`.

### 4.4. Mâu thuẫn chính sách `column_paste` giữa `sealed` v1 và `sealed_v2`
- Trong `data/sealed.jsonl` (v1), các bản ghi `column_paste` gán `reviewFields` yêu cầu `review` cho trường dán cột (khớp với hành vi `COLUMN_PASTE_REVIEW` của `src/segment.ts`).
- Trong `data/sealed_v2.jsonl` (v2), một số bản ghi `column_paste` lại kỳ vọng `accepted` (không đưa các trường vào `reviewFields`), tạo ra sự lệch chính sách giữa gold của v2 và thiết kế an toàn của engine (khiến `PEM` trên `sealed_v2` bị hạ thấp dù `ValPEM` rất cao: `83.33%`).

### 4.5. Khoảng trống dữ liệu thực tế (0 Real Messages)
- Dữ liệu tổng hợp và AI-authored không tái hiện đầy đủ các hiện tượng ngoài thực tế của đại lý Việt Nam: tin nhắn forward nhiều lớp trên Zalo, ảnh OCR lỗi ký tự Việt (`l`/`1`, `O`/`0`, sai dấu thanh), cụm từ viết tắt địa phương đặc thù của từng phòng vé, tên dân tộc thiểu số hiếm viết thường, hay bảng copy từ Google Sheets lẫn cột ghi chú tự do.
- Do đó, thu thập **200–500 tin nhắn thực tế đã ẩn danh và được sự đồng ý** vẫn là bước có ROI cao nhất của toàn dự án.

---

**Đọc tiếp:** [04. Thực nghiệm, Benchmark & Phân tích Lỗi (v0.1 → v0.4)](04-experiments-benchmarks-and-error-analysis.md)
