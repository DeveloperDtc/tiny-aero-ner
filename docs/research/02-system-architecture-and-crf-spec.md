# 02. Kiến trúc Hệ thống & Đặc tả CRF Thuần TypeScript

Tài liệu này mô tả chính xác kiến trúc triển khai thực tế tại commit `3cfc7bf` (`src/`). Mọi tên hàm, hằng số, ngưỡng tin cậy và cấu trúc nhị phân đều khớp 1:1 với mã nguồn.

---

## 1. Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TD
    IN["Input: rawInput + ParseOptions(flightDate, today, useCrf)"] --> GDS{"0A. tryParseGds()<br/>src/parsers/gds.ts"}
    GDS -- "Khớp NM1 / 1.1 / SSR DOCS" --> GDS_OUT["GDS Passengers + leftoverLines"]
    GDS_OUT -- "leftoverLines > 0" --> REC1["Đệ quy parsePassengers(leftover)"]
    GDS -- "null" --> TBL{"0B. tryParseTable()<br/>src/parsers/table.ts"}
    TBL -- "Khớp TSV / Pipe / CSV / ;" --> TBL_OUT["Table Passengers + leftoverLines"]
    TBL_OUT -- "leftoverLines > 0" --> REC2["Đệ quy parsePassengers(leftover)"]
    TBL -- "null" --> NORM["1. normalizeText() + tokenize()<br/>Dual-view: raw / clean / fold + UTF-16 map"]

    NORM --> MASK["0C. Email & Contact-Footer Masking<br/>@email, LH, Liên hệ, SĐT/Mail nhận vé, Quê quán, Địa chỉ"]
    MASK --> DET_DOB["2a. detectDates()<br/>src/detect/dob.ts (UTC civil date)"]
    DET_DOB --> DET_DOC["2b. detectDocuments()<br/>src/detect/document.ts (CCCD, Passport, Phone, Flight, PNR)"]
    DET_DOC --> DET_TTL["2c. detectTitles()<br/>src/detect/title.ts (Strong/Weak titles, Kinship, Glued)"]
    DET_TTL --> DET_NAM["2d. detectNames()<br/>src/detect/name.ts (Rule name spans)"]

    DET_NAM --> CRF_GATE{"opts.useCrf === true?"}
    CRF_GATE -- "Không (mặc định)" --> SEG["4. segmentPassengers()<br/>src/segment.ts"]
    CRF_GATE -- "Có" --> CRF_RUN["3. CRF Pass<br/>extractSequenceFeatures() -> decodeCrf()"]
    CRF_RUN --> FUSE["fuseNameCandidates()<br/>Conservative confidence-gated fusion"]
    FUSE --> SEG

    SEG --> VAL["5. validateAndBuildPassenger()<br/>src/validate.ts (LBA age bounds + CCCD cross-check)"]
    VAL --> OUT["ParseResult { passengers, unassigned, warnings, engine }"]
    OUT --> LBA["Optional Adapter: processString()<br/>src/adapters/lba.ts (civilDateToLocalNoonIso, LBA enums)"]
