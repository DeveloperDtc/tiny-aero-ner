# 03. Hướng dẫn API & Tích hợp vào Ứng dụng LBA

## 1. Cách gọi API chính: `parsePassengers(rawInput, opts)`

Khuyến nghị dùng trực tiếp `parsePassengers()` để tận dụng đầy đủ 3 trạng thái an toàn (`accepted`, `review`, `missing`), danh sách giá trị gợi ý (`alternatives`) và cảnh báo (`warnings`).

### Ví dụ TypeScript copy-paste chạy được ngay

```ts
import { parsePassengers } from './src/index.ts';

const text = [
  '1. Chồng Đặng Minh Tuấn 09/07/1983 CCCD 079083804132',
  '2. TRAN VAN B MR 01/01/1990 P1234567',
].join('\n');

const result = parsePassengers(text, {
  flightDate: '2026-06-15', // LUÔN truyền ngày khởi hành thật từ context đặt vé!
  today: '2026-01-10',      // Tùy chọn; mặc định là ngày hôm nay của thiết bị
  useCrf: false,            // Mặc định false (Hybrid thuần TS)
});

console.log(JSON.stringify(result, null, 2));
```

### Cấu trúc đầu ra `ParseResult` minh họa

```json
{
  "engine": "hybrid",
  "warnings": [],
  "unassigned": [],
  "passengers": [
    {
      "data": {
        "fullName": "DANG MINH TUAN",
        "surname": "DANG",
        "givenName": "MINH TUAN",
        "gender": "M",
        "type": "ADT",
        "birthday": "1983-07-09",
        "documentType": "CCCD",
        "documentCode": "079083804132"
      },
      "needsReview": false,
      "sourceSpan": [3, 52],
      "warnings": [],
      "fields": {
        "fullName": { "status": "accepted", "value": "DANG MINH TUAN", "source": "rule", "confidence": 0.96, "reasons": [] },
        "birthday": { "status": "accepted", "value": "1983-07-09", "source": "rule", "confidence": 0.95, "reasons": [] }
      }
    },
    {
      "data": {
        "fullName": "TRAN VAN B",
        "surname": "TRAN",
        "givenName": "VAN B",
        "gender": "M",
        "type": "ADT",
        "birthday": "1990-01-01"
      },
      "needsReview": true,
      "sourceSpan": [56, 89],
      "warnings": ["BARE_P_PASSPORT_AMBIGUOUS"],
      "fields": {
        "documentType": {
          "status": "review",
          "value": "PASSPORT",
          "source": "rule",
          "confidence": 0.6,
          "reasons": ["BARE_P_PASSPORT_AMBIGUOUS"]
        },
        "documentCode": {
          "status": "review",
          "value": "1234567",
          "alternatives": ["P1234567"],
          "source": "rule",
          "confidence": 0.6,
          "reasons": ["BARE_P_PASSPORT_AMBIGUOUS"]
        }
      }
    }
  ]
}
```

> **Chú ý quan trọng trên hành khách #2:** Vì `P1234567` không có chữ `HC:`/`Passport:` đi kèm, nên `documentCode` nằm ở `fields.documentCode` với `status: 'review'` và **`alternatives: ['P1234567']`**, còn trong `passenger.data` sẽ **không chứa `documentCode`** để không tự động điền sai!

---

## 2. Hiểu 3 trạng thái trên giao diện UI

Mỗi trường trong `passenger.fields` đều có kiểu `FieldResult<T>`:

| Trạng thái (`status`) | Gợi ý màu UI | Có xuất hiện trong `passenger.data`? | Hành động khuyến nghị trên UI LBA |
|---|---|---|---|
| **`accepted`** | Xanh lá | **Có** | An toàn để tự động điền vào form hành khách. |
| **`review`** | Vàng / Cam | **Không** | Hiển thị badge cảnh báo + giá trị `value` và các nút chọn nhanh từ `alternatives` để nhân viên xác nhận trước khi áp dụng. |
| **`missing`** | Trống / Xám | **Không** | Để trống ô nhập liệu (hoặc xóa giá trị cũ nếu đang dán đè). |

