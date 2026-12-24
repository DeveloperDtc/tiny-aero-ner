# 06. Track B — Nghiên cứu AI-First (`HierSepCNN_CRF` thuần TypeScript INT8)

> **Phạm vi:** Ghi lại đầy đủ quá trình nghiên cứu lịch sử **Track B v1 (`HierSepCNN_CRF`, `107,423` params, `132.7 KB` INT8)**: thiết kế đồng thuận, kiểm toán độc lập kép (`claude-opus-5-6` × `gemini-4-neon`), ablation, Iter 1 → Iter 5, tối ưu runtime cho Hermes, và phát hiện **Dual-Track Disagreement Guard**. Bản nâng cấp **Track A v2 End-to-End Nitro C++20 (`516.8 KB` INT8, 4 heads, 0 JS heuristics, `aab36a7`)** xem tại [07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md).

> [!IMPORTANT]
> **Cam kết trung thực về dữ liệu & kiểm chứng:** Toàn bộ benchmark bên dưới (`test_neon`, `sealed_v2`, `sealed_v1`) vẫn là dữ liệu **synthetic / AI-authored** (`0` tin nhắn đại lý thật đã consent). Mọi `PEM`, `ValPEM`, `FAR` chỉ phản ánh năng lực trên benchmark tổng hợp và giả lập sau khi đã loại bỏ rò rỉ câu trùng (`0` cụm câu overlap với `test_neon`). Trước khi chuyển mặc định từ `v0.5 hybrid` sang `Neural AI`, bắt buộc phải có bộ `real_heldout` thật và đo độ trễ trên **release Hermes Android yếu nhất được hỗ trợ**.

---

## 1. Động lực nghiên cứu: Vì sao chuyển sang AI-First?

Sau vòng audit kép ở `v0.4 → v0.5` (commit `3030231`), codebase rule thuần (`src/hybrid.ts`) phình lên **`4,678` dòng** heuristic/regex/từ điển:
- `src/detect/*` (`name`, `title`, `dob`, `document`): **2,299 dòng**
- `src/parsers/*` (`gds`, `table`): **975 dòng**
- `src/segment.ts` + `validate.ts` + `core.ts` + `lexicon.ts`: **1,404 dòng**

Mỗi lần sửa một tên hoặc biến thể tiếng Việt (`Hân/hạn`, `Bảy/bay`, `Cáp/cap`, `Mùa A Sinh`, `Đoàn`, `nguyễn bảo an`, `Nguyễn Thị Lan nữ`) lại tạo regression sang tổ hợp khác (**bẫy "vá chuột" / whack-a-mole**). Song song đó, mô hình Linear-chain CRF `47.9 KB` cũ không thay được rule vì chỉ đứng sau fusion bảo thủ và train trên template cũ thiếu tên Việt 4 từ.

**Nguyên tắc tách lớp chuẩn AI production (đồng thuận Round 1 & Round 2):**

| Lớp | Trách nhiệm | Cách triển khai trong Track B |
|---|---|---|
| **Lớp nghiệp vụ xác định (bắt buộc deterministic)** | Toán lịch (`31/02`), tuổi `ADT`/`CHD`/`INF` theo `flightDate` & `today - 7d`, CCCD Thông tư 07/2016 (mã tỉnh/năm sinh/giới tính), giao thức dây cứng GDS (`NM1`, `1.1`, `SSR DOCS`), chặn SĐT/tiền VND/giờ bay | `src/parsers/gds.ts`, `src/validate.ts`, `src/neural/parse-fields.ts` |
| **Lớp ngôn ngữ mờ (AI học từ dữ liệu)** | Nhận diện tên người (kể cả viết thường, không dấu, IN HOA, tên dân tộc/nước ngoài hiếm, tách `Họ`/`Tên`), danh xưng/giới tính/quan hệ (`vợ`, `mẹ`, `con`, `vk`, `ck`, `, nam`, `, nữ`), phân biệt ngày bay/ngày cấp/ngày hết hạn vs ngày sinh, gán thuộc tính `TITLE`/`DOB`/`DOC` vào đúng hành khách hoặc `NONE` | `HierSepCNN_CRF` (`107,423` params, `132.7 KB` INT8, **0 từ điển họ-tên-stopword**) |

---

## 2. Thiết kế kiến trúc (Round 1 & Round 2 Consensus)

Hai phiên thiết kế độc lập (`claude-opus-5-6` và `gemini-4-neon`) đồng thuận chọn **`HierSepCNN_CRF`** thay vì BiGRU/Transformer/ONNX/ExecuTorch vì:
1. **Factored Character Embedding (O(1) lookup, không gọi `.normalize('NFD')` lúc chạy):** tách mỗi code point Unicode thành 5 factor `(base, case, mod, tone, script)` → tổng embedding `26d`, giữ nguyên dấu tiếng Việt (`Hân ≠ hạn`) đồng thời chia sẻ gốc chữ giữa viết HOA / thường / không dấu.
2. **Hierarchical CharCNN (`k=3, 5`, `24ch`, max+mean pool → `48d`) + `16d` structural token meta → `64d`.**
3. **Backbone 6-block Pre-Norm Depthwise-Separable Dilated CNN (`d=64`, `hidden=96`, `kernel=5`, `dil=[1,2,4,1,2,4]`):** receptive field **`57` tokens** (~4–6 dòng), hoàn toàn song song và lượng tử hóa INT8 sạch (thay vì GRU tuần tự chậm trên Hermes).
4. **3 đầu học đa nhiệm:**
   - **Head 1:** 13-tag BIO (`O`, `NAME`, `CONTACT_NAME`, `TITLE`, `DOB`, `DOC`, `DATE_OTHER`) + **BIO-masked Linear-Chain CRF** + Forward-Backward marginals.
   - **Head 2:** thuộc tính span `TITLE` (`gender`: 3 lớp, `type`: 4 lớp; safety clamp `τ ≥ 0.80`).
   - **Head 3:** **Biaffine `32d` + `10d` pair geometry** gán `TITLE`/`DOB`/`DOC` → `NAME_i | NONE`.
