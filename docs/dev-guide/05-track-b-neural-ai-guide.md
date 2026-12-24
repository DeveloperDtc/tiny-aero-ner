# 05. Track B Neural AI — Giải thích dễ hiểu cho Developer

Từ bản `0a27e72`, **PassengerNER** có thêm một lựa chọn mới gọi là **Track B (`HierSepCNN_CRF`)** — mô hình AI thật (mạng neural học từ dữ liệu, **không dùng từ điển họ/tên hay `if-else` đoán tên**) nhưng vẫn **chạy 100% offline bằng TypeScript thuần** (không cần ONNX, ExecuTorch hay code C++ native!).

> **Cập nhật Track A v2 (`aab36a7`):** Tài liệu này giải thích bản **Track B Pure-TS (`v1`, `132.7 KB` INT8)**. Nếu bạn tích hợp **React Native production**, hãy ưu tiên **Track A v2 (`@datacomvn/tiny-aero-ner`)** chạy **100% trong C++20 Nitro** với model **`516.8 KB` INT8** qua hàm `parse(rawText, flightDate?, today?)` (xem mục 6 bên dưới và [`packages/react-native/README.md`](../../packages/react-native/README.md)).

> **Trạng thái hiện tại:**
> - **Mặc định an toàn (`src/hybrid.ts`):** vẫn giữ **Rule v0.5** (`0 KB` model) cho tới khi có dữ liệu tin nhắn đại lý thật và đo tốc độ trên máy Android yếu.
> - **Track B Pure-TS (`src/neural/index.ts`):** `v1` (`132.7 KB` INT8), giữ cho nghiên cứu/đối chiếu và **`applyDisagreementGuard`**.
> - **Track A v2 Nitro C++20 (`packages/react-native/`):** `516.8 KB` INT8, 4 heads (gồm `doc_type_head`), **0 JS heuristics**, overhead JSI `~0.14 ms`.

---

## 1. Vì sao phải làm Track B?

Ở `v0.5`, bộ rule hoạt động rất tốt nhưng đã phình tới **`4,678` dòng** `if-else`/regex/từ điển. Cứ sửa tên này (`Hân/hạn`, `Bảy/bay`, `Cáp/cap`, `Mùa A Sinh`) lại dễ vấp chỗ khác.

**Track B tách rạch ròi 2 việc:**
- **Việc của code cứng (`if-else` bắt buộc):** ngày `31/02` có tồn tại không? tuổi `ADT`/`CHD`/`INF` theo ngày bay, CCCD 12 số đúng mã tỉnh/năm sinh không? cú pháp máy GDS (`NM1`, `SSR DOCS`), chặn SĐT/tiền VND (`2500000D`).
- **Việc của AI (mạng neural tự học):** chữ nào là tên người (kể cả viết thường, không dấu, tên dân tộc/nước ngoài hiếm, bảng tách `Họ | Tên`), từ nào là giới tính/vai trò (`anh`, `chị`, `vk`, `ck`, `, nam`, `, nữ`), ngày nào là ngày sinh vs ngày bay/ngày cấp/ngày hết hạn, và ghép đúng thông tin vào đúng hành khách.

---

## 2. Quá trình làm ra Track B (Tóm tắt dễ hiểu)

1. **Iter 1:** Chạy thử lần đầu rất tốt trên mẫu sạch (`97.6% F1`), nhưng bắt nhầm nhiều câu chat Zalo thường (`96` khách ảo trên `test_neon`) do sinh quá nhiều tên giả (`35%`).
2. **Iter 2 (`babc521`):** Giảm tên giả còn `15%` và thêm câu Zalo → khách ảo tụt mạnh (`96 → 11`).
3. **Review độc lập (Opus 5.6 & Gemini 4 Neon):** Chỉ ra đúng nguyên nhân vì sao còn thua Rule v0.5 (không phải do mô hình yếu hay cần đổi sang BiGRU!):
   - Trong dữ liệu train, `, nam`/`, nữ` bị gán nhầm nhãn `O`, thiếu chữ `'Anh'`/`'Sinh'`, bảng `Họ | Tên` chưa tách thật, thiếu `NONE` link, thiếu `Ngày cấp`/`Hết hạn` đứng trước ngày sinh, và `test_neon` bị trùng 7 cụm câu chat.
   - Trong code đọc kết quả (`decode.ts`), SĐT/giờ bay lỡ chiếm chỗ CCCD/DOB, mất chữ `P` ở hộ chiếu dù có chữ `Passport`/`HC:`.
   - Phát hiện **mẹo cực hay**: chỗ nào Rule v0.5 và Neural AI **bất đồng tên**, có tới **`57.6%`** khả năng Rule đã sai!