---

## 3. Bảng giải nghĩa đầy đủ `ReasonCode` (`src/types.ts`)

| Nhóm | Mã `ReasonCode` | Ý nghĩa & Cách hiển thị gợi ý cho nhân viên |
|---|---|---|
| **Phân nhóm / Bố cục** | `COLUMN_PASTE_REVIEW` | Khách dán theo cột tách rời (tên riêng, ngày sinh riêng) — cần xác nhận khớp đúng dòng. |
| | `ASSIGNMENT_AMBIGUOUS` | Không chắc danh xưng/thông tin thuộc khách đứng trước hay đứng sau. |
| | `UNASSIGNED_TOKENS_DROPPED` | Có ngày sinh/giấy tờ không hợp lệ hoặc nằm trong dòng `Liên hệ:` đã bị loại để tránh rò rỉ. |
| | `DUPLICATE_PASSENGER_HINT` | Dấu hiệu nghi ngờ trùng hành khách *(đã khai báo trong type để mở rộng)*. |
| **Giấy tờ (CCCD / Hộ chiếu)** | `BARE_P_PASSPORT_AMBIGUOUS` | Mã `P...` không kèm nhãn hộ chiếu: không rõ `P` là ký hiệu LBA hay chữ đầu thật của hộ chiếu. Cho chọn giữa `value` và `alternatives[0]`. Bản C++ gắn cờ này cho mã `P` + chữ + 7–8 số (`PB1234567`), kể cả khi có nhãn, và giữ nguyên mã gốc ở `value`. |
| | `CCCD_DOB_MISMATCH` | Năm sinh trong số CCCD 12 số **khác** năm sinh ghi bên cạnh (cả `birthday` và `documentCode` đều bị đẩy sang `review`). |
| | `CCCD_GENDER_MISMATCH` | Giới tính mã hóa trong CCCD mâu thuẫn với danh xưng (`Mr`/`Ms`/`Nam`/`Nữ`). |
| | `CCCD_INFERRED_GENDER` | Văn bản không ghi giới tính và số CCCD đang cần kiểm tra, nên giới tính suy từ số đó chỉ là **gợi ý**. Khi số CCCD được chấp nhận, giới tính được điền luôn (`accepted`, `source: 'cccd'`) và không có mã này. |
| | `CCCD_UNKNOWN_PROVINCE` | 3 số đầu của CCCD nằm ngoài dải mã tỉnh `001–096`. |
| | `CCCD_LEADING_ZERO_LOST` | CCCD còn 10–11 chữ số (thường do Excel xóa số `0` đầu). Xem `alternatives[0]` đã bù đủ 12 số. |
| | `CMND_UNCUED_REVIEW` | Chuỗi 9 chữ số không có nhãn `CMND`/`CCCD` đi kèm. |
| | `CMND_NO_LONGER_VALID` | CMND 9 số, đã hết giá trị từ 01/01/2025. Cần xin số CCCD hoặc hộ chiếu. Số hộ chiếu nước ngoài 9 chữ số cũng có thể rơi vào đây. |
| | `UNCUED_PASSPORT_SHORT` | Mã giấy tờ quá ngắn (< 8 chữ số) cần kiểm tra lại. |
| | `PHONE_REJECTED_AS_DOC` | Đã phát hiện là SĐT di động nên loại khỏi ô giấy tờ (đưa vào `unassigned`). |
| | `FLIGHT_NO_REJECTED` | Đã phát hiện là mã chuyến bay / ngày bay nên loại khỏi ô giấy tờ / DOB. |
| | `DOC_EXPIRED_OR_EXPIRY_CUE` | Ngày đi kèm nhãn `Ngày cấp`/`Hết hạn` hoặc nằm ở tương lai — không phải ngày sinh. |
| **Ngày sinh & Loại khách** | `AMBIGUOUS_DATE_ORDER` | Ngày nhập theo thứ tự `MM/DD/YYYY` thay vì `DD/MM/YYYY` — cần kiểm tra lại. |
| | `TWO_DIGIT_YEAR` | Năm sinh chỉ có 2 chữ số từ năm `2000` trở đi (vd `05JUN10`, `01/01/00`) hoặc rơi vào dải nghi hạn hộ chiếu `+1..+15` năm (vd `15/03/30`) — cần xác nhận. *(Năm `< 2000` như `99/85/95` và ký hiệu `2k*` như `2k/2k1/2k10` được tự `accepted`.)* |
| | `INCOMPLETE_DOB_YEAR_ONLY` | Chỉ có năm sinh (ví dụ `sn 1995`), thiếu ngày/tháng. Hệ thống **không** tự bịa `01/01`. |
| | `INVALID_DOB` | Ngày không tồn tại trên lịch (ví dụ `31/02/1995`). |
| | `DOB_OUT_OF_RANGE` | Ngày sinh nằm ngoài khoảng tuổi hợp lệ của LBA (`ADT`/`CHD`/`INF`). |
| | `PAX_TYPE_AGE_MISMATCH` | Loại khách ghi bằng chữ (`Mr`/`CHD`...) mâu thuẫn với tuổi tính theo `flightDate`. Riêng danh xưng trẻ em chung (`bé`, `em bé`, `Mstr`, `Miss`, `CHD`) đi với ngày sinh dưới 2 tuổi thì lấy `INF` theo ngày sinh, không tính là mâu thuẫn; `INF` đi với ngày sinh từ 2 tuổi trở lên vẫn cần kiểm tra. |
| | `CHD_OR_INF_AMBIGUOUS` | Ghi `Mstr`/`Miss`/`Bé` nhưng không có ngày sinh nên chưa phân biệt được `CHD` (2–12 tuổi) hay `INF` (< 2 tuổi). |
| **Tên & Độ tin cậy** | `SINGLE_WORD_NAME` | Tên chỉ có 1 từ — không đạt chuẩn `rxFullName` ($\ge 2$ từ) của LBA. |
| | `GLUED_TITLE` | Danh xưng bị dính liền vào tên (ví dụ `VAN ANMR`) — hệ thống đã tách, cần kiểm tra lại. |
| | `NAME_ORDER_UNCERTAIN` | Thứ tự họ/tên không chắc chắn *(khai báo trong type để mở rộng)*. |
| | `LOW_CONFIDENCE` | Độ tin cậy trích xuất thấp (ví dụ ngày dính lỗi OCR `O1/03/1995` hoặc tên CRF-only có xác suất `0.90–0.95`). Bản C++ cũng gắn cho tên không kèm ngày sinh hay giấy tờ nào trong khi khách khác cùng tin thì có. |

