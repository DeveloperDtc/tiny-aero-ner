# 07. Track A v2 — End-to-End Nitro C++20 (`parse()`, 4-head `516.8 KB` INT8)

> **Phạm vi:** Tài liệu hóa kiến trúc, quá trình huấn luyện, kiểm chứng parity/sanitizers, bảng benchmark zero-heuristic 6 tập, và vòng kiểm toán độc lập 3 lượt (`gemini-4-neon`) cho **Track A v2** tại commit **`aab36a7`** (nhánh `main`). Mục 6 ghi model `v3.1`, mục 7 ghi các thay đổi sau bản `2.0.0`; số ở mục 3–6 là của thời điểm đó.

> [!IMPORTANT]
> **Cam kết trung thực về dữ liệu:** Toàn bộ số liệu bên dưới được đo trên dữ liệu **synthetic / AI-authored** (`0` tin nhắn đại lý thật đã consent). `test_neon` và `sealed_v2` đã được soi lỗi nên không còn truly held-out; `sealed_v1` có rò rỉ mẫu câu từ Iter 5 (`ma don #`, `tuoi ghe`, comment trích `sealed_057`); `multi_msg_paste` bám sát phân phối `generate-v2.ts` nên cần coi chênh lệch là cận trên.

---

## 1. Động lực & Kiến trúc End-to-End (`0` JS Heuristics)

Sau Track B Iter 5 (`817ccd1`), kiểm toán độc lập chỉ ra các lỗi thực tế trên simulator (mất trường của `Đoàn Thị Hân`, gán sai giới tính `nguyen van bay`, cắt chunk sai số token) nằm ở **tầng hậu xử lý JS `decode.ts`** (`tryParseGds`, loop tách dòng lẻ, rule chọn danh xưng đầu tiên) thay vì nằm trong trọng số mạng neural.

**Track A v2** loại bỏ hoàn toàn logic ngôn ngữ ngoài mô hình ở runtime React Native và chuyển toàn bộ đường ống vào **C++20 thuần (0 thư viện ngoài)** trong [`packages/react-native/cpp/`](../../packages/react-native/cpp/):

```text
rawText (UTF-8 / UTF-16, NFD hoặc NFC)
  → Tokenizer.cpp     (bản sao exact của src/normalize.ts + src/tokenize.ts, incl. 132/132 VN NFD→NFC)
  → Chunker           (đếm token thực ≤ 512 / chunk, giữ nguyên offset UTF-16)
  → Pnr2Engine.cpp    (dynamic config từ manifest PNR2, hỗ trợ cả v1 3-head và v2 4-head)
  → NativeParser.cpp  (1-to-1 greedy Biaffine + CHỈ xác thực toán học xác định)
  → ParseResult JSON  (trả qua 1 hàm JSI duy nhất: parse(rawText, flightDate?, today?))
```

**Nguyên tắc ranh giới cứng:**
- **0** regex cue-word (`ngày sinh`, `ngày cấp`, `hết hạn`, `stk`, `mst`...) trong `NativeParser.cpp`.
- **0** `tryParseGds`, **0** từ điển họ/tên/danh xưng, **0** hack ưu tiên `sameLine`.
- **Chỉ** giữ xác thực toán học bắt buộc: lịch dân sự (gồm năm nhuận), CCCD Thông tư 07/2016 (mã tỉnh/thế kỷ/giới tính/năm sinh), khoảng tuổi UTC theo `flightDate` (`-108y`..`today-7d`, có clamp `29/02`), chuẩn hóa tên ASCII ICAO.

---

## 2. Cấu hình Mô hình `hiersepcnn-crf-pnr2-v2` & Dữ liệu

Artifact: [`models/hiersepcnn-v2/model.pnr2`](../../models/hiersepcnn-v2/model.pnr2) (manifest: [`manifest.json`](../../models/hiersepcnn-v2/manifest.json)).

| Thuộc tính | Track B `v1` (`hiersepcnn-v1`) | Track A `v2` (`hiersepcnn-v2`) |
|---|---:|---:|
| Kích thước nhị phân (`PNR2` INT8) | `135,924 B` (`132.7 KB`) | `529,188 B` (`516.8 KB`) |
| SHA-256 | `03b91cf3...f4aa` | `d24d107a...6bd0` |
| Tham số (`params`) | `107,423` | `472,946` |
| `dim` / `blockHidden` | `64` / `96` | `128` / `192` |
| `numBlocks` / `dilations` | `6` / `[1,2,4,1,2,4]` | `8` / `[1,2,4,8,1,2,4,8]` |
| Receptive field | `57` tokens | `121` tokens |
| `linkDim` / `charHidden` / `tokCharOut` | `32` / `24` / `48` | `48` / `32` / `64` |
| **Head 4 (`doc_type_head`)** | Không (`false`) | **Có (`true`: `0=UNKNOWN, 1=CCCD, 2=PASSPORT`)** |

