# Kho lưu trữ Tài liệu Lịch sử (Archive)

Thư mục này lưu giữ nguyên trạng các báo cáo snapshot và ghi chú kỹ thuật từ các phiên bản trước (`v0.1` → `v0.3`) nhằm đảm bảo khả năng truy vết lịch sử nghiên cứu.

> [!WARNING]
> **Cảnh báo về phương pháp chấm điểm (Pre-Phantom Scoring):**
> Các bảng số liệu trong `results.md` (v0.1), `results-v0.2.md` (v0.2) và `results-v0.3.md` (v0.3) được đo **trước commit `3cfc7bf`**, khi `scripts/evaluate.ts` **chưa tính phạt khách ảo (`phantoms` / extra predicted passengers)** vào `FAR` và `acceptedFields`.
> **Tuyệt đối không so sánh trực tiếp số `FAR` hoặc `Coverage` trong các file archive này với số liệu hiện hành của `v0.4` (`3cfc7bf`).**
> Để xem số liệu chính thức, công bằng và đồng nhất cho bản hiện tại, hãy đọc [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md).

## Danh mục tài liệu lưu trữ

| Tài liệu | Phiên bản / Thời điểm | Nội dung chính | Đã được thay thế bởi |
|---|---|---|---|
| [results.md](results.md) | `v0.1.0` (pre-phantom scoring) | Đánh giá one-shot đầu tiên trên `data/sealed.jsonl` (300 tin / 419 khách), CRF 2.9 KB, latency `node --jitless` | [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md) |
| [results-v0.2.md](results-v0.2.md) | `v0.2` (pre-phantom scoring) | Đánh giá one-shot trên `data/sealed_v2.jsonl` (300 tin / 450 khách), bổ sung pre-parser GDS/Table, CRF 37.8 KB, phát hiện overfit template tổng hợp | [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md) |
| [results-v0.3.md](results-v0.3.md) | `v0.3` (pre-phantom scoring) | Đánh giá trên tập Zalo giả lập đời thường `data/realistic/test_neon.jsonl` (100 tin / 191 khách), CRF 47.9 KB, lọc nhiễu không neo & email/footer masking | [04-experiments-benchmarks-and-error-analysis.md](../research/04-experiments-benchmarks-and-error-analysis.md) |
| [wsp-feasibility.md](wsp-feasibility.md) | Round 2 consensus | Đánh giá khả thi Weight-Space Programming (Neeze Gemma-3-270M, MIT Qwen3.5-0.8B), Chotu-TTS v0.3, ONNX Runtime Mobile, benchmark BiLSTM vs CRF trên `node --jitless` | [01-problem-formulation-and-related-work.md](../research/01-problem-formulation-and-related-work.md) & [05-decision-log-and-escalation-criteria.md](../research/05-decision-log-and-escalation-criteria.md) |