```

---

## 2. Phân rã các tầng xử lý

### 2.1. Pre-Parsers xác định (`src/parsers/gds.ts` & `src/parsers/table.ts`)
Thay vì ép cấu trúc bảng hoặc chuỗi GDS chuẩn hóa đi qua bộ phân đoạn văn bản tự do, `parsePassengers()` chạy hai bộ pre-parser ưu tiên trước:

- **GDS/PNR Pre-parser (`tryParseGds`):** Nhận diện các dòng `NM\d+`, `1.\d+`, `\d+\.` chứa dấu `/` và dòng `SSR DOCS` / `SR DOCS`.
  - Hỗ trợ tên trẻ sơ sinh trong ngoặc `(INF/MINH/15NOV25)` hoặc `(INF/NGUYEN/MINH/15NOV25)` (kế thừa họ người lớn nếu chỉ ghi tên).
  - Khớp dòng `SSR DOCS` vào hành khách cùng `fullName` **chưa có `docCode`** (tránh ghi đè khi 2 khách trùng tên).
  - Bảo toàn `leftoverLines` và gọi đệ quy `parsePassengers()` cho các dòng không phải GDS trong tin nhắn hỗn hợp (`NM1...` + dòng thường).
- **Tabular Pre-parser (`tryParseTable`):** Tự phát hiện dấu phân tách theo thứ tự ưu tiên `\t`, `|`, `;`, `,` với kiểm tra tính nhất quán số cột ($\ge 3$ cột, $\ge 2$ dòng khớp, tỷ lệ đồng nhất $\ge 60\%$) và bộ lọc chống nhầm văn xuôi có dấu phẩy.
  - Phân loại cột từ dòng tiêu đề (`classifyHeaderCell`) hoặc bỏ phiếu đa số (`inferColumnRole`) khi thiếu header.
  - **Không bao giờ** để `inferColumnRole` ghi đè cột header đã gắn nhãn tường minh `ignore` (ví dụ `Ngày cấp`, `Hết hạn`, `Nơi cấp`, `Quê quán`, `Chuyến bay`).
  - Bảo toàn các dòng ngắn (< 3 cột) qua `leftoverLines` để không làm rơi hành khách trong danh sách trộn dấu phẩy và khoảng trắng.

### 2.2. Chuẩn hóa & Tokenize hai góc nhìn (`src/normalize.ts` & `src/tokenize.ts`)
- **Dual-view representation:** Không bao giờ xóa dấu hay hạ chữ thường phá hủy chuỗi gốc như legacy LBA. Mỗi `Token` đồng thời giữ:
  - `raw` (chuỗi gốc chính xác theo UTF-16 offset `[start, end)`),
  - `clean` (NFC-normalized, chuẩn hóa NBSP/smart quotes/en-dash, bỏ zero-width),
  - `fold` (ASCII viết thường, ánh xạ tường minh `Đ/đ → D/d`),
  - `hasAccent` và `casing` (`upper | lower | title | mixed | none`),
  - `lineIdx`, `colIdx`, `tabColIdx`, `spaceBefore`, `spaceAfter`.
- **Không dùng `\b` của JS trên ký tự tiếng Việt** (vì `\b` chỉ nhận `[A-Za-z0-9_]`).
- **Tách riêng tiền tố dòng GDS:** `mergeAlnumPieces()` ghép chữ+số liền kề (`VN210`, `P1234567`, `15MAR1995`, `CCCD001095123456`) thành token `alnum`, nhưng chặn không ghép `1NGUYEN`, `1.1TRAN`, `NM1NGUYEN` ở đầu dòng.
- **Masking trước khi nhận diện (`src/parse.ts` bước 0C):** Chặn địa chỉ email (`*@*`) và các dòng/mệnh đề chân trang liên hệ (`LH`, `Liên hệ`, `Quê quán`, `Địa chỉ`, `Nơi thường trú`, `SĐT nhận/liên hệ`, `Mail/Email nhận`). Mọi thực thể ngày sinh hoặc giấy tờ rơi vào vùng mask bị loại bỏ và phát cảnh báo `UNASSIGNED_TOKENS_DROPPED`.

### 2.3. Tầng Detectors (`src/detect/`)
- **`dob.ts`:** Kiểm định ngày dân sự thuần UTC (`isValidCivilDate`), hỗ trợ `DD/MM/YYYY`, `YYYY-MM-DD`, `D tháng M năm YYYY`, `15MAR1995`, `DDMMYYYY`, lỗi OCR (`O1/03/1995`, `15//03/1995`), và năm sinh thiếu ngày (`INCOMPLETE_DOB_YEAR_ONLY` — không tự điền `01/01`). Phân biệt dấu tiếng Việt giữa tên riêng **`Hân`** và nhãn **`hạn`** (`hết hạn`) trước ngày tháng.
- **`document.ts`:** Tách bạch `document`, `phone` (VN mobile `0[35789]\d{8}`, `+84...`), `flight` (`AIRLINE_CODES` + 1–4 số), `pnr` (6 ký tự chữ+số).
  - Yêu cầu hộ chiếu phải chứa ít nhất 1 chữ số và dài 6–13 ký tự (triệt tiêu triệt để lỗi legacy biến tên `PHUONG`, `PHUC` thành hộ chiếu).
  - Luật tiền tố `P` thống nhất (Round 2): có cue (`HC:`, `Passport:`, `Hộ chiếu:`) → giữ nguyên verbatim; dạng `P\d{7,8}` hoặc `P[A-Z]\d{7}` không có cue → trạng thái `review` (`BARE_P_PASSPORT_AMBIGUOUS`) kèm `alternatives: [verbatim]`; các dạng `P` khác như `P321123321111` → cắt `P`.
  - Giải mã siêu dữ liệu CCCD 12 số (`decodeVnCccdMeta`): kiểm tra mã tỉnh `001–096`, thế kỷ & giới tính (chữ số thứ 4: `0/2` nam, `1/3` nữ), năm sinh 2 chữ số (chữ số 5–6).
  - Nhận diện CCCD bị Excel cắt số `0` đầu (10–11 chữ số không phải SĐT) → gắn `CCCD_LEADING_ZERO_LOST` với `alternatives: [padded12]`.