5. **Định dạng lượng tử hóa `PNR2` (`neural/quantize_export.py`):**
   - Per-output-channel symmetric INT8 cho ma trận trọng số; giữ FP32 cho biases/LayerNorm/CRF/`biaffine_U`/`pair_w`.
   - Tổng kích thước: **`135,924` bytes (`132.7 KB` raw)**, giải nén **1 lần** thành `Float32Array` khi load (`~0.7 ms`).
   - Triển khai **100% TypeScript thuần** ([src/neural/](../../src/neural/)), không ONNX / ExecuTorch / C++ native, giữ tương thích Expo Go & RevoPush OTA.

**Đường dẫn mã nguồn chính:**
- PyTorch train/export: [neural/char_factors.py](../../neural/char_factors.py), [neural/dataset.py](../../neural/dataset.py), [neural/model.py](../../neural/model.py), [neural/train.py](../../neural/train.py), [neural/quantize_export.py](../../neural/quantize_export.py).
- Sinh dữ liệu v3 (0% rò rỉ): [scripts/generate-v2.ts](../../scripts/generate-v2.ts).
- Pure-TS INT8 runtime: [src/neural/types.ts](../../src/neural/types.ts), [src/neural/char-factors.ts](../../src/neural/char-factors.ts), [src/neural/ops.ts](../../src/neural/ops.ts), [src/neural/model.ts](../../src/neural/model.ts), [src/neural/parse-fields.ts](../../src/neural/parse-fields.ts), [src/neural/decode.ts](../../src/neural/decode.ts), [src/neural/disagreement.ts](../../src/neural/disagreement.ts), [src/neural/index.ts](../../src/neural/index.ts), [src/neural/weights.generated.ts](../../src/neural/weights.generated.ts).

---

## 3. Quá trình nghiên cứu thực nghiệm (Iter 1 → Review kép → Iter 3)

### 3.1. Vòng 1 & Vòng 2 (`babc521`) — Chứng minh khả thi & chẩn đoán lệch Zalo
- **Iter 1** (`35%` pseudo-names, `inline_prose` ít đa dạng): trên hold-out sạch `test_lno_lto` đạt `ALL_F1 = 97.60%`, `NAME_F1 = 99.00%`, nhưng trên `test_neon` chỉ đạt `ValPEM = 50.79%`, `Ph = 96` (mô hình tưởng cụm câu chat Zalo nào lạ cũng là tên người).
- **Iter 2** (`babc521` — giảm pseudo-names `35% → 15%`, mở rộng hội thoại Zalo): nhảy vọt trên `test_neon` (`ValPEM = 50.79% → 73.82%`, `Ph = 96 → 11`) và `sealed_v2` (`ValPEM = 60.44% → 70.67%`, `Ph = 98 → 27`), nhưng vẫn thua `v0.5 hybrid` `-6.8` đến `-11.3 pp ValPEM`.

### 3.2. Kiểm toán độc lập kép trên `babc521` (`claude-opus-5-6` & `gemini-4-neon`)

Hai phiên review read-only đã **chẩn đoán đúng bản chất** (điểm nghẽn **không** phải kiến trúc mà là lỗi dữ liệu + decoder):

1. **Đính chính metric báo cáo:** Iter 2 từng báo cáo *value-only DEM* (`97.3 / 84.2 / 93.0`) thay vì DEM chính thức của `scripts/evaluate.ts` (`90.54 / 72.26 / 87.84`). Đã chuẩn hóa bằng cách gắn cờ `--neural` trực tiếp vào [scripts/evaluate.ts](../../scripts/evaluate.ts).
2. **Ảo ảnh `test_lno_lto` & rò rỉ `test_neon`:**
   - `test_lno_lto` cũ chỉ có 3 template sạch (không `zero_pax`/chat/column paste) và `test_lno` còn trùng âm tiết sau `foldAscii`.
   - **`test_neon` bị nhiễm `10/100` tin** (gồm `9/32` `zalo_prose`) chứa cụm câu có sẵn trong generator (`generate-v2.ts`).
3. **Thực nghiệm bác bỏ `HierBiGRU_CRF` (Opus 5.6, 4 epochs, 1 seed, chưa lượng tử hóa):**

