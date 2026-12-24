# 04. Thực nghiệm, Benchmark & Phân tích Lỗi

Tài liệu này là **bản lưu chuẩn lịch sử** cho toàn bộ số liệu thực nghiệm tại commit **`3cfc7bf` (`v0.4`)**, đồng thời phân tách minh bạch với các số liệu trước khi bật phantom passenger scoring. Số liệu mới nhất cho Track B (`v1`) và Track A (`v2`, Nitro C++20 `aab36a7`) xem tại [06-track-b-neural-hiersepcnn-crf.md](06-track-b-neural-hiersepcnn-crf.md) và [07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md).

---

## 1. Giao thức đánh giá & định nghĩa chính xác các chỉ số (`scripts/evaluate.ts`)

Bộ chấm điểm đánh giá trên 6 trường lõi `COMPARE_FIELDS = ['fullName', 'birthday', 'gender', 'type', 'documentType', 'documentCode']` (chưa chấm riêng `surname`/`givenName`).

| Chỉ số | Tên đầy đủ | Định nghĩa tính toán chính xác trong `scripts/evaluate.ts` |
|---|---|---|
| **PEM** | Passenger Exact Match | Tỷ lệ hành khách gold có **tất cả** 6 trường khớp chính xác: trường thường phải `accepted` đúng giá trị; trường trong `reviewFields` phải ở trạng thái `review` (không silent accept). |
| **ValPEM** | Value-level PEM | Tỷ lệ hành khách gold có giá trị (`fields[f].value ?? data[f]`) khớp với gold trên các trường có nhãn, bất kể trạng thái là `accepted` hay `review` (đo chất lượng trích xuất để người dùng bấm xác nhận nhanh). |
| **DEM** | Document Exact Match | Tỷ lệ hành khách có giấy tờ trong gold khớp cả `documentType` và `documentCode` (hoặc chuyển sang `review` đúng khi gold yêu cầu review giấy tờ). |
| **Count** | Count Accuracy | Tỷ lệ tin nhắn có `preds.length === goldPax.length`. |
| **Cov** | Coverage | $\text{acceptedFields} / \text{goldFields} \times 100\%$ (tổng số trường được hệ thống xuất ở trạng thái `accepted` chia cho tổng số trường có trong gold). |
| **FAR** | False Accept Rate | $\text{wrongAcceptedFields} / \text{acceptedFields} \times 100\%$. **Từ `3cfc7bf`**, toàn bộ trường `accepted` thuộc các hành khách ảo (`Ph`) đều bị cộng vào cả tử số lẫn mẫu số. |
| **Hall** | Hallucinations | Số trường `documentCode` ở trạng thái `accepted` mà chuỗi chữ-số chuẩn hóa không xuất hiện như chuỗi con trong văn bản gốc. |
| **Swaps** | Cross-Passenger Swaps | Số trường `birthday` hoặc `documentCode` ở trạng thái `accepted` của khách $i$ bị gán sai nhưng lại khớp đúng giá trị gold của một khách $j \neq i$ trong cùng tin nhắn. |
| **Ph** | Phantom Passengers | Tổng số hành khách dư $\sum \max(0, |\text{preds}| - |\text{gold}|)$ bị sinh ảo. |

### Kiểm định ý nghĩa thống kê & Cổng quyết định tiền đăng ký (Pre-Registered Gate)
- **Paired Cluster Bootstrap:** Lấy mẫu lại có hoàn lại **2,000 lần** ở cấp tin nhắn (message-clustered) với PRNG cố định (LCG seed `123456789`) để tính khoảng tin cậy 95% (`[2.5%, 97.5%]`) cho hiệu `hybrid+crf - hybrid` trên `PEM` và `Cov`, cùng hiệu điểm trên `FAR`.
- **Luật cổng (Gate Rule):** Chỉ bật CRF mặc định (`useCrf = true`) khi và chỉ khi:

$$\Delta\text{FAR} \le 0 \quad \land \quad \Big((\Delta\text{PEM} \ge +2.0\text{ pp} \land \text{CI}_{\text{lo}}(\Delta\text{PEM}) > 0) \;\lor\; (\Delta\text{Cov} \ge +5.0\text{ pp} \land \text{CI}_{\text{lo}}(\Delta\text{Cov}) > 0)\Big)$$

---

## 2. Kết quả chính thức tại commit `3cfc7bf` (ĐÃ bật Phantom Scoring)

