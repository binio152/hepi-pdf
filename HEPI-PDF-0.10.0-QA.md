# Hepi PDF 0.10.0 — báo cáo kiểm thử

Đợt cải tiến 30/12/2026. Mục tiêu: ưu tiên độ ổn định và luồng sử dụng, 350–500 trang trên mobile, hơn 500 trang desktop, mục tiêu tỷ lệ hoàn thành thực tế >90% trên điện thoại 6 GB RAM. Bản thử chưa xác nhận trên Android vật lý.

## 1. Thay đổi đã xác minh

- 5 nhóm điều hướng chính, nút chọn tác vụ trực tiếp thay vì dropdown chọn công cụ; thông tin phụ qua nút trợ giúp, tối ưu ở các chiều rộng 320, 390, 768, 1440 px và light/dark.
- 8 nhóm tiện ích mới gộp trong hai khu vực, 21 thao tác phụ (không phải 21 tab). Trang nâng cao: sắp xếp, tách tệp, khổ giấy/in. Tài liệu và dữ liệu: thông tin tệp, biểu mẫu, cấu trúc, văn bản, so sánh.
- Xử lý tài liệu lớn một lần bắt đầu, tự chạy từng phần có checkpoint đã xác minh. Tự chia đoạn chưa lưu khi vượt ngân sách. Tạm dừng/tiếp tục sau khi chọn lại đúng nguồn; không lưu nguồn lên server. Một lần tải xuống TXT/ZIP; PDF ảnh hợp nhất nếu ngân sách bộ nhớ cho phép, nếu không dùng ZIP an toàn chứa các PDF thành phần.
- Đổi sang cặp legacy module/worker chính thức cùng phiên bản PDF.js, khắc phục lỗi Uint8Array.toHex thiếu trên Chromium 131. Chuẩn bị tài nguyên runtime cùng nguồn, thử lại có giới hạn khi lỗi tải, cache chỉ tài nguyên tĩnh, không cache PDF nguồn/kết quả.
- Kiểm chéo bảo mật: từ chối xóa job mới từ tab giữ trạng thái cũ, giữ tệp tải đang được khóa, giới hạn tệp tạm, dọn đúng job khi người dùng xác nhận, hủy đọc trước khi tải. Bảo toàn luồng che an toàn và kiểm chứng dữ liệu theo hash.

## 2. Phương pháp

Trình duyệt Chromium 158, giả lập mobile 390×844, cảm ứng và CPU throttling 4×; desktop 1440×900 không throttle. Thử thêm Chromium 131 để kiểm tương thích. Không dùng điện thoại vật lý, không ép RAM trình duyệt bằng 6 GB. PDF được tự tạo cục bộ trong bộ nhớ; không dùng hồ sơ người dùng. Kiểm PDF/text/ZIP đầu ra bằng dấu định danh từng trang, bản ghi và thứ tự, không chỉ xem số trang. Thời gian trong bảng là **riêng xử lý theo đoạn và ghi checkpoint**, không gồm tạo fixture, xác minh độc lập hoặc xuất cuối trừ khi ghi rõ.

| Dạng file | Baseline (giây) | Bản tối ưu (giây) | Kết quả |
|---|---:|---:|---|
| Mobile native 250 | 9.34 | 9.68 | Đủ trang, không cải thiện tốc độ ở lượt này |
| Mobile native 350, dừng và tiếp tục | 14.39 | 9.63 | Đủ 350, không lặp |
| Mobile native 500 | 22.90 | 14.57 | TXT hợp nhất 500 mã trang, 9.000 dòng mẫu |
| Desktop native 650 | 10.67 | 4.52 | TXT hợp nhất đủ trang |
| Desktop native 800 | 13.17 | 6.02 | TXT hợp nhất đủ trang |
| Mobile raster nhẹ 350, pause/reload | 22.00 | 18.27 | PDF hợp nhất, kiểm mã từng trang |
| Mobile raster nhẹ 500 | 31.80 | 26.20 | PDF hợp nhất, xuất cuối 2.35 giây |
| Desktop raster nhẹ 650 | 20.39 | 16.48 | PDF hợp nhất, kiểm đủ trang |
| Mobile OCR scan 3 trang | 11.84 | 16.07 | Kiểm mã và tiêu đề; preflight lạnh kéo dài |
| Desktop OCR scan 6 trang | 17.13 | 21.29 | Không coi là lợi thế tốc độ |

Hai ca stress lớn hơn, không so sánh tốc độ trực tiếp với baseline:

- **350 scan-like độ phân giải 1700×2200**, nguồn 196.821.196 B (~187,7 MiB). 70 đoạn × 5 trang, tối đa một đoạn xử lý cùng lúc, staged 80,19 s; xuất ZIP 31,71 MB trong 2,68 s. Xác minh đủ 350 mã trang trong các phần và ZIP, đúng thứ tự, không lặp; không cần retry. Heap JS main lấy mẫu đỉnh 199,8 MB (không bao gồm worker/WASM/native/canvas).
- **500 scan-like 1100×1450**, nguồn 141.347.538 B (~134,8 MiB). 50 đoạn × 10 trang, staged 70,14 s; xuất ZIP 55,01 MB trong 4 s. Xác minh mã đủ 500 trang, không lặp; không retry. Heap main lấy mẫu đỉnh 147,7 MB. Cả hai đã dọn tiến trình và đóng context. Độ trễ dài nhất trong benchmark có cả khâu kiểm mã/xuất cuối, không thể quy trực tiếp cho UI.

Thêm ca PDF → ảnh 350: ZIP cuối chứa đúng 350 ảnh với tên và mã trang đúng, không ZIP lồng. Tự chia vượt ngân sách: cố ý hạ giới hạn phần xuống 80KB, chia 4 lần, pause/reload, xuất đủ 40 trang. 

## 3. Tổng hợp kiểm thử và phục hồi

- **12/12 ca mobile giả lập, 4/4 ca desktop tổng hợp** hoàn tất đầu ra đúng, bao gồm ca phải phục hồi. Đây là tỷ lệ quan sát trên bộ ca tổng hợp, không phải xác suất 100% thực tế. Benchmark core có các thay đổi bảo mật bổ sung sau đó; hồi quy riêng trên bản runtime cuối đã được chạy.
- **116/116 Node tests**, TypeScript và build đạt. **11/11 bộ browser fixture** tự sinh PDF trên bản runtime cuối đạt (Chromium158). Che an toàn 251 trang/11 phần: kiểm vùng che, không còn lớp chữ mẫu có thể trích xuất; searchable 100 trang, 26 OCR + 74 native, 0 thất bại và kiểm pixel hiển thị/giải phóng canvas.
- Actual browser xuất các tiện ích trang: 10 thao tác tạo PDF thật, kiểm số lượng/thứ tự/khổ bằng Poppler/PDF.js. 11 thao tác tài liệu kiểm PDF, JSON, CSV; hủy tác vụ, nguồn không đổi, từ chối quyền hạn.
- UI/luồng tích hợp: Chromium 131 và 158, 4 viewport, 2 theme, nút chọn trực tiếp, keyboard, crop chưa áp dụng, undo/redo, mask, 3 trang xuất PDF an toàn không còn lớp chữ; new utilities chỉ mở từ Home, tránh thao tác trên raw source của draft đang che.
- Offline sau 10/50 trang native: hoàn tất đủ 50 trang. OCR mất mạng lúc chuẩn bị tài nguyên: tự thử lại, chạy sau mạng phục hồi. Lỗi worker PDF lần đầu: bản đầu cần reload nhưng checkpoint 350 trang giữ đúng; bản cuối thử chặn hai request đầu, tự preflight lần 3 rồi xử lý đủ 50 trang trên Chromium131/158. Kiểm độc lập bản runtime chính xác: dừng 10/50, reload rồi chặn 2 request, auto-recover 40 trang còn lại trên cùng trang, TXT đủ 50 mã và 900 dòng; không yêu cầu reload bổ sung.
- Browser nhiều tab thật Chromium131/158: từ chối xóa job cũ, bảo vệ file tạm khi có giữ khóa, reload giải phóng khóa và cleanup đúng job, 3 lượt tải lại dùng 1 file tạm; hủy đọc không kích hoạt download. Cache chỉ tài nguyên tĩnh, không có PDF hoặc HTML/query trong cache thử.
- Có hằng số ngân sách byte/page cho nhóm nâng cao; các PDF mã hóa, XFA, ký số hoặc interactive không bảo toàn được sẽ bị từ chối rõ ràng. Giữ an toàn thay vì cắt giới hạn.

## 4. Còn cần kiểm trên máy thật

Không bảo đảm >90% tệp bất kỳ trên Android RAM 6GB chỉ từ test trên máy cloud. Phải xác nhận Chrome Android/Samsung Internet, storage quota, PWA/ứng dụng bị OS đóng, tài liệu scan nặng thật và OCR hàng trăm trang. OCR 350–500 trang có thể rất lâu; không extrapolate tốc độ native/raster. Thao tác chỉnh sửa lớn giữ cấu trúc, in dàn trang, metadata, form có ngân sách riêng và không được coi chung với chế độ xử lý lớn tự chia đoạn. Tệp gốc vẫn giữ nguyên.