| Cấu hình đối chứng | `test_neon` ValPEM | `sealed_v2` ValPEM | `sealed_v1` ValPEM | Kết luận |
|---|---:|---:|---:|---|
| `SepCNN` (data Iter 2) | `74.9%` | `69.1%` | `83.1%` | Baseline |
| **`BiGRU`** (data Iter 2) | `72.3%` | `62.2%` | `85.9%` | **Không thắng ổn định → DỪNG BiGRU** |
| `SepCNN` + 6 sửa generator | **`79.6%`** | `74.7%` | `85.0%` | Điểm nghẽn là **dữ liệu**, không phải backbone |
| `SepCNN` + 6 sửa generator + sửa decode | **`79.6%`** | **`78.4%`** | **`86.9%`** | Sát `v0.5 hybrid` (`80.6 / 82.0 / 91.2`) |

4. **Phát hiện đột phá — Dual-Track Disagreement Guard (Opus 5.6):**
   Khi đối chiếu `v0.5 hybrid` và `Neural AI` (bản Iter 2, chưa sửa gì) trên 700 tin (`neon + v2 + v1`):
   - `3,330` trường **đồng ý**: tỷ lệ sai **`0.87%`**.
   - `681` trường **bất đồng**: tỷ lệ sai **`17.8%`**.
   - Riêng `139` **tên bất đồng**: tỷ lệ sai **`57.6%`** (bắt **`80/99`** tên `accepted` sai của Hybrid!).

5. **Danh sách lỗi P0/P1 đã sửa dứt điểm ở Iter 3 (`0a27e72`):**
   - **Dữ liệu (`scripts/generate-v2.ts`):** gỡ toàn bộ `7` cụm câu trùng `test_neon` (`overlaps: 0`); `assertDisjoint` kiểm tra **toàn bộ pool** sau `foldAscii`; sửa `, nam`/`, nữ` từ `O → TITLE`; giữ `'Anh'`/`'Sinh'` trong train; thêm `bố/mẹ/con/cháu/em gái/em trai/bác/cậu/dì/a/c/vk/ck`; tách thật `Họ`/`Tên` cho `table_split` (`1,390` mẫu); sinh **`1,791` `NONE` link targets** (trước là `0`); sinh **`13,396` `DATE_OTHER`** (`Ngày cấp`/`DOI`/`EXP`/`HSD` cả **trước & sau** DOB), SĐT & giờ bay `[14:05]`, hóa đơn VAT; trộn `zero_pax_chat`/`contact_only`/`inline_prose`/`column_paste` vào `dev_lno_lto`.
   - **Parity & Emoji (`char-factors.ts`):** đếm **Unicode code points** (`codePointAt`) khớp Python `len()` cho emoji astral-plane; mở rộng [neural-parity.test.ts](../../test/neural-parity.test.ts) kiểm tra **đủ cả 3 heads + marginals + emoji + safety parsers + chunking**.
   - **Decoder & Validators (`decode.ts`, `parse-fields.ts`, `validate.ts`):**
     - Validate `DOB`/`DOC` **trước** khi gán link (chặn SĐT/giờ bay đá văng CCCD/DOB thật).
     - **1-to-1 greedy bipartite** trên ma trận xác suất Biaffine + **ưu tiên ghép cùng dòng duy nhất** (xóa sạch `Swaps: 1 → 0` do `Đà Nẵng` ở dòng 0 làm lệch `nameOrdinal` trên `rn_test_080`).
     - Giữ chữ `P` hộ chiếu khi có cue (`HC:`, `Passport`, header bảng); hỗ trợ `P\d{10,12}`, `CCCD\d+`, hộ chiếu chữ/số ngoại quốc (**bắt buộc bắt đầu bằng chữ cái** để chặn tiền VND `2500000D`); nhận cue `CMND`; gắn `BARE_P_PASSPORT_AMBIGUOUS` cho `PE00112233`.
     - Sửa OCR ngày (`O1/03/1995`, `15//03/1995`) luôn gắn `LOW_CONFIDENCE` (`review`); chặn năm hết hạn tương lai (`15MAR30` không gấp về `1930`); gắn `review` cho `INVALID_DOB` (`29/02/2023`); đồng bộ `CHD_OR_INF_AMBIGUOUS`, `PAX_TYPE_AGE_MISMATCH`, `isFlightDateBoundaryRisk`, lọc tên rỗng, cảnh báo span bị rớt.
     - Nối `tryParseGds` phía trước (`GDS/SSR DOCS` 100% deterministic) + chia chunk an toàn `>256` tokens (không bao giờ treo `O(T³)`).
   - **Tối ưu Hermes (`ops.ts`, `model.ts`):** bỏ tính CharCNN trên padding (`0..L-1`, giữ nguyên 100% parity, cắt **~83% FLOPs CharCNN**), tái sử dụng buffer `Uint8Array` (0 cấp phát/token), `hasBlankBetween` đổi sang `O(1)` prefix sum `Int32Array`.
   - **Demo (thời điểm Iter 3, sau đó đã chuyển sang `packages/react-native/example/` bare RN `0.89.1`):** lazy-load weights `133 KB` khi bấm tab `Neural AI`/`So sánh`, debounce `150 ms` khi gõ, cập nhật `AiInfoTab.tsx`.

---

## 4. Kết quả chính thức Iter 3 (`0a27e72`)

### 4.1. Huấn luyện nội bộ (`train=20,000`, `dev_lno_lto=1,500`, 8 epochs, CPU M2 `10m34s`)