> [!NOTE]
> Toàn bộ bảng ở mục 2 được chạy trực tiếp bằng `node scripts/evaluate.ts` trên mã nguồn commit `3cfc7bf`, nơi **mọi trường `accepted` của hành khách ảo (`Ph`) đều bị tính phạt vào `FAR`**. Tất cả dataset đều là synthetic / AI-authored (xem [03-datasets-methodology-and-anti-leakage.md](03-datasets-methodology-and-anti-leakage.md)).

### 2.1. Tập Zalo đời thường giả lập — `data/realistic/test_neon.jsonl` (`100 msgs / 191 pax`)

| Engine | PEM | ValPEM | DEM | Count | Cov | FAR (sai / tổng accepted) | Hall | Swaps | Ph |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` | `0.52%` | `0.52%` | `15.54%` | `29.00%` | `75.75%` | `81.96%` (645/787) | `9` | `104` | `137` |
| `hybrid` *(mặc định)* | `70.68%` | `79.58%` | `89.19%` | `86.00%` | `93.46%` | `8.34%` (81/971) | `0` | `10` | `18` |
| `hybrid+crf` *(47.9 KB)* | **`71.73%`** | **`81.15%`** | `89.19%` | `86.00%` | `93.46%` | **`7.52%`** (73/971) | `0` | `10` | `18` |

- **Paired Bootstrap (`hybrid+crf - hybrid`, 2,000 resamples):**
  - `PEM diff`: `+1.05 pp` (`95% CI: [0.00, 2.73]`)
  - `Cov diff`: `+0.00 pp` (`95% CI: [0.00, 0.00]`)
  - `FAR diff`: `-0.82 pp`
  - **Kết luận cổng:** **`GATE: STOP AT HYBRID`** *(Cải thiện dương và cắt 8 lỗi false accept, nhưng chưa vượt ngưỡng `+2.0 pp` và `CI_lo = 0.00` không dương chặt)*.

### 2.2. Tập Edge-case — `data/sealed_v2.jsonl` (`300 msgs / 450 pax`)

| Engine | PEM | ValPEM | DEM | Count | Cov | FAR (sai / tổng accepted) | Hall | Swaps | Ph |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` | `2.22%` | `2.89%` | `34.76%` | `62.67%` | `78.51%` | `57.43%` (1043/1816) | `25` | `72` | `221` |
| `hybrid` *(mặc định)* | **`63.11%`** | **`83.33%`** | `84.15%` | `89.67%` | `83.35%` | **`5.65%`** (109/1928) | `0` | `2` | **`41`** |
| `hybrid+crf` *(47.9 KB)* | `61.78%` | `81.78%` | `84.15%` | `89.67%` | `83.40%` | `6.17%` (119/1929) | `0` | `2` | `42` |

- **Paired Bootstrap (`hybrid+crf - hybrid`, 2,000 resamples):**
  - `PEM diff`: `-1.33 pp` (`95% CI: [-2.82, 0.00]`)
  - `Cov diff`: `+0.04 pp` (`95% CI: [0.00, 0.14]`)
  - `FAR diff`: `+0.52 pp`
  - **Kết luận cổng:** **`GATE: STOP AT HYBRID`** *(CRF làm giảm nhẹ PEM và tăng FAR trên tập edge-case tổng hợp)*.

### 2.3. Tập Tham chiếu lịch sử — `data/sealed.jsonl` v1 (`300 msgs / 419 pax`)

| Engine | PEM | ValPEM | DEM | Count | Cov | FAR (sai / tổng accepted) | Hall | Swaps | Ph |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `legacy` | `10.02%` | `14.08%` | `40.43%` | `73.00%` | `80.23%` | `46.55%` (816/1753) | `14` | `54` | `185` |
| `hybrid` *(mặc định)* | `57.52%` | `89.98%` | `93.01%` | `96.33%` | `82.43%` | `2.94%` (53/1801) | `0` | `6` | `9` |
| `hybrid+crf` *(47.9 KB)* | `57.52%` | **`90.21%`** | `93.01%` | `96.33%` | `82.43%` | **`2.89%`** (52/1801) | `0` | `6` | `9` |

- **Paired Bootstrap (`hybrid+crf - hybrid`, 2,000 resamples):**
  - `PEM diff`: `+0.00 pp` (`95% CI: [0.00, 0.00]`)
  - `Cov diff`: `+0.00 pp` (`95% CI: [0.00, 0.00]`)
  - `FAR diff`: `-0.06 pp`
  - **Kết luận cổng:** **`GATE: STOP AT HYBRID`**.

---

## 3. Lịch sử tiến hóa v0.1 → v0.4 (Tách bạch chế độ chấm điểm)