---

## 4. Dùng Adapter tương thích LBA (`src/adapters/lba.ts`)

Nếu cần gọi theo đúng chữ ký cũ `processString(strInput): QuickInputPassengerInfo[]` của app LBA:

```ts
import { processString, civilDateToLocalNoonIso } from './src/index.ts';

const legacyShape = processString('Nguyễn Văn An Mr 15/03/1995 001095123456', {
  flightDate: '2026-06-15',
});
// legacyShape[0]:
// {
//   fullName: 'NGUYEN VAN AN',
//   surname: 'NGUYEN',
//   givenName: 'VAN AN',
//   gender: 1,                  // LBA_Gender.MALE (LƯU Ý: FEMALE === 0!)
//   type: 'ADT',
//   birthday: '1995-03-15T...', // ISO local-noon từ civilDateToLocalNoonIso()
//   documentCode: '001095123456',
//   documentType: 'I',          // 'I' = CCCD, 'P' = PASSPORT
// }
```

> **Cảnh báo:** Adapter `processString()` chỉ xuất các trường `accepted` (từ `passenger.data`) nên **không** trả về badge `review` hay `alternatives`. Để trải nghiệm tốt nhất, màn hình Quick Input nên gọi trực tiếp `parsePassengers()`.

---

## 5. Checklist BẮT BUỘC sửa phía ứng dụng LBA trước khi tích hợp

