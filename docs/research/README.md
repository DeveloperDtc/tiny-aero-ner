# Tài liệu Nghiên cứu Kỹ thuật — Senior AI Researcher Track

> **Phạm vi:** Bộ tài liệu này trình bày đầy đủ bài toán hình thức, kiến trúc hệ thống, đặc tả CRF lượng tử hóa int8 thuần TypeScript, phương pháp dữ liệu & chống rò rỉ (anti-leakage), thực nghiệm & phân tích lỗi, nhật ký quyết định kiến trúc (ADR), **Track B AI-first (`HierSepCNN_CRF` v1)**, và **Track A v2 End-to-End Nitro C++20 (`parse()`, `516.8 KB` INT8)** và các thay đổi sau bản `2.0.0` (ADR-009 → ADR-011, 2026-12-26).

> [!IMPORTANT]
> **Cam kết trung thực về dữ liệu:** Toàn bộ 5 bộ dữ liệu hiện có trong kho đều là dữ liệu **synthetic / AI-authored** (`0` tin nhắn khách hàng thật đã consent). Mọi chỉ số `PEM`, `ValPEM`, `DEM`, `FAR` trong bộ tài liệu này phản ánh năng lực trên benchmark tổng hợp và giả lập — **không** được diễn giải là độ chính xác production trên lưu lượng thực tế.

## Lộ trình đọc đề xuất

1. **[01-problem-formulation-and-related-work.md](01-problem-formulation-and-related-work.md)**
   Định nghĩa bài toán hình thức, hàm mục tiêu ưu tiên an toàn (`FAR` & zero silent swaps trước `Coverage`/`PEM`), phân tích đánh đổi giữa 4 paradigm (Rule/Regex, Linear-Chain CRF, Tiny Neural, Generative LLM/SLM), và phản biện các hướng tham khảo (BiLSTM-CRF, Distillation, Chotu-TTS, Weight-Space Programming, ExecuTorch & ONNX Runtime Mobile trong bối cảnh RN 0.88 / Hermes / RevoPush OTA).
2. **[02-system-architecture-and-crf-spec.md](02-system-architecture-and-crf-spec.md)**
   Sơ đồ kiến trúc đầy đủ, đặc tả 9-tag BIO, cầu nối trích xuất đặc trưng single-source-of-truth TS → Python (`sanitizeFeatVal`, FNV-1a 32-bit), định dạng nhị phân `PNER` v1 (`49,012` bytes), giải mã Viterbi + Forward-Backward có BIO mask, cơ chế fusion bảo thủ rule + CRF, và luật kiểm định nghiệp vụ hàng không LBA.
3. **[03-datasets-methodology-and-anti-leakage.md](03-datasets-methodology-and-anti-leakage.md)**
   Bảng kiểm kê 5 bộ dữ liệu kèm SHA-256, chính sách gán nhãn (gold policy), cấu trúc bộ sinh tổng hợp `scripts/generate.ts` (20 template families), và phân tích thẳng thắn về contamination, bias, `train_neon ×20`, mâu thuẫn `column_paste` giữa `sealed` v1 và `sealed_v2`, cùng khoảng trống 0 tin nhắn thật.
4. **[04-experiments-benchmarks-and-error-analysis.md](04-experiments-benchmarks-and-error-analysis.md)**
   Định nghĩa chính thức các metric (`PEM`, `ValPEM`, `DEM`, `Count`, `Coverage`, `FAR`, `Hall`, `Swaps`, `Ph`), paired cluster bootstrap (`2,000` resamples), bảng tiến hóa v0.1 → v0.4 (tách bạch pre/post phantom scoring), kết quả chuẩn `3cfc7bf`, benchmark độ trễ, ablation `mua/chang/nay`, và danh sách đầy đủ các mục P0/P1 đã sửa cùng nợ kỹ thuật P1–P2 còn tồn đọng sau Opus 5.6 review.
5. **[05-decision-log-and-escalation-criteria.md](05-decision-log-and-escalation-criteria.md)**
   10 bản ghi quyết định kiến trúc (ADR-001 → ADR-007 và ADR-009 → ADR-011: luật `review` mới, giới tính theo CCCD, nắn phẳng giấy tờ và model dòng MRZ; ADR-008 nằm ở tài liệu 08), tiêu chí tiền đăng ký (pre-registered gates) để bật CRF / Neural AI mặc định / đóng gói C++ JSI Nitro, lộ trình nghiên cứu tiếp theo, và danh mục tài liệu tham khảo.
6. **[06-track-b-neural-hiersepcnn-crf.md](06-track-b-neural-hiersepcnn-crf.md)**
   Quá trình nghiên cứu lịch sử **Track B AI-first (`HierSepCNN_CRF` v1, `107,423` params, `132.7 KB` INT8)**: thiết kế đồng thuận Round 1–2, kiểm toán độc lập kép (`claude-opus-5-6` × `gemini-4-neon`), thực nghiệm bác bỏ `BiGRU`, Iter 1 → Iter 5, **Dual-Track Disagreement Guard**, parity 3 heads **`100.000%`**.
7. **[07-track-a-end-to-end-nitro-v2.md](07-track-a-end-to-end-nitro-v2.md)**
   **Track A v2 (`aab36a7`) — End-to-End Nitro C++20 (`parse()`, `516.8 KB` INT8, 4 heads, 0 JS heuristics):** `Tokenizer.cpp` (`132/132` VN NFD→NFC), dynamic `Pnr2Engine.cpp`, `NativeParser.cpp`, bảng benchmark 6 tập zero-heuristic `v1` vs `v2`, độ trễ `-O3` + JSI `0.14 ms`, kiểm toán 3 lượt `PASS` từ `gemini-4-neon`, và mục 7 về tốc độ, luật mới sau bản `2.0.0`.
8. **[08-v2-lean-ocr-excel-spec.md](08-v2-lean-ocr-excel-spec.md)**
   **ADR-008 — v2 Lean (Unified Package: Text NER + Excel + OCR/QR):** Đồng thuận Round 2 & review kép (`claude-opus-5-6` + `gemini-4-neon`): bỏ hết model Hugging Face / ONNX Runtime, **gộp toàn bộ vào 1 package `@datacomvn/tiny-aero-ner`** (`packages/react-native/` + `example/` bên trong) gồm Text NER C++20, Excel `.xlsx` (`fflate`), OCR/QR native unbundled (`~0 KB` iOS / `~0.46 MB` Android), và parser QR/MRZ thuần TS đã vá toàn bộ lỗi P0/P1/P2. ADR-011 (trong tài liệu 05) bổ sung nắn phẳng giấy tờ và model dòng MRZ `~0.6 MB`.

## Liên kết nhanh

- Cổng chính dự án: [README.md](../../README.md)
- Tài liệu cho lập trình viên ứng dụng: [docs/dev-guide/README.md](../dev-guide/README.md)
- Ghi chú lỗi phía ứng dụng LBA cần sửa trước khi tích hợp: [docs/app-integration-notes.md](../app-integration-notes.md)
- Báo cáo snapshot lịch sử (pre-phantom scoring): [docs/archive/README.md](../archive/README.md)