> [!WARNING]
> Từ `v0.1` đến `v0.3`, bộ chấm điểm **chưa** tính các trường `accepted` của khách ảo (`Ph`) vào `FAR` và `Cov`. Khi bật phantom scoring ở `v0.4` (`3cfc7bf`), `FAR` trở nên khắt khe và trung thực hơn (ví dụ `legacy` trên `test_neon` tăng từ `70.84%` lên `81.96%` do `137` khách ảo; `hybrid` trên `sealed_v2` tăng từ `2.66%` lên `5.65%` do `41` khách ảo). Không so sánh ngang `FAR` giữa hai chế độ.

| Phiên bản | Chế độ chấm điểm | Thay đổi kiến trúc chính | Kết quả tiêu biểu của `hybrid` (mặc định) | Kết quả tiêu biểu của `hybrid+crf` | Kích thước CRF |
|---|---|---|---|---|---|
| **`v0.1.0`** *(archive)* | Pre-phantom | Kiến trúc Hybrid nền tảng + CRF 9-tag đầu tiên | `sealed` v1: PEM `50.12%`, DEM `79.33%`, FAR* `6.85%` | `sealed` v1: PEM `53.70%`, DEM `88.15%`, FAR* `3.66%` | `2.9 KB` (`436` entries) |
| **`v0.2`** *(archive)* | Pre-phantom | Thêm `parsers/gds.ts` & `parsers/table.ts`, conservative CRF fusion, LTF-CV trên 16 template | `sealed_v2`: PEM `59.78%`, ValPEM `74.00%`, FAR* `5.98%` | `sealed_v2`: PEM `56.67%`, ValPEM `70.67%`, FAR* `7.00%` | `37.8 KB` (`6,396` entries) |
| **`v0.3`** *(archive)* | Pre-phantom | Orphan noise pruning, email/footer masking, kinship VN, trộn `train_neon ×20` | `test_neon`: PEM `68.06%`, ValPEM `76.96%`, FAR* `5.45%` | `test_neon`: PEM `68.59%`, ValPEM `78.01%`, FAR* `4.92%` | `47.9 KB` (`8,112` entries) |
| **`v0.4`** *(`3cfc7bf`)* | **Post-phantom (hiện hành)** | Sửa toàn bộ P0/P1 từ Opus 5.6 review, BIO-masked Forward-Backward, bật phantom scoring, zero-skew CRF retrain | `test_neon`: PEM **`70.68%`**, ValPEM **`79.58%`**, FAR **`8.34%`** (Ph `18`)<br/>`sealed_v2`: PEM **`63.11%`**, ValPEM **`83.33%`**, FAR **`5.65%`** (Ph `41`) | `test_neon`: PEM **`71.73%`**, ValPEM **`81.15%`**, FAR **`7.52%`** (Ph `18`)<br/>`sealed_v2`: PEM **`61.78%`**, ValPEM **`81.78%`**, FAR **`6.17%`** (Ph `42`) | `47.9 KB` (`8,112` entries) |

*\* Ký hiệu `FAR*` chỉ số đo lịch sử pre-phantom scoring (chưa phạt khách ảo).*

---

## 4. Benchmark độ trễ, kích thước & kiểm chứng runtime

### 4.1. Đo đạc chính thức tại `3cfc7bf` (`node scripts/bench.ts`)
Môi trường: **Node `v24.12.0` (`arm64`, Apple M2)**, 200 vòng lặp sau 20 vòng warmup trên batch 10 hành khách hỗn hợp.