- **`title.ts`:** Phân biệt danh xưng mạnh (`Mr`, `Ms`, `Mrs`, `Mstr`, `Miss`, `Male`, `Female`, `ADT`, `CHD`, `INF`), cụm tiếng Việt (`Bé trai`, `Bé gái`, `Con trai`, `Con gái`, `Em bé`, `Trẻ em`, `Sơ sinh`, `Người lớn`, `Vợ`, `Chồng`, `Chú`, `Mẹ`, `Bố`, `Em gái`, `Em trai`) và danh xưng yếu theo ngữ cảnh (`Anh`, `Chị`, `Nam`, `Nữ`, `Bé`, `Cháu`). Chống nhầm tên thật (`Nguyễn Hoàng Anh`, `Trần Phương Nam`, `Lê Bảo Nam`, `Nguyễn Nhật Nam`, `Phạm Thanh Nữ`, `Châu Trọng Lộc`) và cụm xưng hô người nhắn (`chị ơi`, `nhà chị`, `đặt giúp em`).
- **`name.ts`:** Gom chuỗi token tên liên tục cho phép ký tự nối tên (`/`, `-`, `'`), bảo vệ tên nước ngoài (`O'Connor`, `Jean-Luc`, `SMITH/JOHN`), tên dân tộc thiểu số (`A Sủ`, `H'Hen Niê`, `Sùng A Phủ`, `Rơ Chăm H'Yến`), tên chữ thường không dấu (`nguyen van an`, `trần thị hoa`, `tran thi lan`), tên `Đoàn` / `Sinh` / `Hân`, và bỏ qua địa danh sau động từ di chuyển (`đi`/`ra`/`tới`/`đến`/`bay`). Lexicon `VN_SURNAMES` và `VN_MIDDLE_WORDS` chỉ đóng vai trò tín hiệu mềm (soft cues), không bao giờ lọc bỏ tên ngoại quốc.

### 2.4. Phân đoạn hành khách (`src/segment.ts`)
- **Phát hiện Column Paste (`detectColumnPaste`):** Khi có $\ge 2$ tên trên các dòng tách biệt và toàn bộ khối DOB hoặc DOC nằm hoàn toàn trước hoặc sau khối tên (không xen kẽ), ghép theo chỉ số nhưng **luôn gắn `COLUMN_PASTE_REVIEW`** (`isColumnPasteVerifiedByCccd` luôn trả về `false` theo đồng thuận bảo vệ an toàn vì hai khách có thể trùng năm sinh hoặc đảo thứ tự).
- **Dual-Direction Slot Accumulator:** Chạy gom cụm theo cả hai chiều `forward` và `backward`. Nếu hai chiều bất đồng về số lượng nhóm hoặc cách gán `title` cho hành khách, gắn `ASSIGNMENT_AMBIGUOUS`.
- **Unanchored Orphan Noise Pruning:** Nếu tin nhắn đã có ít nhất 1 hành khách được neo (`DOB`, `DOC`, hoặc `TITLE`), tự động loại bỏ các đoạn tên trơ lơ lửng trong câu văn xuôi/địa danh/chữ ký mà không cần liệt kê cứng danh sách thành phố.

---

## 3. Đặc tả CRF 9 nhãn BIO & Binary Format `PNER` v1

### 3.1. Tập nhãn 9-tag BIO (`src/types.ts`)
```ts
export const BIO_LABELS = [
  'O', 'B-NAME', 'I-NAME', 'B-DOB', 'I-DOB', 'B-DOC', 'I-DOC', 'B-TITLE', 'I-TITLE',
] as const;
```
**Lý do chọn 9 nhãn thay vì 13 hoặc 15 nhãn:**
- Các thực thể phụ như `PHONE`, `FLIGHT`, `PNR`, `NON_DOB` đã được nhận diện chính xác cao bằng quy tắc xác định và đưa vào `hardBlocked` trước khi giải mã CRF.
- Giảm từ 15 → 9 nhãn làm giảm ma trận chuyển trạng thái từ $15^2 = 225$ xuống còn $9^2 = 81$ (giảm 2.8× chi phí tính toán ở vòng lặp trong Viterbi và Forward-Backward, đồng thời giảm thưa dữ liệu trên tập nhỏ).
- Thực tế trong tầng fusion (`src/parse.ts`), CRF **chỉ được phép bổ trợ hoặc tỉa gọn span `NAME`**; tuyệt đối không được ghi đè các luật đã kiểm định cho `DOB`, `DOC`, `PHONE`, hay `FLIGHT`.