- `dev_lno_lto` EP 08/8: `ALL_F1 = 96.88%`, `NAME_F1 = 92.27%`, `T_GEN = 100.0%`, `T_TYP = 100.0%`, `LINK = 99.4%`.
- `test_lno`: `ALL_F1 = 98.87%`, `NAME_F1 = 96.19%` (`FP=67, FN=68`), `T_GEN/T_TYP = 100.0%`, **`LINK = 99.9%`**.
- `test_lto`: `ALL_F1 = 96.48%`, `NAME_F1 = 95.86%`, `T_GEN/T_TYP = 100.0%`, `LINK = 99.1%`.
- `test_lno_lto`: `ALL_F1 = 93.41%`, `NAME_F1 = 85.80%`, `T_GEN/T_TYP = 100.0%`, `LINK = 99.1%`.
- `quarantine` (`Bảy`, `Hân`, `Cáp`, `Mùa A ...`, `H'Hen Niê`, `K'Bình`, `O'Sullivan`): `ALL_F1 = 91.91%`, `NAME_F1 = 80.98%`, `T_GEN/T_TYP = 100.0%`, `LINK = 99.2%`.

### 4.2. Benchmark ngoài (`scripts/evaluate.ts`, content-aligned, `0` overlap `test_neon`)

| Tập | Engine | **PEM** | **ValPEM** | **DEM** | **Count** | **Cov** | **FAR** | **Hall / Swaps** | **Ph** | **SurGiv** |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`test_neon`** (`100 / 191`) | `legacy` | `0.52%` | `0.52%` | `64.19%` | `29.00%` | `35.71%` | `52.86%` | `298 / 0` | `141` | `0.0%` |
| | `hybrid` (`v0.5`) | `71.20%` | `80.63%` | `93.24%` | **`87.00%`** | `88.55%` | **`5.06%`** (49/969) | `0 / 0` | **`16`** | `88.5%` |
| | **`neural` (Iter 3)** | **`74.35%`** | **`83.77%`** | **`95.27%`** | `78.00%` | **`90.57%`** | `6.09%` (61/1002) | **`0 / 0`** | `25` | **`90.1%`** |
| | `hyb+gname` | `63.87%` | `80.63%` | `93.24%` | `87.00%` | `87.01%` | `2.27%` (21/925) | `0 / 0` | `16` | `88.5%` |
| | **`hyb+guard`** | `62.83%` | `80.63%` | `93.24%` | `87.00%` | `85.95%` | **`0.78%`** (7/900) | **`0 / 0`** | `16` | `88.5%` |
| **`sealed_v2`** (`300 / 450`) | `legacy` | `4.44%` | `5.11%` | `53.96%` | `62.67%` | `43.45%` | `44.66%` | `371 / 3` | `235` | `0.0%` |
| | `hybrid` (`v0.5`) | `61.56%` | `82.00%` | **`86.59%`** | `90.00%` | **`79.51%`** | `4.47%` (86/1925) | `0 / 0` | `43` | `87.8%` |
| | **`neural` (Iter 3)** | **`64.22%`** | **`85.11%`** | `85.06%` | **`95.00%`** | `79.46%` | **`2.44%`** (46/1884) | **`0 / 0`** | **`9`** | **`91.8%`** |
| | `hyb+gname` | `59.56%` | `82.00%` | `86.59%` | `90.00%` | `78.90%` | `2.20%` (41/1866) | `0 / 0` | `43` | `87.8%` |
| | **`hyb+guard`** | `57.78%` | `82.00%` | `83.23%` | `90.00%` | `76.52%` | **`1.17%`** (21/1791) | **`0 / 0`** | `43` | `87.8%` |
| **`sealed_v1`** (`300 / 419`) | `legacy` | `10.02%` | `14.08%` | `58.97%` | `73.00%` | `52.04%` | `35.14%` | `322 / 0` | `191` | `0.0%` |
| | `hybrid` (`v0.5`) | **`58.00%`** | **`91.17%`** | **`93.92%`** | **`96.67%`** | **`81.42%`** | **`1.28%`** (23/1802) | `0 / 0` | **`7`** | `94.7%` |
| | `neural` (Iter 3) | `56.80%` | `87.59%` | `87.84%` | `94.33%` | `79.77%` | `1.91%` (34/1777) | **`0 / 0`** | `11` | **`95.0%`** |
| | `hyb+gname` | `55.37%` | `91.17%` | `93.92%` | `96.67%` | `80.78%` | `0.56%` (10/1775) | `0 / 0` | `7` | `94.7%` |
| | **`hyb+guard`** | `52.51%` | `91.17%` | `88.75%` | `96.67%` | `78.31%` | **`0.29%`** (5/1716) | **`0 / 0`** | `7` | `94.7%` |

**Paired Bootstrap 95% CI (`neural - hybrid`, 2,000 resamples):**
- `test_neon`: `PEM +3.14 pp [-5.98, +12.97]`, `Cov +2.02 pp [-2.52, +7.07]`, `FAR +1.03 pp`.
- `sealed_v2`: `PEM +2.67 pp [-1.95, +7.08]`, `Cov -0.04 pp [-2.06, +2.04]`, `FAR -2.03 pp`.
- `sealed_v1`: `PEM -1.19 pp [-5.39, +3.04]`, `Cov -1.65 pp [-3.85, +0.52]`, `FAR +0.64 pp`.