| Engine | Batch 10 khách `p50` | Batch 10 khách `p95` | Batch 10 khách `p99` | Trung bình `p95` / khách | Kích thước model raw |
|---|---:|---:|---:|---:|---:|
| `hybrid` | **`0.14 ms`** | **`0.27 ms`** | `0.31 ms` | **`0.03 ms`** | `0 KB` *(xem mục nợ #1)* |
| `hybrid+crf` | `0.87 ms` | `1.08 ms` | `1.90 ms` | `0.11 ms` | `47.9 KB` (`49,012 B`) |

### 4.2. Số liệu tham chiếu lịch sử `node --jitless` (Hermes proxy, chưa đo lại trên v0.4)
- Từ `v0.1`/`v0.2` trên Apple M2 `node --jitless`: `hybrid` đạt `p95/pax = 0.11–0.13 ms`; `hybrid+crf` đạt `p95/pax = 1.02–1.31 ms`.
- Tham chiếu kiến trúc (Round 1, 60 tokens, p50 trên `node --jitless`): Sparse CRF **2.2 ms** vs BiLSTM `h=32` JS **49.5 ms** vs BiLSTM `h=64` JS **163 ms**.
- **Lưu ý trung thực:** Độ trễ thực tế trên thiết bị Android tầm thấp chạy Hermes release build chưa được đo trực tiếp.

### 4.3. Kiểm thử tự động & tương thích Hermes / Expo tại `3cfc7bf`
- **Unit & Regression Tests:** `TZ=UTC npm test && TZ=America/New_York npm test` → **45 / 45 PASS** (trên cả 2 múi giờ).
- **TS vs Python Int8 CRF Parity:** **`99.602%` (`3,507 / 3,521` tokens)**.
- **Biên dịch Hermes (`scripts/check-hermes.sh`):** **19 / 19 JS modules** biên dịch bằng `hermesc` của LBA (read-only) với **0 lỗi**.
- **Demo Expo lịch sử (SDK 58, đã thay bằng `packages/react-native/example/` bare RN `0.89.1`):** 630 modules đóng gói thành `1.8 MB` `.hbc`, **0 lỗi**.

---

## 5. Ablation tiêu biểu: Truy nguyên lỗi giảm −1.05 pp ở bản special-names

Trong đợt bổ sung hỗ trợ tên dân tộc thiểu số Việt Nam, điểm `PEM` bất ngờ tụt **`-1.05 pp`**. Giả thuyết ban đầu nghi ngờ điều kiện xử lý chữ cái `f === 'a'` (dùng cho `A Sủ`, `Sùng A Phủ`) gây nhiễu.

Phân tích ablation chứng minh điều ngược lại:
- **Nguyên nhân thực sự KHÔNG phải `f === 'a'`**, mà là việc thêm 3 từ **`mua`**, **`chang`**, **`nay`** vào từ điển `VN_SURNAMES` (`src/lexicon.ts`).
- Ba từ này va chạm trực tiếp với từ ngữ giao tiếp đặt vé phổ biến nhất bằng tiếng Việt (`mua vé`, `chặng bay`, `hôm nay` / `đoàn này`), khiến bộ phát hiện tên coi các từ văn xuôi là họ Việt Nam hợp lệ.
- **Khắc phục tại `3cfc7bf`:** Gỡ `mua`, `chang`, `nay` khỏi `VN_SURNAMES` (giữ các họ dân tộc không trùng nghĩa như `sung`, `ksor`, `siu`, `puih`, `kpa`, `eban`, `nie`, `mlo`, `bkrong`, `cham`, `ro`, `bling`) và xử lý riêng tên kiểu `Mùa A Sinh`, `Chàng...` theo mẫu có chữ đệm `A` trong `isStopWord()`. Kết quả khôi phục toàn bộ điểm số bị mất.

---

## 6. Tổng hợp Opus 5.6 Code Review: Đã khắc phục vs Nợ kỹ thuật còn tồn đọng

### 6.1. Các lỗi P0 / P1 đã khắc phục và khóa test tại `3cfc7bf`
1. **`Hân` vs `hạn`:** Không còn đánh mất DOB đứng ngay sau tên `Hân` (`Bùi Thị Ngọc Hân 17/12/1987`).
2. **Họ `Đoàn`:** Không còn cắt mất họ `Đoàn` trong `Đoàn Văn Hậu` (vẫn lọc đúng `đoàn khách`).
3. **Tên viết thường:** Giữ nguyên `nguyen van an`, `trần thị hoa`, `tran thi lan`.
4. **Tên kết thúc bằng `Nam`/`Sinh`:** Giữ đủ `Trần Phương Nam`, `Lê Bảo Nam`, `Nguyễn Nhật Nam`, `Nguyễn Văn Sinh`.
5. **Cột `Ngày cấp` & dòng ngắn trong bảng:** Không để cột `Ngày cấp` ghi đè `Ngày sinh`; không làm rơi dòng ngắn thiếu dấu phẩy (`Nguyễn Hoàng Anh` trong preset `vn_role_names`).
6. **GDS hỗn hợp & trùng tên `SSR DOCS`:** Bảo toàn dòng khách thường đi cùng dòng `NM1`; `SSR DOCS` khớp khách chưa có `docCode` thay vì ghi đè khách đầu tiên.
7. **Masking dòng liên hệ:** Chặn rò rỉ DOB/DOC từ dòng `Liên hệ:` sang khách trước đó và phát cảnh báo `UNASSIGNED_TOKENS_DROPPED`.
8. **Chính sách `COLUMN_PASTE_REVIEW`:** Luôn yêu cầu xác nhận khi dán theo cột.
9. **Chéo `CCCD_DOB_MISMATCH`:** Gắn cờ `review` lên cả `documentCode`/`documentType` và `birthday` trong `validate.ts`.
10. **BIO-masked Forward-Backward:** Đồng bộ BIO transition mask giữa Viterbi và Forward-Backward, loại bỏ sai lệch marginal `0.32–0.53`.
11. **Phantom passenger scoring:** Tính phạt đầy đủ hành khách ảo vào `FAR` trong `scripts/evaluate.ts`.
12. **Demo UI & Zero-skew CRF:** Cập nhật badge trên `PassengerCard`, `AiInfoTab`, `CompareView` và huấn luyện lại CRF không lệch đặc trưng.

### 6.2. Nợ kỹ thuật P1–P2 còn tồn đọng (Công khai minh bạch)

| # | Mức độ | Vị trí mã nguồn | Mô tả vấn đề còn tồn đọng | Tác động kỹ thuật / đánh giá |
|---|---|---|---|---|
| **1** | **P1** | `src/parse.ts:17` | Vẫn **static import** `CRF_WEIGHTS_BASE64` từ `src/crf/weights.generated.ts` (`64.1 KB` TS) ngay cả khi `useCrf: false`. | Khi bundle vào ứng dụng LBA với mặc định `hybrid`, 64.1 KB trọng số vẫn bị kéo vào JS bundle (chưa tree-shake/lazy-load tách entry point). |
| **2** | **P1** | `test/crf-parity.test.ts` | Chỉ replay mảng `features` đã lưu sẵn trong `artifacts/parity_vectors.json`, **chưa** gọi sống `tokenize()` + `extractSequenceFeatures()` từ văn bản thô để kiểm tra parity đầu-cuối. | Nếu có chỉnh sửa ở `features.ts` mà quên re-export `parity_vectors.json`, bài test parity vẫn pass giả. |
| **3** | **P1** | `src/parse.ts:165` | Khi người gọi bỏ trống `opts.flightDate`, hàm tự mặc định `flightDateIso = todayIso`. | Nếu khách hàng sắp tròn 12 tuổi hoặc 2 tuổi giữa `today` và ngày bay thật, hệ thống có thể gán sai `CHD` thay vì `ADT` (hoặc `INF` thay vì `CHD`). Cần bắt buộc truyền `flightDate` từ context đặt vé hoặc chuyển `type` sang `review` khi thiếu `flightDate`. |
| **4** | **P1** | `scripts/evaluate.ts` | (a) So khớp hành khách theo **chỉ số mảng** (`preds[i]` vs `goldPax[i]`), chưa content-aligned (Hungarian/bipartite matching); (b) chưa chấm `surname`/`givenName`; (c) hallucination check mới kiểm tra `documentCode`, chưa kiểm tra `fullName`; (d) mâu thuẫn chính sách `column_paste` giữa `sealed` v1 (review) và `sealed_v2` (accept). | Mất 1 khách ở vị trí đầu làm lệch chỉ số toàn bộ các khách sau; thiếu thước đo độ chính xác tách họ/tên và ảo giác tên. |
| **5** | **P2** | `src/detect/name.ts`, `src/parsers/gds.ts`, `src/parsers/table.ts` | (a) Đại từ viết tắt `a Tuấn` / `c Lan` có thể bị nhận nhầm như họ `A`/`C` trong một số ngữ cảnh; (b) một số tên dân tộc thiểu số viết thường (`k'bình`, `thao a su`, `vang a pao`); (c) `gds.ts` chưa xử lý nhiều tên trên 1 dòng hoặc kiểm tra chéo CCCD; (d) `table.ts` mới gắn `CCCD_DOB_MISMATCH` lên `document*`, chưa gắn lên `birthday` như `validate.ts`. | Edge cases tần suất thấp nhưng cần hoàn thiện trước khi mở rộng sang dữ liệu đại lý toàn quốc. |
| **6** | **P2** | `training/train.py` | `train_neon ×20` bị loại khỏi bước 3-fold LTF-CV khi chọn `(c1, c2, minfreq)`. | Siêu tham số CRF chỉ tối ưu trên 16 template tổng hợp, chưa đo lường trực tiếp trên phân phối Zalo. |
| **7** | **P1 (Data)** | `data/realistic/test_neon.jsonl`, `data/sealed_v2.jsonl` | Đã được soi lỗi trong quá trình sửa bug v0.4 và đều sinh bởi AI (`0` tin nhắn thật). | Không còn là thước đo tổng quát hóa độc lập; cần tập dữ liệu thật đã consent để mở cổng quyết định tiếp theo. |

---

**Đọc tiếp:** [05. Nhật ký Quyết định Kiến trúc (ADR) & Tiêu chí Nâng cấp](05-decision-log-and-escalation-criteria.md)