**Cải thiện dữ liệu sinh (`scripts/generate-v2.ts`):** bổ sung nhãn `docAttrs` cho Head 4, kéo dài năm sinh trẻ sơ sinh `2024–2026`, đa dạng hóa header chat/email (`· HH:MM`, `đã gửi`, `From:/Sent:`), gán đại từ người đặt là `O`, đưa `gds_pnr` vào phân phối học trực tiếp của model (bỏ `tryParseGds`), và sửa chữ số thế kỷ CCCD trẻ em (`2/3`).

**Kết quả huấn luyện CPU (EP 03/6 best checkpoint trên `dev_lno_lto`):**
- `ALL_F1 = 95.37%`, `T_GEN = 100%`, `T_TYP = 100%`, `D_TYP = 100%`, `LINK = 99.3%`.

---

## 3. Parity Toán học & Hiệu năng Native C++20

- **4-Head Parity (PyTorch INT8 ↔ C++20, 40 mẫu `test_lno_lto` unseen trên `v2`):**
  - Head 1 (BIO): **`1,832 / 1,832` (`100.000%`)**
  - Head 2 (Title attrs): **`54 / 54` (`100.000%`)**, `maxDiff = 6.05e-07`
  - Head 3 (Biaffine links): **`177 / 177` (`100.000%`)**, `maxDiff = 1.41e-06`
  - Head 4 (DocType): **`53 / 53` (`100.000%`)**, `maxDiff = 1.59e-07`
- **Tokenizer Parity (C++20 ↔ TS):** **`984 / 984` tin nhắn (`43,041` tokens = `100.000%`)**, gồm `132/132` tổ hợp NFD→NFC tiếng Việt (cả thứ tự ngược `ậ/ặ/ệ/ộ`) và biến thể emoji `U+FE00..U+FE0F`.
- **Tương thích ngược `v1`:** chuyển đổi runtime `v1 ↔ v2 ↔ v1` hoạt động sạch trên cùng `Pnr2Engine`.
- **JSI Overhead (iPhone 18 Pro Max Simulator, preset hỗn hợp):** **`0.14 ms`** (`49.16 ms` tổng vs `49.02 ms` kernel Debug `-O0`).

---

## 4. Benchmark Zero-Heuristic (C++20 `NativeParser::parseToJson`)

| Bộ benchmark (`msgs / pax`) | `v1` (`133 KB`, 0 heur) | **`v2` (`517 KB`, 0 heur)** | `-O3` arm64 `p50` (`p95`) |
|---|---|---|---|
| **`test_neon`** (`100 / 191`) | `PEM 68.1% · ValPEM 77.0% · Cnt 95.0% · FAR 2.89% · Ph 2` | **`PEM 73.8% · ValPEM 84.8%`** `· Cnt 84.0% · FAR 4.43% · Ph 19` | `2.72 ms` (`4.95 ms`) |
| **`sealed_v1`** (`300 / 419`) | `PEM 49.6% · ValPEM 77.3% · Cnt 92.7% · FAR 3.05% · Ph 11` | **`PEM 56.3% · ValPEM 86.9%`** `· Cnt 95.0% · FAR 3.04% · Ph 13` | `0.93 ms` (`2.77 ms`) |
| **`sealed_v2`** (`300 / 450`) | `PEM 54.7% · ValPEM 78.4% · Cnt 93.3% · FAR 3.29% · Ph 10` | **`PEM 67.3% · ValPEM 85.8%`** `· Cnt 92.7% · FAR 3.41% · Ph 18` | `1.24 ms` (`3.05 ms`) |
| **`multi_msg_paste`** (`120 / 357`) | `PEM 57.1% · ValPEM 72.5% · Cnt 91.7% · FAR 3.41% · Ph 8` | **`PEM 75.9% · ValPEM 83.5%`** `· Cnt 84.2% · FAR 5.27% · Ph 20` | `6.41 ms` (`8.16 ms`) |
| **`opus_hard_cases`** (`80 / 170`) | `PEM 32.4% · ValPEM 48.8% · Cnt 52.5% · FAR 20.59% · Ph 74` | **`PEM 38.2% · ValPEM 51.8%`** `· Cnt 43.8% · FAR 24.37% · Ph 106` | `3.73 ms` (`10.59 ms`) |
| **`neon_hard_cases`** (`80 / 175`) | `PEM 56.6% · ValPEM 74.3% · Cnt 77.5% · FAR 8.44% · Ph 25` | `PEM 56.6% · ValPEM 73.7% · Cnt 45.0% · FAR 15.23% · Ph 69` | `4.75 ms` (`9.19 ms`) |