4. **Iter 3 (`0a27e72` — hiện tại):** Sửa hết các lỗi gốc trên + tối ưu bỏ tính thừa padding CharCNN (nhanh gần gấp 2× trên Node JIT: `p50 = 9.58 ms`, `p95 = 17.49 ms`) + nối `tryParseGds` + thêm `applyDisagreementGuard` → **vượt Rule v0.5 trên cả `test_neon` và `sealed_v2`**, parity PyTorch ↔ TS **`100.000%` trên cả 3 heads**.

---

## 3. Cách gọi trong code (3 lựa chọn)

```ts
// 1. Mặc định hiện hành: Rule v0.5 (0 KB model)
import { parsePassengers } from './src/hybrid.ts';

// 2. Track B AI thuần: HierSepCNN_CRF (132.7 KB INT8, lazy import nếu muốn nhẹ startup)
import { parsePassengersNeural, applyDisagreementGuard } from './src/neural/index.ts';

const opts = { flightDate: '2026-06-15', today: '2026-01-10' };

const ruleRes = parsePassengers(text, opts);
const aiRes = parsePassengersNeural(text, opts);

// 3. Chế độ siêu an toàn (Dual-Track Guard): chỗ nào 2 bên bất đồng -> hạ xuống `review`
const safeRes = applyDisagreementGuard(ruleRes, aiRes);
```

---

## 4. Thử nhanh trên App Demo & Chạy benchmark

- **App Example bare RN (`@datacomvn/tiny-aero-ner`):** `cd packages/react-native && yarn example bundle-install && yarn example pod && yarn example ios` (hoặc `yarn example android`) → mở app → bấm tab **`Neural AI`** hoặc **`So sánh`** (có sẵn 2 preset mới: **`Paste nhiều tin Zalo`** và **`Gộp chat + bảng + GDS`**; mô hình `133 KB` chỉ được nạp khi bạn bấm vào 2 tab này, gõ phím debounce `150 ms`).
- **Xem số liệu mới nhất ngay trên terminal (tổng `980` mẫu / `1,762` khách):**

```bash
npm test                                                                          # 57 tests (8 suites)
node scripts/evaluate.ts --set test_neon --neural --compare --guard               # 100 tin Zalo
node scripts/evaluate.ts --set sealed_v2 --neural --compare --guard               # 300 tin khó
node scripts/evaluate.ts --set sealed --neural --compare --guard                  # 300 tin sealed v1
node scripts/evaluate.ts --set multi_msg_paste --neural --compare --guard         # 120 mẫu dán gộp nhiều tin
node scripts/evaluate.ts --set data/distill/opus_hard_cases.jsonl --neural --compare --guard  # 80 case siêu khó (Opus 5.6)
node scripts/evaluate.ts --set data/distill/neon_hard_cases.jsonl --neural --compare --guard  # 80 case siêu khó (Gemini 4 Neon)
```

---

## 6. Track A v2 — Gọi trực tiếp Nitro C++20 (`@datacomvn/tiny-aero-ner`)

```ts
import { createNerRunner, NitroRunner } from '@datacomvn/tiny-aero-ner';

const runner = createNerRunner();
if (runner instanceof NitroRunner) {
  runner.loadModel(pnr2V2ArrayBuffer); // models/hiersepcnn-v2/model.pnr2 (516.8 KB)
  const res = JSON.parse(runner.parse(rawText, '2026-08-20', '2026-01-10'));
  console.log(res.passengers);
}
```

- **Khác biệt lớn nhất so với Track B TS:** toàn bộ `Tokenizer` → `Chunker (≤ 512)` → `HierSepCNN_CRF 4-head` → xác thực lịch/CCCD/tuổi chạy **100% trong C++20** (0 JS heuristic, 0 `tryParseGds`, 0 regex cue-word).
- **Tài liệu kỹ thuật chi tiết:** [07-track-a-end-to-end-nitro-v2.md](../research/07-track-a-end-to-end-nitro-v2.md) và [`packages/react-native/README.md`](../../packages/react-native/README.md).

> **Lưu ý chọn checkpoint:** Bản đang ship trên `main` là **Iter 3** (thắng **5/6** bộ benchmark, vượt `Rule v0.5` **`+12.4` đến `+23.0 pp PEM`** trên 3 bộ mù mới với **`0` bịa dữ liệu / `0` tráo khách**). Kết quả thực nghiệm **Iter 4** (`multi_msg_paste` lên `79.8%` / `Ph 20`, nhưng `sealed_v1` tụt nhẹ do tỷ lệ trộn 23% quá cao và dừng sớm EP 03/8) được ghi minh bạch ở mục 7 tài liệu nghiên cứu để làm **Iter 5** cân bằng hơn.

---

## 5. Tài liệu chuyên sâu liên quan

- Chi tiết nghiên cứu, số liệu từng vòng, bootstrap CI, lệnh retrain đầy đủ: [06-track-b-neural-hiersepcnn-crf.md](../research/06-track-b-neural-hiersepcnn-crf.md)
- Nhật ký quyết định kiến trúc (ADR-006): [05-decision-log-and-escalation-criteria.md](../research/05-decision-log-and-escalation-criteria.md)