Chi tiết dòng code cụ thể nằm tại [docs/app-integration-notes.md](../app-integration-notes.md). Tóm tắt 6 việc bắt buộc phải làm bên repo LBA:

- [ ] **1. Bỏ tiền xử lý hạ chữ thường & xóa dấu** (`quick-input-passenger-info.tsx:55`) — phải truyền nguyên văn `inputValue.current` vào `parsePassengers()`.
- [ ] **2. Luôn truyền `flightDate` thật** từ chặng bay đang đặt vào `parsePassengers(text, { flightDate })` (nếu bỏ trống, hàm sẽ tạm dùng `today`, có nguy cơ gán nhầm `CHD`/`ADT` cho khách gần sinh nhật 2 hoặc 12 tuổi).
- [ ] **3. Sửa điều kiện lưu giấy tờ** (`passengers/index.tsx:59`) — kiểm tra `if (passenger.documentCode && passenger.documentType)` thay vì `if (!!passenger.type && !!passenger.documentCode)`.
- [ ] **4. Không kiểm tra truthy trên `gender`** (`constants.ts:391`) — vì `Gender.FEMALE === 0`, luôn dùng `passenger.gender !== undefined`.
- [ ] **5. Ghép hành khách vào form theo `type` (`ADT`/`CHD`/`INF`)** (`passengers/index.tsx:40`) thay vì ghép cứng theo thứ tự `i`, và thông báo nếu số khách dư/thiếu.
- [ ] **6. Xóa trường cũ khi dán lại & thêm bước xem lại `needsReview`** (`passengers/index.tsx:40-90`) để tránh dữ liệu cũ bị dính sót và giúp nhân viên duyệt nhanh các badge vàng.

---

## 6. Import Excel & Quét ảnh giấy tờ (tích hợp sẵn trong `@datacomvn/tiny-aero-ner`)

Tất cả đều nằm chung trong **1 gói duy nhất `@datacomvn/tiny-aero-ner`** (không tách `/excel`, không tách riêng gói OCR):

```ts
import {
  openDocumentScanner,
  readPassengersFromXlsx,
  scanDocument,
  scanDocuments,
} from '@datacomvn/tiny-aero-ner';

const excelRes = readPassengersFromXlsx(xlsxBytes, { flightDate: '2026-08-20' });
const idRes = await scanDocument(imageUri, { flightDate: '2026-08-20' });

// Chỉ Android: màn quét của Google, dành cho ảnh chụp mới
const scan = await openDocumentScanner({ pageLimit: 2 });
if (scan.status === 'ok') {
  const results = await scanDocuments(scan.uris);
}
```

- **Excel (`.xlsx`):** thuần TS + `fflate`, không dùng `xlsx@0.18.5`.
- **OCR / QR:** Apple Vision (`~0 KB` iOS) / Android ML Kit unbundled Play Services (`~0.46 MB`, không đính kèm model ML Kit) + model dòng MRZ `~0.6 MB`; ảnh không thấy QR được nắn phẳng rồi đọc lại; logic parse QR/MRZ thuần TS (cũng có ở `/id-doc`). `openDocumentScanner()` trả `unavailable` trên iOS và máy không có Google Play Services: khi đó dùng màn chụp ảnh của app. Xem chi tiết tại [ADR-008](../research/08-v2-lean-ocr-excel-spec.md) và app mẫu [`packages/react-native/example/`](../../packages/react-native/example/README.md).

---

**Đọc tiếp:** [04. Hướng dẫn Mở rộng Luật & Huấn luyện lại CRF](04-how-to-extend-and-retrain.md)