**Nhận xét trung thực:**
- So với `v1` (cùng điều kiện 0 JS heuristic), `v2` tăng **`PEM` trên 5/6 bộ** (`+5.7` đến `+18.8 pp`) và **`ValPEM` trên 5/6 bộ** (`+3.0` đến `+11.0 pp`), với độ trễ `-O3` chỉ `0.93 – 6.41 ms`.
- Tuy nhiên, khi bỏ các guard heuristic bên ngoài, **khách ảo (`Ph`) tăng rõ** trên cụm câu OOD/hội thoại nhiều nhiễu (`opus_hard_cases`: `74 → 106`, `neon_hard_cases`: `25 → 69`, `test_neon`: `2 → 19`). Đây là bài toán cần giải bằng **dữ liệu thật đã ẩn danh** thay vì nhồi thêm regex.

---

## 5. Vòng Kiểm toán Độc lập 3 Lượt (`gemini-4-neon`)

Toàn bộ phần C++20 (`Tokenizer`, `Pnr2Engine`, `NativeParser`, `HybridTinyAeroNer`) và script export được kiểm toán độc lập qua 3 lượt:
- **Round 1 (`FIX_NEEDED`, 4 P0 / 5 P1 / P2):** Sửa `HC`/`PP` numeric passport bị rơi hoặc nhận nhầm CCCD, chặn tràn số `dilations` & `tokCharOut`, chặn float `1e30 → int64_t` UB, chặn `std::stoi` ném exception + validate `flightDate`/`today`, bổ sung 8 dòng NFD→NFC đảo thứ tự (`ậ/ặ/ệ/ộ`), sửa `quantize_export.py` dùng `cfg` động cho `q_model`, đồng bộ leap-day `-108y` & `P`-passport khi `modelDocType != 2`, serialize `docAttrs` trong `inferJson()`, phát `UNASSIGNED_TOKENS_DROPPED` cho DOB/DOC dư, dọn dead code và sửa chữ số thế kỷ CCCD trẻ em GDS.
- **Round 2 (`FIX_NEEDED`, 0 P0 / 2 P1):** Ép `int64_t` khi trừ `dLine`/`dTok` trong `computePairFeatures` (chặn UB ở `INT32_MIN/MAX`) và nâng điều kiện cắt prefix `HC`/`PP` từ `>= 8` lên `>= 9` (giữ nguyên hộ chiếu 8 ký tự như `HC123456`, `PP123456`, `HCA12345`).
- **Round 3 (`PASS`, 0 P0 / 0 P1):** `clang++ -std=c++20 -O2 -fsanitize=address,undefined -Wall -Wextra -Werror` sạch 0 warning, 0 error, 0 leak.

---

## 6. Nâng cấp **`v3.1`** *(cập nhật hiện hành trên `models/hiersepcnn-v2/model.pnr2`)*

Sau khi phát hiện `v3` (`seed 13`) giảm `-56%` khách ảo nhưng làm rớt `38` CCCD/Passport đứng trần trên `sealed_v1`, hai phiên chẩn đoán độc lập (`claude-opus-5-6` & `gemini-4-neon`) đồng thuận **4 nguyên nhân gốc ở dữ liệu & chọn checkpoint** (0 vá `if-else`/regex ngoài model):

1. **Va chạm đầu số SĐT (`genPhone`) vs mã tỉnh CCCD (`079` TP.HCM, `038`, `086`):** mở rộng `genPhone()` từ `7 → 34` đầu số thật và nâng trọng số mã tỉnh phổ biến (`079: 2,192` CCCD vs `122` SĐT).
2. **`PP <số hộ chiếu>` không dấu `:` là `0/738` mẫu train:** bổ sung dạng không `:` (`905` mẫu) và `' pp '`/`' PP '` trong chat.
3. **Thiếu `<DOB> <CCCD trần cách khoảng trắng>`, hộ chiếu 8 ký tự (`B9988776`), và `CK <tiền>d`:** nâng `<DOB> <DOC>` từ `592 → 2,194` mẫu, bổ sung độ dài hộ chiếu `7/8`, và thêm `456` mẫu `CK <tiền>d` (`O`).
4. **Điểm mù `dev_lno_lto` & chọn checkpoint:** thêm `single_line_delim` vào `dev_mixed`, bổ sung `--init`, `--save-last`, và log riêng `DOC_F1`/`DOB_F1` trong [`neural/train.py`](../../neural/train.py). Fine-tune `v3.1` từ `v3` (`2` epochs, `lr=5e-4`, `--save-last`), **SHA-256:** `8723985d47aa2f0b51a4553b17bbc99360d265dfcc272b2da9ca51f4e18c407a` (`529,188 B`).

