# 01. Định nghĩa Bài toán & Tổng quan Nghiên cứu Liên quan

## 1. Bối cảnh nghiệp vụ & đặc thù miền hàng không

Trong quy trình đặt vé máy bay tại đại lý (OTA / phòng vé) sử dụng ứng dụng di động **LBA** (React Native 0.88, Hermes engine, cập nhật OTA qua `@revopush/react-native-code-push 2.6.3`), nhân viên đặt vé thường xuyên nhận thông tin hành khách dưới dạng văn bản tự do sao chép từ Zalo, Messenger, SMS, Email, Excel/Google Sheets hoặc màn hình GDS/PNR (Amadeus, Sabre, Galileo), sau đó dán vào ô **Quick Input** để tự động điền form hành khách.

Đặc thù của bài toán trích xuất thông tin hành khách hàng không khác căn bản với NER tổng quát ở 3 điểm:

1. **Chi phí sai sót bất đối xứng cực lớn (Asymmetric Error Cost):**
   Một sai sót im lặng (silent error) — ví dụ sai 1 chữ số CCCD/Hộ chiếu, cắt mất tên đệm (`PHUONG`, `PHUC` bị nhận nhầm là Passport `P...`), tráo ngày sinh giữa 2 hành khách, hoặc gán sai loại khách `ADT`/`CHD`/`INF` — có thể dẫn đến từ chối lên máy bay (boarding denial) hoặc phát sinh phí đổi tên/xuất lại vé (reissue penalty). Do đó, **bỏ sót có kiểm soát (`missing`) hoặc yêu cầu xác nhận (`review`) luôn an toàn hơn nhiều so với tự điền sai không cảnh báo (`false accept`)**.
2. **Yêu cầu không ảo giác tuyệt đối (Zero Hallucination):**
   Mọi chuỗi định danh (`fullName`, `documentCode`) phải mang tính **trích xuất (extractive)** dựa trên span gốc trong văn bản (hoặc chuẩn hóa xác định như bỏ dấu tiếng Việt `Đ/đ → D/d` theo chuẩn tên vé IATA/LBA `rxFullName`). Mô hình không được phép tự bịa ký tự hay tự nội suy ngày `01/01` khi khách chỉ ghi năm sinh.
3. **Ràng buộc triển khai di động nghiêm ngặt:**
   Chạy **100% offline**, chi phí API bằng 0, không gửi dữ liệu PII hành khách ra máy chủ bên thứ ba, độ trễ cỡ mili-giây trên thiết bị di động (Hermes), và lý tưởng nhất là **0 KB native binary delta** để tương thích hoàn toàn với cập nhật nóng RevoPush OTA và quy trình chạy nhanh trên Expo Go.

---

## 2. Định nghĩa bài toán hình thức (Formal Problem Formulation)

### 2.1. Đầu vào và đầu ra

Cho đầu vào gồm văn bản thô $x \in \Sigma^*$ (UTF-16, giữ nguyên dấu tiếng Việt, chữ hoa/thường, ký tự `\t`, `\n`) cùng ngữ cảnh nghiệp vụ:

$$m = (\text{flightDate}, \text{today}) \in \mathcal{D} \times \mathcal{D}$$

trong đó $\mathcal{D}$ là tập ngày lịch dân sự (civil date) định dạng `YYYY-MM-DD`.

Hệ thống thực hiện ánh xạ:

$$f(x, m) \mapsto \left( \hat{\mathcal{P}}, \hat{\mathcal{U}}, \hat{\mathcal{W}} \right)$$

với:
- $\hat{\mathcal{P}} = \langle \hat{p}_1, \hat{p}_2, \dots, \hat{p}_K \rangle$ là danh sách có thứ tự các hành khách trích xuất được ($K \ge 0$).
- Mỗi hành khách $\hat{p}_k$ gồm 8 trường có cấu trúc $\mathcal{F} = \{\text{fullName}, \text{surname}, \text{givenName}, \text{gender}, \text{type}, \text{birthday}, \text{documentType}, \text{documentCode}\}$.
- Mỗi trường $a \in \mathcal{F}$ được biểu diễn dưới dạng hợp đồng an toàn 3 trạng thái (calibrated tri-state contract) `FieldResult<T>`:

$$\hat{p}_k[a] = \left( s_a \in \{\texttt{accepted}, \texttt{review}, \texttt{missing}\},\; v_a,\; \text{alt}_a,\; [i_a, j_a),\; \text{src}_a,\; c_a,\; \mathcal{R}_a \right)$$