**Điểm sáng theo slice (`sealed_v2` & `test_neon`):**
- `test_neon` `zalo_prose`: `PEM 43.2% → 61.4%` (`+18.2 pp` trên câu hoàn toàn không trùng!).
- `sealed_v2` `adversarial`: `FAR 29.5% → 0.0%`, `Ph 19 → 0`.
- `sealed_v2` `column_paste`: `FAR 66.7% → 0.0%`, `Ph 7 → 1`.
- `sealed_v2` `typo_partial`: `PEM 28.0% → 44.0%` (`+16.0 pp`).
- `sealed_v2` `gds_excel`: `PEM 60.8% → 66.7%`, `Ph 3 → 0`.

### 4.3. Parity, Kích thước, Hiệu năng & Độ tin cậy

- **PNR2 INT8:** `135,924` bytes (`132.7 KB` raw); FP32 ↔ INT8 BIO agreement `99.822%` (`45,380 / 45,461`).
- **Live 3-head Parity (PyTorch INT8 ↔ Pure-TS, `60` rows `neural_parity.json`):**
  - Head 1 BIO: **`100.000%` (`2,753 / 2,753`)**, `maxMarg = 2.07e-4`
  - Head 2 Title: **`119 / 119` (`100.000%`)**, `maxDiff = 8.14e-7`
  - Head 3 Link: **`340 / 340` (`100.000%`)**, `maxDiff = 1.19e-6`
- **Độ trễ Node JIT (Apple M2, `test_neon` 100 msgs):** `p50 = 9.58 ms`, `p95 = 17.49 ms`, `mean = 10.17 ms` (giảm từ `17.59 / 32.71 ms` trước tối ưu padding CharCNN).
- **Danh sách lớn (safe chunking ≤ 256 tokens/chunk):** `200` khách → `200/200 pax` trong `622 ms`.
- **Tests & Build (snapshot Iter 3 `0a27e72`):** `npm run typecheck` (0 lỗi), `TZ=UTC` + `TZ=America/New_York` (`56/56 PASS`), `hermesc` (`28/28` module 0 lỗi), Expo export lịch sử (`635 modules → 1.9 MB .hbc`, 0 lỗi). *(Hiện hành tại `aab36a7`: `57/57 PASS`.)*

---

## 5. Lệnh tái lập toàn bộ (Reproducibility)

```bash
# 1. Sinh dữ liệu Track B v3 (0% leakage sau foldAscii)
node scripts/generate-v2.ts

# 2. Huấn luyện HierSepCNN_CRF trên CPU (20K train, 8 epochs ~10m30s trên M2)
training/.venv/bin/python -u neural/train.py --arch sepcnn --seed 42 --epochs 8 --batch-size 64 --lr 3e-3 --device cpu

# 3. Lượng tử hóa PNR2 INT8 & xuất weights.generated.ts + fixture parity 3 heads
training/.venv/bin/python neural/quantize_export.py --ckpt artifacts/neural/sepcnn_seed42.pt

# 4. Kiểm chứng TypeScript, 3-head parity, 2 múi giờ, Hermes
npm run typecheck
TZ=UTC npm test && TZ=America/New_York npm test
bash scripts/check-hermes.sh

# 5. Benchmark content-aligned (Hybrid vs Neural AI vs Dual-Track Guard)
node scripts/evaluate.ts --set test_neon --neural --compare --guard --slices
node scripts/evaluate.ts --set sealed_v2 --neural --compare --guard --slices
node scripts/evaluate.ts --set sealed --neural --compare --guard
```

---

## 6. Giới hạn trung thực & Tiêu chí lên mặc định (Pre-registered Gates)

**Giới hạn còn lại:**
- Khoảng tin cậy bootstrap 95% của `PEM diff` trên cả 3 tập vẫn cắt qua `0` (cỡ mẫu 100–300 tin giả lập chưa đủ sức mạnh thống kê).
- Chưa đo được latency release **Hermes trên máy Android yếu thật** (proxy Node 24 `--jitless` trước tối ưu ở `babc521` từng đo `333 ms p50 / 574 ms p95`; Node 24 `--jitless` không nạp được WASM strip-types nên cần transpile JS để đo lại hoặc đo trực tiếp trên device).
- Một số dòng số đơn không nhãn (`ma don #452198`, `84909876543`, `079086121616` cạnh `12A`) và tên nối chấm (`VU.THI.HUONG.MRS`) còn bỏ sót `DOC` (kéo `DEM` trên `sealed_v1` còn `87.84%` vs `93.92%` của `hybrid`).
- Chưa chạy multi-seed stability (3 seeds) và chưa có **`real_heldout`** thật.