| Bộ benchmark (`msgs`) | `v2` PEM / FAR / Ph / Miss | **`v3.1`** PEM / ValPEM / DEM / Cnt / FAR / Ph / Miss |
|---|---:|---:|
| **`test_neon`** (`100`) | `73.8% / 4.58% / 19 / 1` | **`74.3%`** `/ 83.8% / 98.6% /` **`90.0% / 3.03% / 9`** `/ 2` |
| **`sealed_v1`** (`300`) | `56.6% / 3.08% / 13 / 3` | **`58.2% / 87.8% / 92.7% / 96.0% / 2.18% / 9 / 3`** |
| **`sealed_v2`** (`300`) | `68.0% / 3.44% / 16 / 6` | **`70.9% / 88.7% / 95.7% / 96.0% / 2.37% / 7 / 5`** |
| **`multi_msg_paste`** (`120`) | `75.9% / 5.37% / 19 / 0` | **`78.7% / 85.2% / 93.3% / 100.0% / 2.27% / 0 / 0`** |
| **`opus_hard_cases`** (`80`) | `39.4% / 23.99% / 104 / 3` | **`40.6% / 58.8% / 88.2% / 50.0% / 18.92% / 77 / 1`** |
| **`neon_hard_cases`** (`80`) | `56.0% / 13.72% / 69 / 2` | `52.6% / 70.3% /` **`91.6% / 65.0% / 8.85% / 32 / 2`** |
| **`neon_vn_shorthand`** (`60`) | `77.7% / 4.37% / 12 / 0` | **`79.3%`** `/ 91.7% / 98.8% /` **`95.0% / 1.97% / 4 / 0`** |
| **TỔNG (`1,040` tin)** | **`Ph = 252 · Miss = 15`** | **`Ph = 138 (-45%) · Miss = 13`** *(FAR giảm **7/7**, Cnt tăng **7/7**, PEM tăng **6/7**)* |

*(Tất cả 8 probe mục tiêu đều đạt: `056098190112`, `B9988776`, `079090120222`, `PP P8172635` đều `accepted`; `sn 2k5` → `date_non_dob`; `CK 7350000d` bỏ qua sạch. Lưu ý: vẫn cần `200–500` tin nhắn đại lý thật để kiểm định độc lập trước khi thay thế `Rule v0.5` làm mặc định.)*

---

## 7. Thay đổi sau bản `2.0.0` *(2026-12-26, model `v3.1` giữ nguyên)*

**Tốc độ kernel.** Lớp pointwise trong các block SepCNN chiếm khoảng 90% thời gian. Trọng số được đóng gói lúc nạp model (`cpp/PackedLinear.hpp`), tính bằng vector 128-bit, arm64 xử lý 4 token mỗi lượt, `GELU` được vector hóa, và bộ mã hóa ký tự dùng chung kernel này. Kết quả trích xuất không đổi trên `1,040` tin với cả `v1` và `v2` (lệch độ tin cậy lớn nhất `1.9e-4`).

| `p50`, Apple M2, `-O3` | `2.0.0` | Hiện tại |
|---|---:|---:|
| `test_neon` | `2.67 ms` | `0.80 ms` |
| `multi_msg_paste` | `6.27 ms` | `1.88 ms` |

`sealed_v1` hiện là `0.29 ms`, `sealed_v2` là `0.37 ms`. Chưa đo trên điện thoại.

**Luật xác định trong `NativeParser.cpp`.** Năm luật `review` (ADR-009) và giới tính theo CCCD được chấp nhận (ADR-010), không dùng từ khóa ngôn ngữ. Gộp 7 bộ: `PEM` `67.76% → 71.53%`, `FAR` `6.24% → 4.14%`, `Cov` `87.97% → 86.72%`. Cách đo và giới hạn nằm ở [tài liệu 05](05-decision-log-and-escalation-criteria.md).

**Test C++.** `native_parser_test`, `pnr2_kernel_test` (so kernel mới với bản scalar) và `mrz_reader_test` sạch với ASan + UBSan. Lệnh chạy ở [hướng dẫn 02](../dev-guide/02-quickstart-and-demo.md).

---

## 8. Bước tiếp theo khuyến nghị

1. **Thu thập 200–500 tin nhắn đại lý thật đã consent & ẩn danh** làm tập `real_heldout` để đo chính xác độ khái quát hóa (đặc biệt tỷ lệ `Ph` và `FAR`).
2. **Đo release build (`-O3` / Hermes release)** trên thiết bị Android tầm thấp thật.
3. **Không nhồi thêm heuristic/regex** vào `NativeParser.cpp`; dùng dữ liệu thật để tiếp tục cải thiện model.