### 3.2. Cầu nối trích xuất đặc trưng Single-Source-of-Truth (`src/crf/features.ts`)
Để đạt **0% train/serve skew**, Python (`training/train.py`) **không** viết lại bộ trích xuất đặc trưng. Thay vào đó, `scripts/export-features.ts` gọi trực tiếp `tokenize()` và `extractSequenceFeatures()` của TypeScript để xuất ra file `data/generated/*.features.jsonl`.

- **Sanitization (`sanitizeFeatVal`):** Thay `\r`, `\n`, `\t`, khoảng trắng bằng `_`, dấu `:` thành `_C_`, và cắt tối đa 20 ký tự để tránh xung đột với cú pháp trọng số nội bộ của `python-crfsuite`.
- **Các nhóm đặc trưng tại token $i$:**
  1. *Bias & lexical/shape:* `b`, `w=<fold>`, `k=<kind>`, `c=<casing>`, `sh=<wordShape>` (nén các chuỗi lặp `d`/`X`/`x` $\ge 3$ ký tự thành `dd+`/`XX+`/`xx+`), `acc=1`.
  2. *Subword n-grams:* tiền tố `p2`, `p3`; hậu tố `s2`, `s3`, `s4` (cho `word`/`alnum`).
  3. *Structural & regex hints:* `name_conn=1` (`/`, `-`, `'`, `’`), `delim=1`, độ dài chữ số (`dl`, `is_d12`, `is_d9`, `is_d10`, `is_d8`, `is_d4`, `is_phone`), dạng chữ-số (`al`, `is_flt`, `is_pdoc`, `is_pp`, `is_gdsdob`).
  4. *Domain cues:* nhãn trường (`lbl_name`, `lbl_dob`, `lbl_doc`, `lbl_gen`, `lbl_ph`, `lbl_flt`), danh xưng (`strong_title`, `weak_title`, `kin`, `prose`), từ điển mềm (`vn_sur`, `vn_mid` — có thể tắt qua `disableNameLexicon` để chạy ablation tên lạ).
  5. *Line-level layout:* `col0`, `tabc` (0..6), nhóm độ dài dòng `llb` (`s`/`m`/`l`), `ln_doc`, `ln_col`, `ln_sl`, `BOS`, `EOS`.
  6. *Cửa sổ ngữ cảnh $\pm 2$ (`m2:`, `m1:`, `p1:`, `p2:`):* `w`, `k`, `c`, và toàn bộ cờ hint của lân cận (hoặc `PAD` ngoài biên).
  7. *Bigrams:* `bg=<kind_{i-1}>_<kind_i>`, `wbg=<fold_{i-1}>_<fold_i>`, `fbg=<kind_i>_<kind_{i+1}>`.

### 3.3. Băm FNV-1a 32-bit & Định dạng nhị phân `PNER` v1
Cả TypeScript (`src/crf/hash.ts`) và Python (`training/export.py`) dùng chung đúng một hàm băm **FNV-1a 32-bit** trên byte UTF-8 (offset basis `0x811c9dc5`, prime `0x01000193`), trong TS mã hóa UTF-8 thủ công không cần cấp phát `TextEncoder` để tối ưu trên Hermes.

Bố cục nhị phân **Little-Endian** (`training/export.py` → `src/crf/viterbi.ts`, giới hạn cứng `MAX_RAW_BYTES = 150 KB`):

| Phần | Offset (bytes) | Kích thước | Kiểu dữ liệu | Mô tả |
|---|---:|---:|---|---|
| Magic | `0..3` | 4 B | `char[4]` | `'P' 'N' 'E' 'R'` (`0x50 0x4E 0x45 0x52`) |
| Version | `4` | 1 B | `uint8` | `1` |
| NumLabels | `5` | 1 B | `uint8` | `9` (`BIO_LABELS.length`) |
| Reserved | `6..7` | 2 B | `uint16` | `0` |
| `stateScale` | `8..11` | 4 B | `float32` | $\max |w_{\text{state}}| / 127.0$ dùng giải lượng tử hóa `int8` |
| `numEntries` | `12..15` | 4 B | `uint32` | Số lượng cặp `(featureHash, labelIdx)` khác 0 |
| `transitions` | `16..339` | 324 B | `float32[81]` | Ma trận chuyển nhãn $9 \times 9$ (row-major `prev * 9 + cur`) |
| `entries` | `340..end` | $6 \times N$ B | `{uint32, uint8, int8}[N]` | Sắp xếp tăng dần theo `(featureHash, labelIdx)` để tra cứu nhị phân `lowerBound` |