**Tiêu chí bắt buộc để chuyển `Neural AI` (hoặc `Hybrid + Guard`) thành mặc định LBA:**
1. **`real_heldout` ≥ 200–500 tin nhắn đại lý thật** đã ẩn danh & consent (không dùng để tinh chỉnh generator/rule).
2. **`PEM` ≥ `v0.5 hybrid` + 2.0 pp** với cận dưới 95% CI > 0, `FAR` ≤ `v0.5 hybrid`, `0` gán chéo DOB/DOC, `0` ngày cấp/hết hạn thành DOB `accepted`.
3. **Đo thực tế Android release Hermes:** `p95 ≤ 100 ms` cho tin nhắn 50 tokens (hoặc chạy bất đồng bộ nền cho `Dual-Track Guard`).
4. **Ổn định qua ≥ 3 seeds** và parity PyTorch ↔ Pure-TS ≥ `99.9%` trên cả 3 heads.

---

## 7. Mở rộng: Benchmark dán gộp đa tin (`multi_msg_paste`) & LLM Data-Distillation (`160` case)

Nhằm phản ánh đúng hành vi thực tế của đại lý (copy 3–7 bong bóng Zalo/Messenger và dán **một lần** vào ô Quick Input), chúng tôi đã bổ sung **3 bộ benchmark mù mới (`280` mẫu / `702` hành khách)** — nâng tổng quy mô đánh giá lên **`980` mẫu / `1,762` hành khách**:

- [data/realistic/multi_msg_paste.jsonl](../../data/realistic/multi_msg_paste.jsonl) (`120` mẫu gộp / `357` pax): 6 pattern copy-paste (header `[HH:MM] Sender:`, trộn chat + labeled block + bảng tách `Họ/Tên` + VAT, tin chuyển tiếp `---`, `ck`/`vk`/`con`, tên dân tộc + nước ngoài + GDS `1.1`).
- [data/distill/opus_hard_cases.jsonl](../../data/distill/opus_hard_cases.jsonl) (`80` mẫu / `170` pax, **Claude Opus 5.6** biên soạn độc lập, `0` lỗi schema/tuổi/CCCD): bẫy số tài khoản 12 số giả CCCD, MST cá nhân, tự sửa năm sinh/đổi hộ chiếu/bỏ khách qua tin trích dẫn, `Ông Ông Vĩnh Bảy`, `Nguyễn Sinh Nam sinh ... nam`, `HO CHIEU ANH MS`, raw Amadeus 2 khách/dòng `/P1`.
- [data/distill/neon_hard_cases.jsonl](../../data/distill/neon_hard_cases.jsonl) (`80` mẫu / `175` pax, **Gemini 4 Neon** biên soạn độc lập, `0` lỗi schema/tuổi/CCCD): biên tuổi chính xác `2014-08-20`/`2014-08-21`/`2024-08-20`/`2026-01-03`, thread 7 bong bóng 3 người gửi, sửa/thay khách đa tin, tên 6 từ `CÔNG TẰNG TÔN NỮ NGUYỆT ÁNH`, `Mùa` vừa làm họ vừa làm tên, OCR lỗi & `29/02/2023`.

### 7.1. So sánh trung thực: `v0.5 hybrid` vs `Iter 3` (đang ship) vs `Iter 4` (23% `multi_msg_paste`, dừng EP 03/8)

| Bộ benchmark (`msgs / pax`) | Engine | **PEM** | **ValPEM** | **DEM** | **Cov** | **FAR** | **Hall / Swaps** | **Ph** | **SurGiv** |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`test_neon`** (`100 / 191`) | `hybrid` | `71.20%` | `80.63%` | `93.24%` | `88.55%` | `5.06%` | `0 / 0` | `16` | `88.5%` |
| | **Iter 3** *(ship)* | **`74.35%`** | **`83.77%`** | **`95.27%`** | **`90.57%`** | `6.09%` | `0 / 0` | `25` | **`90.1%`** |
| | Iter 4 *(ablation)* | `70.68%` | `78.53%` | `89.19%` | `87.49%` | `5.90%` | `0 / 0` | `23` | `86.4%` |
| **`sealed_v2`** (`300 / 450`) | `hybrid` | `61.56%` | `82.00%` | **`86.59%`** | **`79.51%`** | `4.47%` | `0 / 0` | `43` | `87.8%` |
| | **Iter 3** *(ship)* | **`64.22%`** | **`85.11%`** | `85.06%` | `79.46%` | **`2.44%`** | `0 / 0` | **`9`** | **`91.8%`** |
| | Iter 4 *(ablation)* | `61.56%` | `81.56%` | `83.84%` | `77.91%` | `3.48%` | `0 / 0` | `17` | `88.7%` |
| **`sealed_v1`** (`300 / 419`) | `hybrid` | **`58.00%`** | **`91.17%`** | **`93.92%`** | **`81.42%`** | **`1.28%`** | `0 / 0` | **`7`** | `94.7%` |
| | **Iter 3** *(ship)* | `56.80%` | `87.59%` | `87.84%` | `79.77%` | `1.91%` | `0 / 0` | `11` | **`95.0%`** |
| | Iter 4 *(ablation)* | `51.79%` | `83.53%` | `80.55%` | `76.06%` | `2.75%` | `0 / 0` | `19` | `93.3%` |
| **`multi_msg_paste`** (`120 / 357`) | `hybrid` | `51.82%` | `70.87%` | `77.00%` | `74.41%` | `9.80%` | `0 / 0` | `60` | `74.2%` |
| | **Iter 3** *(ship)* | `74.79%` | `80.67%` | `88.33%` | `93.29%` | `10.29%` | `0 / 0` | `110` | `90.8%` |
| | **Iter 4** *(ablation)* | **`79.83%`** | **`84.03%`** | **`90.67%`** | **`95.32%`** | **`4.21%`** | `0 / 0` | **`20`** | **`92.4%`** |
| **`opus_hard_cases`** (`80 / 170`) | `hybrid` | `41.18%` | `61.76%` | `61.84%` | `57.35%` | `27.72%` | `0 /` **`1`** | `153` | `73.2%` |
| | **Iter 3** *(ship)* | **`53.53%`** | **`62.94%`** | `73.03%` | **`73.59%`** | `28.40%` | **`0 / 0`** | `151` | **`79.2%`** |
| | Iter 4 *(ablation)* | `49.41%` | `60.59%` | **`75.00%`** | `72.97%` | `28.71%` | **`0 / 0`** | **`145`** | **`79.2%`** |
| **`neon_hard_cases`** (`80 / 175`) | `hybrid` | `48.57%` | **`70.29%`** | `66.88%` | `63.31%` | `23.77%` | `0 /` **`1`** | `133` | `78.3%` |
| | **Iter 3** *(ship)* | **`61.14%`** | `67.43%` | `79.87%` | **`79.16%`** | **`18.48%`** | **`0 / 0`** | `85` | **`82.9%`** |
| | Iter 4 *(ablation)* | `57.71%` | `64.00%` | **`80.52%`** | `76.77%` | `18.69%` | **`0 / 0`** | **`83`** | `79.4%` |