trong đó $[i_a, j_a)$ là raw UTF-16 offset trên $x$, $\text{alt}_a$ là danh sách giá trị ứng viên thay thế (ví dụ `P1234567` vs `1234567`, hoặc CCCD bị Excel cắt số `0` đầu), $c_a \in [0, 1]$ là điểm tin cậy, và $\mathcal{R}_a \subseteq \text{ReasonCode}$ là tập lý do tường minh.
- Tập dữ liệu được phép tự động điền vào form (`PassengerResult.data`) chỉ chiếu duy nhất các trường có $s_a = \texttt{accepted}$:

$$\text{data}(\hat{p}_k) = \{ (a, v_a) \mid a \in \mathcal{F},\; s_a = \texttt{accepted},\; v_a \neq \bot \}$$

- $\hat{\mathcal{U}}$ (`unassigned`) lưu các span nhiễu có cấu trúc đã nhận diện và loại trừ có chủ đích (`phone`, `flight`, `pnr`, `date_non_dob`, `noise`); $\hat{\mathcal{W}}$ (`warnings`) là tập cảnh báo cấp thông điệp.

### 2.2. Bài toán tối ưu phân tầng ưu tiên an toàn

Khác với bài toán NER chuẩn chỉ tối ưu token/span $F_1$, PassengerNER tối ưu theo thứ tự từ điển ưu tiên an toàn (safety-first lexicographic objective):

1. **Ràng buộc cứng (Hard Safety Constraints):**
   - $\text{Hallucinations} = 0$ (không có mã giấy tờ hoặc chuỗi không bắt nguồn từ văn bản gốc).
   - Giảm thiểu tối đa **Cross-Passenger Swaps** (tráo `birthday` hoặc `documentCode` giữa hai hành khách trong cùng tin nhắn).
   - Giảm thiểu **Phantom Passengers** (`Ph` — sinh hành khách ảo từ tin nhắn hỏi giá, chữ ký liên hệ, địa chỉ, hoặc tuyến bay).
