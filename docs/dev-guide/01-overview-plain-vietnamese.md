# 01. Tổng quan Dễ hiểu về PassengerNER

> **Phạm vi:** Trang này giải thích bài toán và bộ máy **thuần TypeScript** (`src/`, luật + CRF), kèm bảng điểm của bản `v0.4`. Thư viện đang phát triển cho app là `@datacomvn/tiny-aero-ner`: Text NER chạy bằng C++ trong app, có thêm import Excel và quét ảnh giấy tờ. Phần đó là mã native nên cần bản build mới, không cập nhật qua OTA. Xem [README của gói](../../packages/react-native/README.md) và [hướng dẫn 05](05-track-b-neural-ai-guide.md).

## 1. PassengerNER giải quyết nỗi đau nào của LBA?

Khi bán vé máy bay trên ứng dụng **LBA**, nhân viên đại lý thường nhận tin nhắn Zalo, Messenger, bảng Excel hoặc chuỗi GDS/PNR từ khách rồi dán vào ô **Nhập nhanh hành khách (Quick Input)**.

Bộ tách bằng Regex cũ của LBA gặp rất nhiều lỗi thực tế nguy hiểm:
- Khách tên `PHUONG` hoặc `PHUC` bị nhận nhầm chữ `P` ở đầu là **số hộ chiếu** → mất tên đệm, điền sai số giấy tờ.
- Khách nhắn kèm số điện thoại (`0912345678`) hoặc mã chuyến bay (`VN210`) bị điền nhầm vào ô **CCCD / Hộ chiếu**.
- Khách dán tin nhắn nhiều dòng (1 khách 4 dòng, hoặc đoạn chat Zalo tự nhiên có "sinh ngày 15 tháng 3 năm 1995") bị vỡ hoàn toàn hoặc tạo ra hàng loạt **hành khách ảo**.
- Mọi dữ liệu bị bộ cũ hạ chữ thường và xóa dấu ngay từ đầu, làm mất thông tin cực quan trọng (ví dụ `năm` ≠ `nam`, `Nữ` ≠ `nu`, `Hân` ≠ `hạn`, `Võ` ≠ `vợ`).

**PassengerNER** ra đời để thay thế bộ nhập nhanh đó bằng một engine **chạy 100% offline ngay trên điện thoại**, chi phí API bằng 0, không gửi thông tin cá nhân (PII) của khách ra bên ngoài, và đặt **an toàn lên hàng đầu**: chỗ nào chắc chắn thì tự điền (màu xanh), chỗ nào nghi ngờ (như CCCD lệch năm sinh, dán theo cột Excel, hộ chiếu `P1234567` thiếu nhãn) thì gắn cờ vàng để nhân viên kiểm tra lại trong 1 giây thay vì âm thầm điền sai.

---

## 2. "AI mà chạy bằng TypeScript thuần được à?"

Câu hỏi rất hay và hoàn toàn hợp lý! Hãy hình dung việc huấn luyện và chạy mô hình giống như **trường học** và **nhân viên đi làm**:

- **Python (`training/`) là "trường học":** Máy tính dev dùng Python (`python-crfsuite`) cho mô hình đọc hàng chục nghìn ví dụ tin nhắn đặt vé, học xem khi nào một từ là `Tên khách`, `Ngày sinh`, `Giấy tờ`, hay chỉ là lời chào/chữ ký. Học xong, Python nén toàn bộ "kinh nghiệm" thành một **bảng điểm nhị phân siêu gọn** (`47.9 KB`, định dạng `int8`) rồi lưu vào file `src/crf/weights.generated.ts`.
- **TypeScript (`src/crf/viterbi.ts`) là "nhân viên đi làm":** Khi chạy trên điện thoại (Hermes JS), TypeScript không cần cài thêm Python, PyTorch hay bất kỳ thư viện C++ nặng nề nào. Nó chỉ cần đọc bảng điểm `47.9 KB` đó và cộng trừ nhân chia cơ bản để chấm nhãn trong chưa tới **1 mili-giây**.

**Lợi ích cực lớn cho team Mobile / LBA:**
- **0 KB phình binary native** (không đụng `ios/`, `android/`, CocoaPods hay Gradle).
- **Cập nhật nóng qua RevoPush OTA (`@revopush/react-native-code-push`)** ngay trong ngày mà không cần chờ App Store / Play Store duyệt.
- Chạy ngon lành trên **Expo Go** để QA và Product test ngay trên điện thoại.

> **Lưu ý quan trọng ở phiên bản `v0.4`:** Engine mặc định là **`hybrid` (thuần luật thông minh, chưa bật CRF mặc định)** vì trên các bộ test hiện tại (dữ liệu giả lập), `hybrid` đã đạt độ an toàn và ổn định rất cao, trong khi CRF 47.9 KB vẫn có sẵn nút bật (`useCrf: true`) để so sánh và chuẩn bị cho ngày có dữ liệu khách hàng thật.

---

## 3. So sánh nhanh 4 hướng tiếp cận