**Quan sát khoa học & quyết định giữ checkpoint:**
- **Iter 3** (`0a27e72`): `PEM` trung bình cao nhất trên `sealed_v1`/`sealed_v2` (`64.22%` / `56.80%`), nhưng vẫn dính **`391` khách ảo** trên 6 bộ (`110` trên `multi_msg_paste`, `151` trên `opus_hard_cases`, `85` trên `neon_hard_cases`).
- **Iter 4** (23% `multi_msg_paste`, dừng EP 03/8): chứng minh học header đa tin Zalo giúp `multi_msg_paste` nhảy vọt (`PEM 79.83%`, `Ph 110 → 20`), nhưng loãng phân phối làm `sealed_v1` tụt `-5.01 pp`.

### 7.2. Iteration 5 (`seed 7`, `11.8%` `multi_msg_paste` + chưng cất *loại lỗi cấu trúc*, giữ mù 100% cả 160 case Opus/Neon)

**Thay đổi so với Iter 4 (`overlaps: 0` trên cả 4 bộ `test_neon`, `multi_msg_paste`, `opus_hard_cases`, `neon_hard_cases`):**
- Cân bằng lại tỷ lệ trộn: `multi_msg_paste 23% → 11.8%` (`dev_lno_lto`: `10%`), tăng `inline_prose` (`21.2%`), `single_line_delim` (`17.9%`), `labeled_block` (`11.3%`).
- Chưng cất *loại lỗi cấu trúc* (không chép câu/tên đề thi): nhiễu `STK`/`MST`/`mã đơn`/`PNR`/`giá ...d`/`8490...`/`40 tuoi ghe 12A`, dòng nén dấu chấm (`VU.THI.HUONG.MRS...`), mở rộng `zero_pax_chat` (hoàn/đổi vé, cọc STK, check PNR, MST cá nhân), và guard xác định `hasNonDocNumberCueBefore` trong `src/neural/decode.ts` (tránh từ `ck` vì nghĩa *chồng*).
- **Kết quả (`132.7 KB` INT8, parity 3 heads `100.000%`: BIO `2,753/2,753`, Title `114/114`, Link `282/282`, FP32↔INT8 `99.833%`):**

| Bộ benchmark (`msgs / pax`) | Engine | **PEM** | **ValPEM** | **DEM** | **Count** | **Cov** | **FAR** | **Hall / Swaps** | **Ph** |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`test_neon`** (`100 / 191`) | `v0.5 hybrid` | `71.20%` | **`80.63%`** | `93.24%` | `87.00%` | `88.55%` | `5.06%` | `0 / 0` | `16` |
| | **Iter 5** *(ship)* | **`73.30%`** | `79.58%` | **`95.95%`** | **`95.00%`** | **`89.41%`** | **`2.82%`** | **`0 / 0`** | **`2`** |
| | `hyb+guard` | `59.16%` | `80.63%` | `91.22%` | `87.00%` | `84.31%` | **`0.45%`** *(4/880)* | **`0 / 0`** | `16` |
| **`sealed_v2`** (`300 / 450`) | `v0.5 hybrid` | **`61.56%`** | **`82.00%`** | **`86.59%`** | `90.00%` | **`79.51%`** | `4.47%` | `0 / 0` | `43` |
| | **Iter 5** *(ship)* | `57.11%` | `79.56%` | `82.93%` | **`93.67%`** | `75.66%` | **`2.89%`** | **`0 / 0`** | **`8`** |
| **`sealed_v1`** (`300 / 419`) | `v0.5 hybrid` | **`58.00%`** | **`91.17%`** | **`93.92%`** | **`96.67%`** | **`81.42%`** | **`1.28%`** | `0 / 0` | **`7`** |
| | **Iter 5** *(ship)* | `52.98%` | `79.71%` | `84.19%` | `92.67%` | `77.07%` | `2.43%` | **`0 / 0`** | `11` |
| **`multi_msg_paste`** (`120 / 357`) | `v0.5 hybrid` | `51.82%` | `70.87%` | `77.00%` | `79.17%` | `74.41%` | `9.80%` | `0 / 0` | `60` |
| | **Iter 5** *(ship)* | **`72.55%`** | **`75.07%`** | **`88.00%`** | **`98.33%`** | **`91.81%`** | **`2.36%`** | **`0 / 0`** | **`0`!!** |
| **`opus_hard_cases`** (`80 / 170`) | `v0.5 hybrid` | `41.18%` | **`61.76%`** | `61.84%` | `36.25%` | `57.35%` | `27.72%` | `0 /` **`1`** | `153` |
| | **Iter 5** *(ship)* | **`46.47%`** | `55.29%` | **`75.66%`** | **`53.75%`** | **`74.20%`** | **`19.06%`** | **`0 / 0`** | **`73`** |
| **`neon_hard_cases`** (`80 / 175`) | `v0.5 hybrid` | `48.57%` | `70.29%` | `66.88%` | `42.50%` | `63.31%` | `23.77%` | `0 /` **`1`** | `133` |
| | **Iter 5** *(ship)* | **`67.43%`** | **`72.00%`** | **`85.71%`** | **`77.50%`** | **`81.46%`** | **`8.72%`** | **`0 / 0`** | **`24`** |