2. **Mục tiêu sơ cấp — Kiểm soát False Accept Rate (FAR):**
   $$\text{FAR} = \frac{\text{\# trường } \texttt{accepted} \text{ sai (bao gồm cả trường của khách ảo và trường đáng lẽ phải } \texttt{review}\text{)}}{\text{\# tổng trường } \texttt{accepted}}$$
   Một thay đổi mô hình chỉ được chấp nhận nâng cấp nếu **không làm xấu FAR** ($\Delta \text{FAR} \le 0$).
3. **Mục tiêu thứ cấp — Tăng mức độ hoàn chỉnh:**
   - **PEM** (*Passenger Exact Match*): Tỷ lệ hành khách khớp 100% toàn bộ 6 trường đánh giá (`fullName`, `birthday`, `gender`, `type`, `documentType`, `documentCode`) cả về giá trị lẫn trạng thái `accepted`/`review`.
   - **ValPEM** (*Value-level Passenger Exact Match*): Tỷ lệ hành khách có giá trị trích xuất đúng (kể cả khi hệ thống chủ động gắn cờ `review` để người dùng xác nhận nhanh).
   - **DEM** (*Document Exact Match*), **Count Accuracy**, và **Coverage** (tỷ lệ trường gold được `accepted`).

---

## 3. So sánh các Paradigm tiếp cận

| Tiêu chí | 1. Regex / Rule thuần (Legacy LBA) | 2. Hybrid Deterministic + Optional Sparse Int8 CRF (PassengerNER) | 3. Tiny Neural Offline (`CharCNN-BiGRU-CRF` / `Dilated-CNN`, ~41K–145K params) | 4. Generative On-Device SLM / Cloud LLM (270M–8B+) |
|---|---|---|---|---|
| **Bản chất trích xuất** | Biểu thức chính quy tuần tự, hủy dấu sớm | Pre-parser (GDS/Table) + Dual-view Tokenize/Detect + Optional 9-tag CRF + Validator | Neural sequence labeling (BIO tagging) | Sinh chuỗi JSON / structured output |
| **Nguy cơ ảo giác (Hallucination)** | Cao (biến tên `PHUONG` thành passport, lấy nhầm SĐT/số chuyến bay) | **0** (extractive span-based) | **0** (extractive BIO tagging) | Khác 0 (có thể sai chữ số CCCD/ngày sinh hoặc bịa trường) |
| **Kích thước model & runtime** | 0 KB | **0 KB** (`hybrid`) hoặc **47.9 KB** raw binary (`hybrid+crf`), **0 KB native delta** | ~50–180 KB INT8 weights + **bắt buộc C++/JSI Nitro hoặc ExecuTorch runtime (nhiều MB)** | 150 MB – 4 GB+ weights + native runtime (hoặc phụ thuộc mạng & phí API) |
| **Tương thích RevoPush OTA & Expo Go** | Có | **100% tương thích** (pure TypeScript) | Không (cần native build / dev client mới khi đổi kernel) | Không (native runtime nặng, không chạy Expo Go) |
| **Độ trễ 10 khách (Hermes/no-JIT)** | < 1 ms | `hybrid`: ~1.1 ms (`node --jitless`); `hybrid+crf`: ~9.5–10.2 ms (`node --jitless`, v0.1 ref) | BiLSTM `h=32` pure JS: **49.5 ms** / 60 tokens (không khả thi ở JS; cần C++/JSI) | Hàng trăm ms đến nhiều giây/tin nhắn |
| **Khả năng xử lý ngữ cảnh hội thoại tự do** | Rất yếu (0.52% PEM trên `test_neon`) | Mạnh trên cấu trúc chuẩn & bán cấu trúc; cửa sổ ngữ cảnh CRF cố định ±2 token | Tốt hơn ở ngữ cảnh hội thoại dài khi có **đủ dữ liệu thật** | Rất mạnh về ngôn ngữ tự nhiên nhưng tốn tài nguyên & rủi ro PII/latency |
| **Phù hợp giai đoạn hiện tại (0 real data)** | Đã lỗi thời | **Tối ưu nhất** | Chưa đủ dữ liệu thật để vượt overfit | Không đạt ràng buộc size/latency/OTA/privacy |

---

## 4. Tổng quan & phản biện các công trình tham khảo

### 4.1. Sequence Labeling cổ điển & Neural: CRF và BiLSTM-CRF
- **Linear-Chain CRF & Discriminative Training** (Lafferty et al., 2001; Collins, 2002): Mô hình xác suất có điều kiện bậc 1 trên chuỗi nhãn $P(y \mid x) = \frac{1}{Z(x)} \exp\left(\sum_t \psi_t(y_t, x) + \sum_t T(y_{t-1}, y_t)\right)$. Ưu điểm vượt trội trong môi trường ít dữ liệu và tài nguyên siêu nhỏ là không gian tham số thưa (sparse), tối ưu lồi với điều chuẩn $L_1/L_2$ (L-BFGS), giải mã chính xác bằng Viterbi và tính xác suất biên (marginal probability) chuẩn hóa bằng Forward-Backward.
- **BiLSTM-CRF** (Huang et al., 2015; Lample et al., 2016): Kết hợp biểu diễn ký tự (Char-LSTM/Char-CNN) + BiLSTM ngữ cảnh hai chiều + tầng CRF. Đây là kiến trúc chuẩn mực khi có tập dữ liệu lớn mang tính ngữ cảnh cao. Tuy nhiên, phép đo thực nghiệm làm proxy cho Hermes (`node --jitless` trên Apple M2, chuỗi 60 token, p50, thực hiện ở Round 1 bởi Opus 5.6) cho thấy:
  - Sparse Linear-Chain CRF (13 nhãn tham chiếu): **2.2 ms**
  - BiLSTM `h=32` viết bằng JS thuần: **49.5 ms**
  - BiLSTM `h=64` viết bằng JS thuần: **163.0 ms**
  Kết luận kỹ thuật: nếu sau này leo thang lên kiến trúc neural, **không bao giờ chạy neural network bằng JS thuần trên Hermes** — bắt buộc phải triển khai bằng C++/JSI (Nitro) hoặc runtime native chuyên dụng.

### 4.2. Knowledge Distillation (Hinton et al., 2015)
- Chưng cất tri thức (teacher LLM → student tiny model) chỉ phát huy hiệu quả thực sự khi phân phối dữ liệu đầu vào (unlabeled real messages) phản ánh đúng phân phối production. Dùng LLM vừa sinh văn bản tổng hợp vừa gán nhãn cho student dễ tạo ra vòng lặp đóng (synthetic echo chamber), dẫn tới student học thuộc phong cách sinh câu của teacher thay vì lỗi chính tả, viết tắt và cách ngắt dòng thực tế của đại lý Việt Nam. Do đó, distillation chỉ nên cân nhắc khi đã có nguồn tin nhắn thật ẩn danh làm tập unlabeled pool.

### 4.3. Bài học từ Chotu-TTS v0.3 (~792K params, < 1 MB INT8)
- **Điểm có thể học hỏi:** Chotu-TTS v0.3 chứng minh rằng các mô hình chuyên biệt miền hẹp (narrow-domain) sau khi lượng tử hóa INT8 có thể đạt kích thước < 1 MB mà vẫn giữ chất lượng hữu dụng trên thiết bị biên.
- **Điểm không chuyển giao trực tiếp:** TTS là bài toán sinh tín hiệu sóng liên tục (continuous waveform generation) — sai số nhỏ ở mức biên độ chỉ làm âm thanh hơi khác nhẹ. Ngược lại, PassengerNER là bài toán trích xuất lược đồ đóng (closed-schema extractive tagging) có tính rời rạc tuyệt đối: lệch 1 chữ số trong số CCCD hoặc hộ chiếu là sai hoàn toàn.

### 4.4. Phản biện Weight-Space Programming (WSP) & Activation Steering
Trong Round 2 consensus giữa `claude-opus-5-6` và `gemini-4-neon`, hướng Weight-Space Programming đã được đánh giá và **bác bỏ cho production** vì 3 lý do kỹ thuật cốt lõi (xem thêm bản ghi gốc tại [docs/archive/wsp-feasibility.md](../archive/wsp-feasibility.md)):

1. **Neeze (`gemma-3-270m-it-vi-steer`):** 640 giá trị trọng số được chỉnh sửa thực chất là một vector điều hướng hạng thấp (low-rank steering vector) tác động lên tầng 16 của mô hình chủ **Gemma 268M tham số** (~135–270 MB+ ngay cả khi lượng tử hóa). Nếu không có mô hình chủ hàng trăm MB, delta 640 giá trị không thể tự thực thi. Hơn nữa, steering chủ yếu dịch chuyển phong cách/thói quen phản hồi (~63% → ~70% trên 300 câu hỏi), không giải quyết trích xuất thực thể đóng đòi hỏi độ chính xác từng ký tự.
2. **MIT `Qwen3.5-0.8B` (chỉnh sửa trọng số trên MATH-500):** Việc chỉnh sửa 0.016% trọng số (~131K giá trị) giúp giảm lặp vô hạn; tuy nhiên phân tích phản biện sau đó (`arxiv:2612.05890`) chỉ ra rằng chỉ cần điều chỉnh cấu hình suy luận (inference configuration) trên mô hình chưa chỉnh sửa đã khôi phục ~82% mức cải thiện được báo cáo.
3. **Biên dịch luật thành trọng số thủ công (Direct Rule-to-Weight Compilation):** Mã hóa tay các luật nghiệp vụ hàng không vào ma trận trọng số của một mạng siêu nhỏ chỉ tạo ra một phiên bản khó đọc, khó gỡ lỗi và khó kiểm thử hơn của các bộ detector TypeScript tường minh (`src/detect/*.ts`).

> *Thử nghiệm nghiên cứu tùy chọn (không chặn production):* Nếu muốn kiểm chứng WSP trong phạm vi CRF, có thể thử cho LLM tự viết trực tiếp bảng trọng số thưa (sparse CRF weights) thay vì tối ưu bằng L-BFGS rồi so sánh trên cùng bộ split với `training/train.py`.

### 4.5. ExecuTorch (`react-native-executorch`) & ONNX Runtime Mobile trên RN 0.88 / Hermes / RevoPush
- **`react-native-executorch` (Software Mansion, v1.0.0):** Giải pháp tốt cho bài toán LLM/OCR/Vision offline trên di động, nhưng **không chạy được trên Expo Go** (yêu cầu native build / dev client), kéo theo runtime C++ làm phình kích thước ứng dụng đáng kể, và không thể cập nhật nóng kiến trúc/native kernel qua RevoPush OTA.
- **ONNX Runtime Mobile:** Bổ sung khoảng **10–25 MB** binary native (`.so` / `.xcframework`; ngay cả bản build rút gọn vẫn tăng nhiều MB sau nén) và phá vỡ lợi thế cập nhật pure-JS OTA của `@revopush/react-native-code-push 2.6.3`.
- **Hệ quả kiến trúc:** Với bài toán hiện tại khi nút thắt #1 là **thiếu dữ liệu tin nhắn khách hàng thật** (không phải thiếu sức mạnh biểu diễn của mô hình), việc đưa ExecuTorch hoặc ONNX Runtime vào ứng dụng LBA lúc này sẽ gánh toàn bộ chi phí phình app & mất OTA mà không giải quyết được nguyên nhân gốc rễ.

---

**Đọc tiếp:** [02. Kiến trúc Hệ thống & Đặc tả CRF Thuần TypeScript](02-system-architecture-and-crf-spec.md)
