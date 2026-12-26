# Hướng dẫn Lập trình viên — Developer Guide Track

Bộ tài liệu này dành cho kỹ sư ứng dụng (React Native / TypeScript / QA) muốn hiểu nhanh cách **PassengerNER** hoạt động, chạy thử trên máy hoặc điện thoại, tích hợp an toàn vào ứng dụng đặt vé **LBA**, và biết cách thêm luật hoặc huấn luyện lại mô hình mà không dính lỗi.

## Lộ trình đọc nhanh

1. **[01-overview-plain-vietnamese.md](01-overview-plain-vietnamese.md)**
   Giải thích bằng ngôn ngữ đời thường: PassengerNER giải quyết nỗi đau nào của LBA, tại sao "AI mà chạy bằng TypeScript thuần được", so sánh 4 phương án, sơ đồ luồng xử lý và bảng điểm của bản `v0.4`.
2. **[02-quickstart-and-demo.md](02-quickstart-and-demo.md)**
   Bản đồ thư mục dự án (1 package duy nhất `packages/react-native/` gồm Text NER + Excel + OCR/QR + `example/`), lệnh chạy test / benchmark / kiểm tra Hermes hằng ngày, hướng dẫn mở app mẫu **bare React Native `0.89.1`** và danh sách đầy đủ **15 preset** có sẵn.
3. **[03-api-and-integration-guide.md](03-api-and-integration-guide.md)**
   Cách gọi `parsePassengers(text, opts)` kèm ví dụ copy-paste chạy ngay, giải thích 3 trạng thái `accepted` / `review` / `missing`, bảng mã lý do `ReasonCode`, cách dùng adapter LBA (`processString`), checklist bắt buộc sửa bên app LBA trước khi ghép, và cách import Excel, quét ảnh giấy tờ.
4. **[04-how-to-extend-and-retrain.md](04-how-to-extend-and-retrain.md)**
   Hướng dẫn từng bước thêm luật tên/danh xưng/bảng/GDS, quy trình huấn luyện lại CRF không lệch đặc trưng (zero train/serve skew), và danh sách các "cạm bẫy thật" cần tránh.
5. **[05-track-b-neural-ai-guide.md](05-track-b-neural-ai-guide.md)**
   Giải thích dễ hiểu về **Neural AI** trong dự án: **Track B Pure-TS (`v1`, `132.7 KB`)**, **Dual-Track Guard**, và **Track A v2 End-to-End Nitro C++20 (`parse()`, `516.8 KB` INT8, 0 JS heuristics)**.

## Liên kết liên quan

- Cổng chính dự án: [README.md](../../README.md)
- Tài liệu nghiên cứu chuyên sâu (Researcher Track): [docs/research/README.md](../research/README.md)
- Chi tiết 13 điểm cần xử lý phía ứng dụng LBA: [docs/app-integration-notes.md](../app-integration-notes.md)