| Hướng tiếp cận | Tốc độ & Kích thước | Chạy Offline & RevoPush OTA? | Nguy cơ bịa thông tin? | Phù hợp cho LBA lúc này? |
|---|---|---|---|---|
| **1. Regex cũ (Legacy LBA)** | < 1 ms, 0 KB | Có | Cao (biến tên thành hộ chiếu, lấy nhầm SĐT) | Không — quá nhiều lỗi (`FAR 81.96%` trên tin Zalo) |
| **2. Hybrid thuần TS (Mặc định hiện tại)** | ~0.03 ms/khách (Node), 0 KB native | **100% Có** | **0** (chỉ trích nguyên văn + chuẩn hóa) | **Nên dùng ngay** (sau khi sửa 6 lỗi phía app LBA) |
| **3. Hybrid + CRF int8 (Tùy chọn `useCrf: true`)** | ~0.11 ms/khách (Node), +47.9 KB binary | **100% Có** | **0** | Giữ dạng tùy chọn; chỉ bật mặc định khi thắng rõ trên tin nhắn thật |
| **4. ExecuTorch / ONNX / LLM on-device** | Chậm hơn hàng trăm lần, +10 MB đến hàng trăm MB native | **Không** (mất OTA, không chạy Expo Go) | LLM có thể bịa chữ số | **Chưa nên** — chỉ xét Tiny Neural C++/Nitro nếu có ≥ 500–1,000 tin thật |

---

## 4. Sơ đồ luồng xử lý của PassengerNER

```mermaid
flowchart LR
    A["Tin nhắn gốc<br/>(giữ nguyên dấu & hoa/thường)"] --> B{"Đúng định dạng<br/>GDS / Bảng Excel?"}
    B -- "Có" --> B1["Bộ đọc GDS / Bảng<br/>(gds.ts / table.ts)"]
    B -- "Không" --> C["Che email & dòng Liên hệ<br/>(tránh rò rỉ SĐT/CCCD)"]
    C --> D["Nhận diện từng loại:<br/>Ngày sinh → Giấy tờ → Danh xưng → Tên"]
    D --> E{"Bật useCrf?"}
    E -- "Có" --> E1["CRF 47.9 KB bổ trợ<br/>tỉa nhiễu văn xuôi"]
    E -- "Không (mặc định)" --> F["Gom nhóm theo từng khách<br/>(phát hiện Paste cột)"]
    E1 --> F
    F --> G["Kiểm tra luật hàng không:<br/>Tuổi ADT/CHD/INF & chéo CCCD"]
    B1 --> H["Kết quả 3 màu:<br/>Xanh (accepted) / Vàng (review) / Trống (missing)"]
    G --> H
```

---

## 5. Điểm số của bản `v0.4` (commit `3cfc7bf`)

> [!IMPORTANT]
> **Nhắc nhở trung thực:** Mọi bảng điểm dưới đây được đo trên **dữ liệu giả lập / do AI soạn** (chưa có tin nhắn khách hàng thật đã xin phép). Kết quả đã áp dụng chế độ chấm khắt khe **tính phạt toàn bộ hành khách ảo** vào tỷ lệ điền sai (`FAR`).

### Trên 100 tin nhắn Zalo đời thường giả lập (`data/realistic/test_neon.jsonl` — 191 khách)

| Bộ xử lý | Đúng trọn vẹn 1 khách (PEM) | Đúng giá trị để bấm xác nhận (ValPEM) | Đúng số giấy tờ (DEM) | Đếm đúng số khách | Tỷ lệ điền sai không cảnh báo (FAR - thấp hơn tốt hơn) | Khách ảo (Ph) |
|---|---:|---:|---:|---:|---:|---:|
| **Legacy (LBA cũ)** | `0.52%` | `0.52%` | `15.54%` | `29.00%` | `81.96%` | `137` |
| **Hybrid (Mặc định)** | **`70.68%`** | **`79.58%`** | **`89.19%`** | **`86.00%`** | **`8.34%`** | **`18`** |
| **Hybrid + CRF (Tùy chọn)** | `71.73%` | `81.15%` | `89.19%` | `86.00%` | `7.52%` | `18` |

### Trên 300 tin nhắn ca khó / edge-case (`data/sealed_v2.jsonl` — 450 khách)

| Bộ xử lý | PEM | ValPEM | DEM | Đếm đúng số khách | FAR *(thấp hơn tốt hơn)* | Lỗi tráo dòng (Swaps) |
|---|---:|---:|---:|---:|---:|---:|
| **Legacy (LBA cũ)** | `2.22%` | `2.89%` | `34.76%` | `62.67%` | `57.43%` | `72` |
| **Hybrid (Mặc định)** | **`63.11%`** | **`83.33%`** | **`84.15%`** | **`89.67%`** | **`5.65%`** | **`2`** |
| **Hybrid + CRF (Tùy chọn)** | `61.78%` | `81.78%` | `84.15%` | `89.67%` | `6.17%` | `2` |

**Tóm lại trong 1 câu:** So với bộ cũ của LBA, `Hybrid` tăng tỷ lệ nhận diện đúng lên hàng chục lần, xóa sổ hoàn toàn lỗi bịa số giấy tờ (`Hall = 0`), giảm tỷ lệ điền sai không cảnh báo khoảng **10×** (và chỉ còn 2 lỗi tráo dòng trên 450 khách ca khó).

---

**Đọc tiếp:** [02. Bắt đầu nhanh & Hướng dẫn Chạy App Demo](02-quickstart-and-demo.md)