> **Lưu ý triển khai:** Định dạng `PNER` v1 **không** lưu mảng `priors` tách biệt; xác suất khởi đầu được học qua đặc trưng `BOS` trong `entries` kết hợp ràng buộc cứng `isValidStart(y)` trong decoder.

**Thống kê artifact thực tế tại `3cfc7bf` (`src/crf/weights.generated.ts`):**
- `version`: `1`
- `entryCount`: **`8,112`** (đã loại bỏ `16,524` trọng số bị lượng tử hóa về `0`)
- `rawBytes`: **`49,012` bytes (`47.9 KB`)** — kiểm chứng: $16 + 324 + 8{,}112 \times 6 = 49{,}012$ bytes
- `base64Len`: `65,352` ký tự; kích thước file TS: **`64.1 KB`**
- Độ đồng thuận nhãn TS int8 vs `python-crfsuite` float (`test/crf-parity.test.ts`): **`99.602%` (`3,507 / 3,521` tokens)**

### 3.4. Viterbi + BIO-Masked Forward-Backward (`src/crf/viterbi.ts`)
Một lỗi tinh vi được phát hiện trong đợt Opus 5.6 review là phiên bản cũ chỉ áp dụng BIO transition mask cho Viterbi nhưng **quên áp dụng mask cho Forward-Backward**, khiến tổng phân hoạch $\log Z$ cộng cả các đường đi bất hợp lệ (ví dụ `O → I-NAME` hoặc `I-DOB` ở $t=0$), làm sai lệch xác suất biên (marginal) tới `0.32–0.53`.

Tại `3cfc7bf`, cả Viterbi và Forward-Backward đều dùng chung đúng 2 vị từ hợp lệ:
- `isValidStart(y)`: không cho phép nhãn `I-*` tại $t = 0$.
- `isValidTrans(py, y)`: nếu `y` là `I-X` thì `py` bắt buộc phải là `B-X` hoặc `I-X`.

Công thức tính xác suất biên tại vị trí $t$ cho nhãn tối ưu $y_t^*$:

$$p(y_t^* \mid x) = \exp\Big(\alpha_t(y_t^*) + \beta_t(y_t^*) - \log Z_{\text{BIO}}\Big), \quad \log Z_{\text{BIO}} = \bigoplus_{y=0}^{L-1} \alpha_{T-1}(y)$$

với phép cộng log-space `logSumExp` có ổn định số học. Độ tin cậy của một span `NAME` $[s, e)$ trích từ CRF được lấy bảo thủ bằng giá trị nhỏ nhất trên toàn span:

$$c_{\text{span}} = \min_{t \in [s, e)} p(y_t^* \mid x)$$

### 3.5. Cơ chế Conservative Confidence-Gated Fusion (`src/parse.ts:fuseNameCandidates`)
Khi `opts.useCrf === true`, CRF chạy song song với rule detector và chỉ kết hợp cho ứng viên `NAME` theo 5 luật bảo thủ:

1. **Giữ mặc định rule name:** Nếu không có span CRF nào chồng lấn, giữ nguyên kết quả rule.
2. **Bảo vệ dấu câu tên ngoại quốc/GDS:** Nếu span gốc chứa `'`, `’`, `-`, hoặc `/` (`O'Connor`, `Jean-Luc`, `SMITH/JOHN`), tuyệt đối không cho CRF rút ngắn tên.
3. **Tỉa nhiễu văn xuôi (Prose Trimming):** Chỉ thay thế rule name bằng CRF name nếu CRF là tập con chặt của span rule, có $\ge 2$ từ, `confidence >= 0.85`, và rule không có dấu `/` tường minh.
4. **Cứu tên đơn / độ tin cậy thấp:** Nếu rule chỉ bắt được 1 từ (`SINGLE_WORD_NAME`) hoặc `confidence < 0.75`, cho phép CRF thay thế khi CRF có $\ge 2$ từ và `confidence >= 0.85`.
5. **Bổ sung tên bị rule bỏ sót (CRF-only):** Chỉ thêm mới nếu CRF có $\ge 2$ từ và `confidence >= 0.90`; nếu $0.90 \le c < 0.95$ thì tự động gắn cờ `LOW_CONFIDENCE` để chuyển sang `review`.
6. **Xử lý hậu kỳ đồng bộ:** Tách danh xưng dính liền (`ANMR`, `BINMS`) trên cả đường rule lẫn đường CRF, và chỉ loại bỏ weak title nằm gọn bên trong một span tên đã fuse có `confidence >= 0.82`.