**Điểm đột phá của Iter 5 (quyết định ship làm `models/hiersepcnn-v1` / `src/neural/weights.generated.ts`):**
- **Tổng khách ảo `Ph` trên cả `980` tin (`1,762` khách):** `v0.5 hybrid`: **`412`** (`2` tráo khách) → Iter 3: **`391`** → **Iter 5: `118` (-71%!)**, riêng **`multi_msg_paste` đạt `Ph = 0` (`Count = 98.33%`)** và **`test_neon` đạt `Ph = 2` (`Count = 95.00%`, `DEM = 95.95%`, `FAR = 2.82%`)**!
- **Thắng có ý nghĩa thống kê (`CI_lo > 0`) trên bộ mù siêu khó:** `multi_msg_paste` **`+20.73 pp`** (`[+14.25, +27.81]`), `neon_hard_cases` **`+18.86 pp`** (`[+6.21, +31.76]`, `FAR -15.05 pp`!).
- **`hyb+guard` (Rule v0.5 × Neural Iter 5):** giảm `FAR` xuống **`0.45%` (`4/880`)** trên `test_neon`, **`0.30%` (`5/1,651`)** trên `sealed_v1`, **`1.26%` (`19/1,506`)** trên `multi_msg_paste`, **`4.13%` (`25/606`)** trên `neon_hard_cases`!

---

## 8. Triển khai Native C++20 Nitro Module (`@datacomvn/tiny-aero-ner`)

Đã hoàn tất port kernel `HierSepCNN_CRF` (`models/hiersepcnn-v1/model.pnr2`, `135,924 B` INT8) sang **C++20 thuần (0 thư viện ngoài)** tại [Pnr2Engine.cpp](../../packages/react-native/cpp/Pnr2Engine.cpp) & [HybridTinyAeroNer.cpp](../../packages/react-native/cpp/HybridTinyAeroNer.cpp):

- **3-head parity (`clang++ -std=c++20 -O3 -Wall -Wextra -Werror`, test [pnr2_parity_test.cpp](../../packages/react-native/cpp/tests/pnr2_parity_test.cpp)):**
  - Head 1 (BIO + marginals): **`100.000%` (`2,753 / 2,753`)**, max drift **`1.220e-04`**.
  - Head 2 (Title attrs): **`100.000%` (`114 / 114`)**, max drift **`1.591e-06`**.
  - Head 3 (Biaffine links): **`100.000%` (`282 / 282`)**, max drift **`6.902e-07`**.
- **Độ trễ Native C++20 `-O3` (arm64, 60 rows × 20 passes = 1,200 runs):**
  - Pure compute (`inferTokens`): **`p50 = 0.598 ms`**, **`p95 = 1.105 ms`**, **`p99 = 1.310 ms`** (**nhanh gấp `13.9×`** Node V8 JIT!).
  - Full JSON round-trip (`inferJson`): **`p50 = 0.628 ms`**, **`p95 = 1.142 ms`**, **`p99 = 1.377 ms`** (**nhanh gấp `13.2×`** Node V8 JIT!).
- **An toàn bộ nhớ & biên dịch:** **ASan + UBSan (`-fsanitize=address,undefined`) 0 lỗi / 0 leak**; kiểm chứng `-fsyntax-only -Wall -Wextra -Werror` với header thật của `react-native-nitro-modules` & JSI; `yarn typecheck && yarn lint && yarn prepare` **0 lỗi, 0 warnings**.
- **`packages/react-native/example/`:** lúc hoàn tất `24861a7` đã nối `inferJson(...)` cho `v1`; ở **`aab36a7` (Track A v2)** đã chuyển hẳn sang gọi end-to-end **`nitroRunner.parse(...)`** với **`models/hiersepcnn-v2/model.pnr2` (`516.8 KB` INT8, 4 heads)**. Xem chi tiết tại [07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md).
