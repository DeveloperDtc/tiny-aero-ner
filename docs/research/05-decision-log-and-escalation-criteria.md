# 05. Nhật ký Quyết định Kiến trúc (ADR) & Tiêu chí Nâng cấp

---

## 1. Các Quyết định Kiến trúc (Architecture Decision Records)

### ADR-001: Kiến trúc Pure-TypeScript Hybrid + Optional Sparse Int8 CRF (OTA-Safe)
- **Trạng thái:** Đã phê duyệt (Round 2 Consensus).
- **Quyết định:** Triển khai toàn bộ runtime suy luận bằng TypeScript thuần (không phụ thuộc thư viện native C++/ONNX/ExecuTorch), với mô hình CRF lượng tử hóa `int8` đóng gói nhị phân `PNER` v1 (`≤ 150 KB` trần cứng, hiện tại `47.9 KB` raw).
- **Lý do:** Tương thích 100% với `@revopush/react-native-code-push 2.6.3` (OTA updates) và Hermes (`19/19` modules biên dịch 0 lỗi), độ trễ cỡ sub-millisecond trên mỗi hành khách, chi phí API = 0, bảo vệ tuyệt đối quyền riêng tư PII hành khách.
- **Lưu ý thực thi:** Cần tách entry point (`hybrid` không static-import `weights.generated.ts`) để giảm 64.1 KB bundle khi chưa bật CRF (mục nợ #1).

### ADR-002: Hợp đồng an toàn 3 trạng thái `FieldResult<T>` (`accepted` / `review` / `missing`)
- **Trạng thái:** Đã phê duyệt & triển khai.
- **Quyết định:** Mọi trường đầu ra đều đi kèm trạng thái `{accepted, review, missing}`, `reasons`, `alternatives`, và `span` gốc. Trường `PassengerResult.data` chỉ chứa các giá trị `accepted`; các trường mơ hồ (`BARE_P_PASSPORT_AMBIGUOUS`, `COLUMN_PASTE_REVIEW`, `CCCD_DOB_MISMATCH`, `CCCD_INFERRED_GENDER` (từ ADR-010 chỉ còn khi số CCCD cần kiểm tra), `PAX_TYPE_AGE_MISMATCH`, `CHD_OR_INF_AMBIGUOUS`...) bị đẩy sang `review` để giao diện xác nhận trước khi ghi vào form đặt vé.
- **Lý do:** Giảm thiểu tối đa `FAR` và loại bỏ silent autofill sai sót trong miền hàng không.

### ADR-003: Civil Date `YYYY-MM-DD` ở Core + Local-Noon ISO ở Adapter LBA
- **Trạng thái:** Đã phê duyệt & triển khai (`src/detect/dob.ts`, `src/validate.ts`, `src/adapters/lba.ts`).
- **Quyết định:** Toàn bộ lõi xử lý ngày sinh và kiểm tra khoảng tuổi sử dụng chuỗi civil date `'YYYY-MM-DD'` tính theo UTC. Chỉ tầng adapter `src/adapters/lba.ts` mới chuyển đổi sang ISO local-noon (`new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()`) để tương thích `dayjs` hiện có của LBA.
- **Lý do:** Loại bỏ hoàn toàn lỗi lệch ±1 ngày khi thiết bị người dùng chạy ở múi giờ khác Việt Nam (kiểm chứng tự động với `TZ=UTC` và `TZ=America/New_York`).

### ADR-004: `STOP AT HYBRID` — Không bật CRF làm mặc định ở v0.4
- **Trạng thái:** Đang có hiệu lực tại `3cfc7bf`.
- **Quyết định:** Giữ `useCrf: false` làm mặc định trong `parsePassengers()`. CRF 47.9 KB vẫn có sẵn qua cờ tùy chọn `useCrf: true` (và nút chuyển trong ứng dụng demo) phục vụ nghiên cứu và đối chiếu.
- **Bằng chứng định lượng (post-phantom scoring tại `3cfc7bf`):**
  - Trên `test_neon`: `hybrid+crf` chỉ tăng `+1.05 pp` PEM (`95% CI: [0.00, 2.73]`, `FAR -0.82 pp`) — chưa đạt ngưỡng cổng `+2.0 pp` và `CI_lo > 0`.
  - Trên `sealed_v2`: `hybrid+crf` giảm `-1.33 pp` PEM (`95% CI: [-2.82, 0.00]`, `FAR +0.52 pp`).
  - Trên `sealed` v1: `hybrid+crf` gần như không đổi (`+0.00 pp` PEM, `FAR -0.06 pp`).
- **Kết luận:** Nút thắt hiện tại là **độ đa dạng dữ liệu thật**, không phải việc thiếu CRF hay mô hình lớn hơn.

### ADR-005: Hoãn ExecuTorch / ONNX Runtime & Bác bỏ WSP cho Production
- **Trạng thái:** Đã phê duyệt (Round 2 Consensus; phần cấm pure-JS neural đã được cập nhật có điều kiện bởi **ADR-006** cho Track B `HierSepCNN_CRF`).
- **Quyết định:**
  - **Bác bỏ** Weight-Space Programming / Activation Steering (Gemma-270M, Qwen3.5-0.8B) vì không đáp ứng ràng buộc ≤ 1 MB độc lập và không phù hợp bài toán trích xuất lược đồ đóng không ảo giác.
  - **Không dùng** ONNX Runtime Mobile (phình 10–25 MB native, phá vỡ OTA) và **chưa đưa** `react-native-executorch` vào LBA ở giai đoạn 0 dữ liệu thật (không chạy Expo Go, kéo theo runtime C++).
  - **Tránh** chạy mô hình tuần tự (`BiLSTM`/`BiGRU`) bằng JS thuần trên Hermes vì chậm và không thắng ổn định `HierSepCNN_CRF` (xem kiểm chứng tại [06-track-b-neural-hiersepcnn-crf.md](06-track-b-neural-hiersepcnn-crf.md)).

### ADR-006: Track B Pure-TS INT8 `HierSepCNN_CRF` (Opt-in) & Dual-Track Disagreement Guard
- **Trạng thái:** Đang hoạt động tại **`0a27e72`** (opt-in tại `src/neural/index.ts`; mặc định `src/hybrid.ts` vẫn giữ `Rule v0.5`).
- **Quyết định:** Cho phép triển khai thử nghiệm **một mô hình neural song song thuần TypeScript** (`HierSepCNN_CRF`, `107,423` params, `132.7 KB` INT8 `PNR2`, 0 từ điển họ-tên-stopword, giữ `tryParseGds` + `validate.ts` xác định) và cung cấp **`applyDisagreementGuard(hybridRes, neuralRes)`**.
- **Bằng chứng định lượng (Iter 3 tại `0a27e72`, `0` cụm câu trùng `test_neon`, 100.000% 3-head parity):**
  - `test_neon`: Neural đạt `PEM 74.35%` (**`+3.14 pp`** vs Hybrid `71.20%`), `ValPEM 83.77%`, `DEM 95.27%`, `Hall = 0, Swaps = 0`.
  - `sealed_v2`: Neural đạt `PEM 64.22%` (**`+2.67 pp`** vs Hybrid `61.56%`), `ValPEM 85.11%` (`+3.11 pp`), `Count 95.00%`, `FAR 2.44%` (`-2.03 pp`), `Ph = 9` (giảm `79%` từ `43`).
  - `Dual-Track Guard` giảm `FAR` xuống **`0.78%`** (`test_neon`), **`1.17%`** (`sealed_v2`), và **`0.29%`** (`sealed_v1`).
  - Hiệu năng Node JIT sau bỏ tính thừa padding CharCNN: `p50 = 9.58 ms`, `p95 = 17.49 ms`; danh sách 200 khách: `622 ms`.
- **Vì sao chưa bật mặc định:** Cả 3 tập vẫn là dữ liệu giả lập (95% bootstrap CI của `PEM diff` vẫn cắt qua `0`) và chưa đo release **Hermes trên máy Android yếu thật**. Xem chi tiết đầy đủ tại [06-track-b-neural-hiersepcnn-crf.md](06-track-b-neural-hiersepcnn-crf.md).

### ADR-007: Track A v2 End-to-End Nitro C++20 (`parse()`, Dynamic `PNR2` v2, Zero JS Heuristics)
- **Trạng thái:** Đang hoạt động tại **`8db44fe`** (model **`v3.1`**, SHA-256 `8723985d...407a`, trên nền C++20 `aab36a7`; `packages/react-native/`, `models/hiersepcnn-v2/model.pnr2`).
- **Quyết định:** Đóng gói toàn bộ đường ống suy luận **zero-dependency C++20** trong Nitro Module `TinyAeroNer` (`@datacomvn/tiny-aero-ner`): `rawText → Tokenizer.cpp → Chunker (≤ 512) → Pnr2Engine.cpp (dynamic config, 4 heads gồm doc_type_head) → NativeParser.cpp (1-to-1 greedy Biaffine + CHỈ xác thực toán học lịch/CCCD/tuổi)` qua một hàm duy nhất `parse(rawText, flightDate?, today?)`. Loại bỏ hoàn toàn regex cue-word, `tryParseGds`, và hack `sameLine` ở runtime native. Phạm vi gói npm chỉ nhắm **React Native** (web dùng trực tiếp file trong `models/`).
- **Bằng chứng định lượng (`8db44fe` — `v3.1`):**
  - **7-benchmark zero-heuristic (`v3.1` vs `v2`, `1,040` tin):** tăng `PEM` 6/7 bộ (`multi_msg_paste`: **`78.7%`, `Count 100.0%`, `Ph = 0`, `Miss = 0`**; `sealed_v2`: **`70.9%`**; `sealed_v1`: **`58.2%`**; `neon_vn_shorthand`: **`79.3%`, `FAR 1.97%`**), giảm `FAR` 7/7 bộ, giảm `Ph` **`252 → 138` (`-45%`)**, giảm `Miss` **`15 → 13`**.
  - **Độ trễ & An toàn:** `-O3` arm64 `p50 = 0.93 – 6.44 ms`, JSI overhead `0.14 ms` trên iOS Simulator (số của `2.0.0`; sau tối ưu kernel `p50` còn `0.29 – 1.88 ms` trên 4 bộ đã đo lại, xem mục 7 tài liệu 07); ASan + UBSan `-Wall -Wextra -Werror` sạch (nền tảng `aab36a7` đạt 4-head parity `100.000%` & Gemini 4 Neon R3 `PASS`).
- **Rủi ro mở & lý do chưa bỏ `Rule v0.5`:** vẫn chỉ đo trên dữ liệu giả lập (`0` tin nhắn đại lý thật). Xem chi tiết tại [07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md).

### ADR-009: Ưu tiên giảm trường tự chấp nhận sai, chấp nhận hỏi lại nhiều hơn (Text NER C++)
- **Trạng thái:** Đã áp dụng ngày 2026-12-26 (nhánh `perf/pnr2-kernel-and-review-rules`), chưa phát hành npm. Model `v3.1` giữ nguyên, không train lại.
- **Quyết định:** Năm luật xác định trong `NativeParser.cpp`, chỉ đổi trạng thái chứ không đổi giá trị, không dùng từ khóa ngôn ngữ:
  1. Danh xưng trẻ em chung đi với ngày sinh dưới 2 tuổi thì nhận `INF`.
  2. Dán theo cột thì `COLUMN_PASTE_REVIEW`.
  3. CMND 9 số luôn `review` (`CMND_NO_LONGER_VALID`), đồng bộ với bộ đọc OCR.
  4. `P` + chữ + 7–8 số luôn `review`, kèm cách đọc bỏ chữ `P`.
  5. Tên không có ngày sinh và giấy tờ thì `review`, nếu khách khác cùng tin có dữ liệu.
- **Bằng chứng (7 bộ, `1,040` tin, `scripts/evaluate.ts`, `multi_msg_paste` đã sửa đáp án):**

| Bản | PEM | FAR | Cov |
|---|---:|---:|---:|
| `2.0.0` | `67.76%` | `6.24%` (`595`) | `87.97%` |
| Luật 1–2 | `71.00%` | `4.67%` (`432`) | `86.65%` |
| Luật 1–5 | `69.89%` | `3.92%` (`357`) | `85.96%` |

- **Đánh đổi:** Luật 3–5 bớt `75` trường sai, nhưng `70` trường đúng phải hỏi lại và `PEM` giảm `1.1 pp`. Phần giảm chủ yếu do đáp án mẫu vẫn coi CMND 9 số là hợp lệ.
- **Sửa dữ liệu đo:** `multi_msg_paste.jsonl` được sinh từ bản cũ của `scripts/build-multi-msg-eval.ts`: `20` tin có nhãn giấy tờ mâu thuẫn với số, và tên có dấu nháy viết khác các bộ còn lại. Đã sửa cách viết tên và sinh lại, nên số của bộ này không so trực tiếp được với các bảng cũ.
- **Hạn chế:** Các luật được chọn sau khi xem lỗi trên chính các bộ này, và toàn bộ vẫn là dữ liệu tổng hợp. Cần tin nhắn thật để xác nhận.

### ADR-010: Tự điền giới tính theo số CCCD
- **Trạng thái:** Đã duyệt và áp dụng ngày 2026-12-26 (nhánh `perf/pnr2-kernel-and-review-rules`), chưa phát hành npm. Thay quy tắc cũ "giới tính từ CCCD luôn `review`".
- **Quyết định:** Khi khách không ghi giới tính, lấy từ chữ số thứ 4 của CCCD và đi theo trạng thái của chính số đó:
  - **Text NER (C++ và TS):** `documentCode` được chấp nhận thì `gender` là `accepted`, `source: 'cccd'`. Số đang `review` (lệch năm sinh, mã tỉnh lạ, dán theo cột, mất số 0 đầu) thì `gender` vẫn `review` với `CCCD_INFERRED_GENDER`.
  - **Excel:** ô giới tính trống hoặc không có cột thì điền theo CCCD đủ 12 số, đúng mã tỉnh và không lệch năm sinh. Ô có chữ nhưng không đọc được thì để trống như cũ.
  - **OCR / giấy tờ:** QR, MRZ hoặc chữ in thiếu giới tính thì điền giá trị nhưng giữ `review`.
  - Danh xưng trái với CCCD vẫn là `CCCD_GENDER_MISMATCH` (`review`).
- **Bằng chứng (`1,040` tin, model `v3.1`):** `101` khách đổi trạng thái giới tính, không trường nào khác thay đổi. `100` khách có giới tính đúng, `0` sai, `1` là tên nhận nhầm từ dòng email. `91` khách không còn phải kiểm tra.

| Cách tính | Bản | PEM | FAR | Cov |
|---|---|---:|---:|---:|
| Đáp án gốc | Trước | `69.89%` | `3.92%` (`357`) | `85.96%` |
| Đáp án gốc | Sau | `71.53%` | `4.14%` (`381`) | `86.72%` |
| Đáp án theo quy tắc mới | Trước | `68.93%` | `3.87%` (`352`) | `86.01%` |
| Đáp án theo quy tắc mới | Sau | `72.92%` | `3.84%` (`353`) | `87.00%` |

- **Cách đọc bảng:** Đáp án gốc có một phần yêu cầu giới tính suy từ CCCD phải ở `review`, nên điền đúng vẫn bị tính là sai. "Đáp án theo quy tắc mới" bỏ yêu cầu đó cho khách có CCCD 12 số không bị gắn `review`; chỉ áp dụng lúc chấm, không sửa file dữ liệu.

### ADR-011: Nắn phẳng giấy tờ và đọc lại dòng MRZ bằng model FastMRZ
- **Trạng thái:** Đã duyệt và áp dụng ngày 2026-12-26 (nhánh `perf/pnr2-kernel-and-review-rules`), chưa phát hành npm.
- **Bối cảnh:** Ảnh chụp nghiêng, xa hoặc mờ làm Apple Vision / ML Kit đọc sai dòng MRZ, nhất là ký tự `<`, nên nhiều ảnh phải nhập tay. Quy tắc cũ cấm mọi model OCR ngoài hệ điều hành.
- **Quyết định (người dùng duyệt ngày 2026-12-26):**
  - Khi lượt đầu không thấy QR: nắn phẳng, phóng to giấy tờ rồi đọc lại QR và chữ. iOS dùng Vision + Core Image. ML Kit trên Android không tìm được khung giấy tờ trong ảnh có sẵn, nên chỉ xoay, cắt và phóng to theo góc dòng chữ; ảnh chụp mới có thể dùng màn quét của Google qua `openDocumentScanner()`.
  - Thêm **một ngoại lệ duy nhất** cho lệnh cấm model OCR: model đọc dòng MRZ của FastMRZ (Apache-2.0, 600.166 tham số), đổi sang INT8 (`assets/mrz_ocr.bin`, 606.420 byte) và chạy bằng `cpp/MrzReader.cpp`. Không dùng ONNX Runtime.
  - Model chỉ cung cấp chữ. Số kiểm tra, đối chiếu tên và số in, cùng quyết định `accepted`/`review` vẫn ở `src/id-doc/`.
- **Kết quả đo:** ảnh **mô phỏng**, giấy tờ giả, chạy bằng đúng mã native của thư viện: Vision trên macOS, và ML Kit trên máy ảo Android 17. Đúng nghĩa là số giấy tờ, họ tên và ngày sinh đều đúng.

| Ảnh MRZ (mặt sau CCCD + hộ chiếu) | Nền tảng | Trước | + Nắn phẳng | + Nắn phẳng + MRZ | Tự nhận sai |
|---|---|---|---|---|---|
| Bộ thường (144 ảnh) | iOS (Vision) | 119 | 139 | **144** | 0 |
| | Android (ML Kit) | 71 | 79 | **143** | 0 |
| Bộ khó: nghiêng, lóa, nhòe, 900 px (120 ảnh) | iOS (Vision) | 50 | 61 | **102** | 0 |
| | Android (ML Kit) | 12 | 20 | **93** | 0 |

- **Khi các cách đọc hòa điểm:** lấy bản của model, vì OCR hệ điều hành hay biến `<` thành chữ rồi dính vào tên; trừ khi dòng tên của model có chữ số. Luật này chọn trên chính các ảnh ở bảng trên.
- **Cách đo Android:** máy ảo không có Play Store nên không tải được model ML Kit; bản đo gắn thêm model ML Kit vào APK bằng script tạm, không nằm trong repo. Màn quét của Google chưa chạy được trên máy ảo này.
- **Giới hạn:** ảnh lóa che mất chữ vẫn không đọc được. Mặt trước CCCD có QR nhòe hoặc ảnh 900 px không cải thiện: iOS đúng 5/20 mỗi nhóm và hầu hết phải xem lại, Android 0/20. Chưa đo trên điện thoại và giấy tờ thật; cổng kiểm tra giấy tờ thật ở ADR-008 vẫn giữ nguyên.

---

## 2. Tiêu chí nâng cấp có điều kiện (Pre-Registered Escalation Criteria)

Mọi bước nâng cấp mô hình tiếp theo đều phải vượt qua các **cổng định lượng tiền đăng ký** trên **dữ liệu thật đã được sự đồng ý và ẩn danh (consented anonymized real agent messages)** — không quyết định dựa trên dữ liệu tổng hợp.

```mermaid
flowchart LR
    G0["Hiện tại v0.4<br/>Pure-TS Hybrid mặc định<br/>(0 real messages)"] -->|"Thu thập >= 200-500<br/>tin thật đã ẩn danh"| G1["Gate 1: Ship CRF?<br/>Đo trên real held-out"]
    G1 -->|"Đạt: FAR <= 0 và<br/>PEM >= +2 pp (CI_lo > 0)<br/>hoặc Cov >= +5 pp (CI_lo > 0)"| SHIP_CRF["Bật useCrf: true mặc định<br/>(Pure-TS, vẫn 0 KB native, OTA-safe)"]
    G1 -->|"Chưa đạt"| STAY_HYB["Giữ Hybrid + cải thiện luật<br/>& sửa nợ P1-P2"]
    SHIP_CRF -->|"Có >= 500-1,000 tin thật<br/>& lỗi ngữ cảnh >= 3 pp"| G2["Gate 2: Offline Neural Bake-off<br/>CharCNN-BiGRU-CRF vs Dilated-CNN<br/>(~41K-145K params, INT8)"]
    G2 -->|"Thắng Hybrid/CRF >= +2 pp PEM<br/>trên real held-out & FAR <= 0"| G3["Gate 3: Native Runtime<br/>Custom C++ / JSI Nitro Module<br/>(hoặc ExecuTorch .pte dev build)"]
    G2 -->|"Không thắng đủ ngưỡng"| KEEP_TS["Giữ Pure-TS Hybrid / CRF"]
```

### Bảng tóm tắt điều kiện từng cổng

| Cổng nâng cấp | Điều kiện dữ liệu tối thiểu | Điều kiện phân tích lỗi | Ngưỡng định lượng bắt buộc | Đóng gói triển khai |
|---|---|---|---|---|
| **Gate 1: Bật CRF mặc định (`useCrf: true`)** | $\ge 200$ tin nhắn đại lý thật đã ẩn danh (chia train/held-out tách biệt hoàn toàn theo thời gian/đại lý) | Độ chênh `TS vs Python` $\ge 99.5\%$ trên live `extractSequenceFeatures` | $\Delta\text{FAR} \le 0$ **VÀ** ($\Delta\text{PEM} \ge +2.0\text{ pp}$ với $\text{CI}_{\text{lo}} > 0$ **HOẶC** $\Delta\text{Cov} \ge +5.0\text{ pp}$ với $\text{CI}_{\text{lo}} > 0$) | Pure-TS (`≤ 150 KB` binary), vẫn tương thích RevoPush OTA |
| **Gate 2: Chạy bake-off Tiny Neural offline** | $\ge 500\text{–}1{,}000$ tin nhắn đại lý thật đã ẩn danh | Phân tích lỗi chứng minh $\ge 3\text{ pp}$ lỗi còn lại là **lỗi ngữ cảnh thực sự** vượt ngoài luật + cửa sổ CRF $\pm 2$ (không phải lỗi rule/parser đơn giản) | So sánh offline `CharCNN-BiGRU-CRF` và `Dilated-CNN` (~41K–145K params) trên cùng split real held-out; phải thắng Hybrid/CRF $\ge +2.0\text{ pp}$ PEM với $\text{CI}_{\text{lo}} > 0$, $\Delta\text{FAR} \le 0$, `Hall = 0` | Chỉ chạy thử nghiệm Python offline trước khi đụng native |
| **Gate 3: Đưa Tiny Neural lên thiết bị (Mobile Production)** | Vượt qua Gate 2 trên real held-out | Đã đo thực tế trên thiết bị Android tầm thấp (Hermes release build) | Độ trễ thực tế $\le 15\text{ ms}$ / batch 10 khách, dung lượng model INT8 $\le 250\text{ KB}$, và chấp nhận đánh đổi không cập nhật kernel qua OTA | **Ưu tiên custom C++/JSI Nitro module** (nhẹ, không phình runtime); chỉ cân nhắc ExecuTorch `.pte` nếu LBA đã sẵn sàng dùng dev build và chia sẻ runtime cho bài toán AI khác (như OCR giấy tờ) |

---

## 3. Lộ trình sản phẩm & nghiên cứu đề xuất

### Lộ trình phát hành & Chiến lược đóng gói (`1` package duy nhất)
- **`v1` (`1.0.x`, npm hiện có `1.0.0`):** **Text NER** (chat, paste nhiều tin, bảng text, GDS/PNR).
- **`v1-extend`** *(model `.pnr2` hoán đổi trên `1.x`)*: Bổ sung tách **thông tin liên lạc** và **thông tin xuất hóa đơn**.
- **`v2` (`2.x`, trên nhánh `main` — xem [ADR-008](08-v2-lean-ocr-excel-spec.md)):** **1 package duy nhất `@datacomvn/tiny-aero-ner`** (`packages/react-native/` + `example/` bên trong) gồm **Text NER C++20 + import Excel `.xlsx` (`fflate`, không tách `/excel`) + OCR/QR native siêu nhẹ** (Apple Vision `~0 KB` iOS / Android ML Kit unbundled `~0.46 MB`, upscale QR 3× cho ảnh nhỏ, nắn phẳng giấy tờ và model dòng MRZ `~0.6 MB`, xem ADR-011) + parser QR/MRZ & fallback chữ in thuần TS (`ocr-text` luôn `review`, bổ sung `issueDate`, `issuePlace`, `placeOfOrigin` với provenance từng trường; hỗ trợ CCCD 2021, Căn cước 2024, hộ chiếu VN & quốc tế).
- **`v2-extend`** *(model `.pnr2` hoán đổi trên `2.x`)*: Bổ sung tách **thông tin liên lạc** và **thông tin xuất hóa đơn** cho luồng `v2`.
- **Chiến lược phân phối & định hướng phát triển (chốt cuối cùng):**
  - Hợp nhất toàn bộ vào **1 package npm duy nhất `@datacomvn/tiny-aero-ner`** (không tách riêng gói OCR, không tách `/excel`).
  - Đổi khả năng trích xuất (`passengers` vs `extended`) bằng file nhị phân `.pnr2` qua cùng API `loadModel()` + `parse()`, tránh bẫy SemVer của prerelease tag như `^1.0.0-extend` (`1.0.0-extend < 1.0.0`).
  - Kiểm tra metadata model trước khi nạp bằng `readPnr2HeaderMeta()` (không cần sửa runtime C++).
  - App mẫu thống nhất nằm tại `packages/react-native/example/` để demo trọn bộ 4 tab (`Text NER`, `Excel`, `OCR / ID`, `Số liệu`).

### Ưu tiên nghiên cứu & kiểm định kỹ thuật (theo ROI)

1. **Giai đoạn A — Dọn sạch nợ kỹ thuật P1 trước khi tích hợp LBA (không cần dữ liệu mới):**
   - Tách entry point để chế độ `hybrid` mặc định không static-import `weights.generated.ts` (tiết kiệm `64.1 KB` JS).
   - Nâng cấp `test/crf-parity.test.ts` chạy end-to-end từ văn bản thô qua `tokenize()` + `extractSequenceFeatures()`.
   - Bổ sung cơ chế an toàn khi bỏ trống `flightDate` (cảnh báo hoặc không silent-accept `type` gần ranh giới tuổi 2/12).
   - Nâng cấp `scripts/evaluate.ts`: ghép cặp hành khách theo nội dung (bipartite alignment), chấm thêm `surname`/`givenName`, kiểm tra hallucination cho `fullName`, và thống nhất chính sách `column_paste` giữa `sealed` v1 & v2.
   - Đồng bộ `CCCD_DOB_MISMATCH` cho trường `birthday` trong `src/parsers/table.ts`.
2. **Giai đoạn B — Thu thập dữ liệu thực tế có kiểm soát & ẩn danh (ROI cao nhất):**
   - Thu thập 200–500 tin nhắn đặt vé thật (đã xin consent & thay thế PII thật bằng PII giả cùng cấu trúc/độ dài/dấu thanh) làm tập `real_dev` và `real_heldout` mới.
   - Đo lại baseline `hybrid` và `hybrid+crf` trên `real_heldout` để kiểm định Gate 1 một cách trung thực.
3. **Giai đoạn C — Tích hợp có kiểm soát vào LBA:**
   - Khắc phục các lỗi ứng dụng đã xác minh trong [docs/app-integration-notes.md](../app-integration-notes.md) (bỏ tiền xử lý hạ chữ/bỏ dấu, sửa bug `Gender.FEMALE === 0`, ghép slot theo `type`, xóa field cũ khi dán lại, thêm UI xác nhận badge `review`).
   - Triển khai `hybrid` mặc định qua RevoPush OTA và đo latency thực tế trên thiết bị Android tầm thấp.

---

## 4. Danh mục tài liệu tham khảo chuẩn hóa

1. **Lafferty, J., McCallum, A., & Pereira, F. (2001).** *Conditional Random Fields: Probabilistic Models for Segmenting and Labeling Sequence Data.* ICML 2001.
2. **Collins, M. (2002).** *Discriminative Training Methods for Hidden Markov Models: Theory and Experiments with Perceptron Algorithms.* EMNLP 2002.
3. **Huang, Z., Xu, W., & Yu, K. (2015).** *Bidirectional LSTM-CRF Models for Sequence Tagging.* arXiv:1508.01991.
4. **Lample, G., Ballesteros, M., Subramanian, S., Kawakami, K., & Dyer, C. (2016).** *Neural Architectures for Named Entity Recognition.* NAACL-HLT 2016.
5. **Hinton, G., Vinyals, O., & Dean, J. (2015).** *Distilling the Knowledge in a Neural Network.* arXiv:1503.02531.
6. **Chotu-TTS v0.3:** Tham chiếu mô hình sinh giọng nói siêu nhỏ chuyên miền (~792K tham số, < 1 MB sau lượng tử hóa INT8) — phân tích giới hạn chuyển giao sang extractive NER.
7. **Weight-Space Programming & Steering References:**
   - Neeze (`gemma-3-270m-it-vi-steer`): điều hướng tầng 16 trên mô hình chủ Gemma 268M.
   - MIT `Qwen3.5-0.8B` weight editing trên MATH-500 và phân tích phản biện về vai trò của cấu hình suy luận (`arxiv:2612.05890`).
8. **Mobile ML Runtimes:** Software Mansion `react-native-executorch` (v1.0.0), ONNX Runtime Mobile, Meta Hermes JS Engine, và RevoPush (`@revopush/react-native-code-push 2.6.3`).
9. **Tài liệu nội bộ liên quan:**
   - [docs/archive/wsp-feasibility.md](../archive/wsp-feasibility.md) — Memo đánh giá WSP & tiny model (Round 2).
   - [docs/app-integration-notes.md](../app-integration-notes.md) — 9 ghi chú tích hợp bắt buộc cho ứng dụng LBA.