---

## 4. Kiểm định nghiệp vụ hàng không & hợp đồng ngày giờ (`src/validate.ts` & `src/adapters/lba.ts`)

### 4.1. Ngưỡng tuổi chính xác theo LBA (`inferPaxTypeFromDob`)
Khớp tuyệt đối với `getMaxMinPassengerBirthday` của ứng dụng LBA (tính toán thuần UTC trên civil date `YYYY-MM-DD`):

| Loại khách | Ngày sinh nhỏ nhất (bao gồm) | Ngày sinh lớn nhất (bao gồm) | Ghi chú quan trọng |
|---|---|---|---|
| `ADT` (Người lớn) | `flightDate - 108y` | `flightDate - 12y` | Tính theo ngày khởi hành `flightDate` |
| `CHD` (Trẻ em) | `flightDate - 12y + 1d` | `flightDate - 2y` | Tính theo ngày khởi hành `flightDate` |
| `INF` (Em bé) | `flightDate - 2y + 1d` | `today - 7d` | Cận trên tính theo **`today`** (không phải `flightDate`) |

Nếu `dob` nằm ngoài cả 3 khoảng trên → trả về `'OUT_OF_RANGE'` và gắn `DOB_OUT_OF_RANGE` (`review`).

### 4.2. Kiểm tra chéo CCCD & Ưu tiên nguồn suy luận
- **CCCD vs DOB (`CCCD_DOB_MISMATCH`):** Trong `src/validate.ts`, nếu năm sinh giải mã từ 12 số CCCD khác năm sinh trong `birthday`, hệ thống đánh dấu `review` cho **cả hai trường** `documentCode`/`documentType` **và** `birthday`. *(Lưu ý nợ kỹ thuật: `src/parsers/table.ts` hiện mới gắn `CCCD_DOB_MISMATCH` vào `documentCode`/`documentType`, chưa gắn sang `birthday`.)*
- **CCCD vs Gender:**
  - Có title tường minh và khớp CCCD → `accepted`.
  - Có title tường minh nhưng mâu thuẫn CCCD → gắn `CCCD_GENDER_MISMATCH` (`review`) cho cả `gender` và `document*`.
  - Không có title, chỉ có CCCD (ADR-010) → theo trạng thái của `documentCode`: số được chấp nhận thì `gender` là `accepted` với `source: 'cccd'`; số đang `review` thì `gender` cũng `review` với lý do `CCCD_INFERRED_GENDER`.
- **Thứ tự ưu tiên `type`:** `DOB + flightDate` > title tường minh. Nếu mâu thuẫn (ngoại trừ trường hợp `MSTR`/`MISS` mơ hồ giữa `CHD` và `INF` được DOB làm rõ), gắn `PAX_TYPE_AGE_MISMATCH` (`review`) kèm `alternatives: [titleType]`. Nếu chỉ có `MSTR`/`MISS`/`Bé` mà không có DOB → gắn `CHD_OR_INF_AMBIGUOUS` (`review`) với `alternatives: ['INF']`.
- **Chuyển đổi ngày giờ an toàn múi giờ (`src/adapters/lba.ts`):** Core luôn giữ civil date `'YYYY-MM-DD'`. Adapter `processString()` chuyển sang ISO local-noon qua `civilDateToLocalNoonIso()` (`new Date(y, m - 1, d, 12, 0, 0, 0).toISOString()`) để tránh lệch ngày khi chạy ở các múi giờ từ `UTC-10` đến `UTC+11` (được kiểm thử tự động trên cả `TZ=UTC` và `TZ=America/New_York`).

---

**Đọc tiếp:** [03. Bộ dữ liệu, Phương pháp Sinh mẫu & Chống rò rỉ (Anti-Leakage)](03-datasets-methodology-and-anti-leakage.md)
