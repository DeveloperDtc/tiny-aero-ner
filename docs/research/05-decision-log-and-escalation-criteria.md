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
- **Quyết định:** Mọi trường đầu ra đều đi kèm trạng thái `{accepted, review, missing}`, `reasons`, `alternatives`, và `span` gốc. Trường `PassengerResult.data` chỉ chứa các giá trị `accepted`; các trường mơ hồ (`BARE_P_PASSPORT_AMBIGUOUS`, `COLUMN_PASTE_REVIEW`, `CCCD_DOB_MISMATCH`, `CCCD_INFERRED_GENDER`, `PAX_TYPE_AGE_MISMATCH`, `CHD_OR_INF_AMBIGUOUS`...) bị đẩy sang `review` để giao diện xác nhận trước khi ghi vào form đặt vé.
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
- **Trạng thái:** Đang hoạt động tại **`aab36a7`** (`packages/react-native/`, `models/hiersepcnn-v2/model.pnr2`).
- **Quyết định:** Đóng gói toàn bộ đường ống suy luận **zero-dependency C++20** trong Nitro Module `TinyAeroNer` (`@datacomvn/tiny-aero-ner`): `rawText → Tokenizer.cpp → Chunker (≤ 512) → Pnr2Engine.cpp (dynamic config, 4 heads gồm doc_type_head) → NativeParser.cpp (1-to-1 greedy Biaffine + CHỈ xác thực toán học lịch/CCCD/tuổi)` qua một hàm duy nhất `parse(rawText, flightDate?, today?)`. Loại bỏ hoàn toàn regex cue-word, `tryParseGds`, và hack `sameLine` ở runtime native. Phạm vi gói npm chỉ nhắm **React Native** (web dùng trực tiếp file trong `models/`).
- **Bằng chứng định lượng (`aab36a7`):**
  - **4-head parity PyTorch INT8 ↔ C++20:** `100.000%` (BIO `1,832/1,832`, Title `54/54`, Link `177/177`, DocType `53/53`); **Tokenizer C++ ↔ TS:** `984/984` tin (`43,041` tokens, `132/132` VN NFD→NFC).
  - **Zero-heuristic 6-benchmark (`v2` `516.8 KB` vs `v1` `132.7 KB`):** `v2` tăng `PEM` 5/6 bộ (`test_neon`: `68.1 → 73.8%`, `sealed_v1`: `49.6 → 56.3%`, `sealed_v2`: `54.7 → 67.3%`, `multi_msg_paste`: `57.1 → 75.9%`, `opus_hard_cases`: `32.4 → 38.2%`; `neon_hard_cases`: `56.6%`).
  - **Độ trễ & An toàn:** `-O3` arm64 `p50 = 0.93 – 6.41 ms`, JSI overhead `0.14 ms` trên iOS Simulator; kiểm toán **Gemini 4 Neon 3 vòng: `PASS`** (0 P0, 0 P1, ASan + UBSan `-Wall -Wextra -Werror` sạch).
- **Rủi ro mở & lý do chưa bỏ `Rule v0.5`:** `v2` vẫn chỉ đo trên dữ liệu giả lập (`0` tin nhắn đại lý thật) và sinh nhiều khách ảo (`Ph`) hơn trên câu hội thoại OOD (`opus_hard_cases`: `Ph = 106`). Xem chi tiết tại [07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md).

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

## 3. Lộ trình nghiên cứu & hoàn thiện đề xuất (Ưu tiên theo ROI)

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
   - Khắc phục 6 lỗi ứng dụng đã xác minh trong [docs/app-integration-notes.md](../app-integration-notes.md) (bỏ tiền xử lý hạ chữ/bỏ dấu, sửa bug `Gender.FEMALE === 0`, ghép slot theo `type`, xóa field cũ khi dán lại, thêm UI xác nhận badge `review`).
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
