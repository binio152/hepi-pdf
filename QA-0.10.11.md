# Hepi PDF 0.10.11 — kiểm thử đa tác vụ

## Phương pháp

Ba vai độc lập: rà logic/đầu ra, rà thao tác PC/mobile, tích hợp sửa lỗi và kiểm thử hồi quy. Không dùng tài liệu thật của người dùng. Các trường hợp thông thường dùng cùng PDF mẫu có mã trang, chữ và kích thước phân biệt được; chạy biến thể đại diện rồi ghép theo chuỗi. Tệp scan, biểu mẫu và PDF có cấu trúc catalog đặc biệt cần mẫu riêng. Kiểm tra nội dung và số trang đầu ra, không chỉ xác nhận nút hoạt động.

### Lỗi đã tái hiện và phạm vi sửa

- Tách trang đã chọn thiếu cảnh báo vùng nghi nhạy cảm chưa che hoặc bỏ qua lề đang xem trước. Áp dụng đúng điều kiện an toàn.
- Tách tự động bản thảo chỉnh sửa và các thao tác sao chép trang có thể bỏ cấu trúc tài liệu (tệp đính kèm/lớp hiển thị/nhãn trang). Kiểm tra nguồn trước khi lưu kế hoạch; PDF nào không bảo toàn được dữ liệu sẽ được từ chối thay vì tạo bản mất dữ liệu. Xoay tài liệu nguyên vẹn giữ catalog.
- OCR từng đoạn có thể sắp xếp lại, loại trùng các chỉ số nguồn; nén ảnh có thể từ chối trang trùng. Bản thảo không theo thứ tự nguồn phải được materialize theo đúng danh sách trang logic của editor. Identity kế hoạch OCR và tách bản chỉnh sửa được tăng phiên bản để dữ liệu cũ không được dùng lại như kết quả mới.
- Trang đơn/trang trống/nhân đôi cùng tuân thủ giới hạn 1.500 trang.
- Luồng công việc đã lưu khác tác vụ hiện tại: cung cấp hành động chuyển tác vụ rõ ràng; chỉ xóa kết quả cũ sau khi người dùng xác nhận đã kiểm tra tệp tải xuống.
- Mobile: drawer che khung cắt; lỗi lề đã đặt lại vẫn hiện; toast che nút thao tác liên tiếp. Có nút chuyển vào khung cắt và áp dụng/đặt lại, cảnh báo không tồn tại khi trạng thái đã giải quyết, toast không chặn hitbox. Màn xuất từ bản thảo giảm nội dung lặp, giữ đồng ý lưu đầu ra và phạm vi.
- Dấu chìm và số trang trên trang nhỏ, ngang/dọc, xoay hoặc cắt lề: giữ đầy đủ chữ trong vùng hiển thị, chỉ giảm cỡ khi cần và báo lỗi nếu không thể đặt đọc được.

## Kiểm tra tích hợp

Bộ Node cuối: **180/180**, 3 lần chạy đầy đủ liên tiếp (9,376 s; 9,147 s; 9,046 s). TypeScript và Vite build đạt; diff check sạch.

Kết quả kiểm tra độc lập bằng tệp tổng hợp (không phải đo trên thiết bị vật lý):

| Kịch bản | Kiểm tra cụ thể | Kết quả |
|---|---|---|
| Biến thể trang | 20 ca xoay (5 phạm vi × 4 góc); 15 ca cắt + xoay; mỗi trang đọc lại hình học và chữ; SHA nguồn không đổi | Đạt |
| Chú thích | 20 ca biến đổi và nghịch đảo vùng che/khung/highlight/ink/signature; xoay text/image không được hỗ trợ phải từ chối rõ | Đạt |
| Chuyển đổi và quy trình | 16 ca quy trình đơn/cặp/5 bước; 6 vị trí số trang thường; 9 cách PNG/JPG thành PDF (A4/Letter/original × 3 hướng), 36 ảnh PNG/JPEG dựng thật và kiểm kích thước; DOCX kiểm thứ tự XML | Đạt |
| 350 trang | Gộp, đổi thứ tự, nhân đôi, xóa, xoay, cắt, chữ/chữ ký, số trang/dấu chìm, tối ưu, tách, dừng sau 3 phần, lỗi giả lập, tiếp tục | 350/350 trang, profile mobile 6 GB, 35 phần, 3,18 s tổng hợp cloud |
| 500 trang | Cùng chuỗi với tệp khác, kiểm ID trang, hình học, văn bản, số và dấu chìm, nguồn SHA, chống xóa tiến trình cũ ở tab khác | 500/500, profile mobile, 50 phần, 3,80 s |
| 650 trang | Cùng chuỗi, thực đọc lại mọi trang trong ZIP và kiểm không xử lý lại các phần đã xác minh | 650/650, profile PC, 26 phần, 3,40 s |
| 350 trang xuất che | 117 vùng đen + 117 vùng trắng + 116 trang không che, crop và 0/90/180/270, dừng sau 20 trang, lỗi quota/hỏng đoạn/đổi kế hoạch, tiếp tục 330 trang. Đọc lại từng trang (hình học, dấu màu công khai, pixel mask, không chữ/chú thích nguồn); metadata/tệp đính kèm nguồn không còn; chuỗi 12 trang kết quả tiếp tục chỉnh sửa | Đạt, 35 đoạn, SHA nguồn không đổi, 4,23 s tổng hợp cloud |
| Chữ trên trang nhỏ | Dấu chìm 4 dạng trang × 4 góc; tất cả 6 vị trí số trang trên trang thường, hẹp và crop xoay, prefix dài; đọc lại chữ/pixel và từ chối nếu không thể đặt đủ chữ | Đạt |
| OCR thật 350 trang | Tesseract ENG cùng SHA model được đóng gói; 35 đoạn ×10, thứ tự đảo/trùng; dừng sau 20 trang, mở lại tiến trình, xử lý 330 còn lại; so sánh từng nhãn theo thứ tự, SHA nguồn và checkpoint cũ không đổi | 350/350 nhãn tổng hợp rõ, 47,77 s cloud, TXT 7.698 byte |
| OCR biến thể | 3 lựa chọn ENG/VIE/mixed × 4 chế độ none/contrast/grayscale/binary; OCR thật, đối chiếu chuỗi mong đợi | 12/12, 4,45 s cloud |
| Scan đảo/trùng | OCR thực trong browser: DELTA–BRAVO–DELTA–ALPHA → nén raster → OCR lại; tiến trình 1–4, đúng 4 trang, nguyên nguồn | Đạt, 6,90 s |
| PDF hỗn hợp có thể tìm kiếm | 100 trang, OCR 26 trang scan, bỏ qua 74 trang chữ, lỗi 0; tiến trình đủ 100; pixel chính xác tại 4 trang mẫu, canvas giải phóng 26 lần, nguyên nguồn | Đạt |
| PDF dài trong browser | Mở 500 trang vector tổng hợp 330.936 byte, render đầu/cuối, trích đủ 500 nhãn; OCR độc lập một trang Anh + Việt | Đạt, mở 319 ms, trích chữ 694 ms ở cloud |
| Che theo đoạn trong browser | 251 trang tổng hợp, 11 đoạn, ghép PDF, kiểm 4 điểm đầu/giữa/cuối, mask đen, nội dung và metadata nguồn bị bỏ, nguồn vẫn đọc được | Đạt |
| UI mobile 320px | Crop reset/xử lý lỗi → kéo & áp dụng → xoay → nhân đôi → đảo thứ tự → chú thích → xuất ảnh; quay lại và chọn tách, hủy xóa giữ kết quả, xác nhận rồi bắt đầu tác vụ mới | Đạt 4/4, nút bắt đầu hiển thị |
| UI mobile 390px dark | Chọn cả 3 trang, nhân đôi thành 6, mở PDF sang ảnh; 6 trang/2 phần, PNG và phạm vi đúng; nút Start cao 44px, nằm trong viewport, scrollWidth = 390 | Đạt |
| UI PC | Sample → đánh số/tối ưu → preview/adopt → crop/xoay/nhân đôi/đảo → chú thích → PDF và TXT thật; thứ tự nguồn 3/2/1/1, xoay 0/0/90/90, crop 42,1pt ở trang 3–4, số cũ đi theo trang, chú thích đúng một lần; TXT 1.650 ký tự | Đạt |
| ZIP từ UI mobile | ZIP tải từ công việc đã lưu, kiểm CRC và PDF thực: nguồn 3/2/1/1, xoay 270/270/0/90 | Đạt 4/4 trang |

Độc lập thêm 46/46 ca (30 số trang + 16 dấu chìm) kiểm chữ đầy đủ và pixel nằm trong khổ hiển thị. Kết quả OCR 350 trang là bài thử nhãn in rõ tổng hợp, không phải đo độ chính xác trên scan thực tế.

Các ca timing không chạy cùng cấu hình với chuẩn Android thật và không đại diện file scan hàng trăm MiB. Không suy ra tỷ lệ thành công 90% trên điện thoại 6 GB từ kết quả này. Không tuyên bố bất kỳ hệ thống nào không thể còn lỗi; các định dạng/cấu trúc không hỗ trợ phải bị từ chối có giải thích. Luôn giữ PDF gốc cho hồ sơ quan trọng.

## Chạy lại

```sh
npm ci
npm test
npm run build
```

Browser fixture chạy qua Vite dev/preview nội bộ (không phải tải lên PDF người dùng):
- `tests/pdf-stage-reorder-browser.html` — OCR/nén với trang đảo/trùng, kiểm chữ và ảnh đầu ra.
- `tests/pdf-095-searchable-browser.html` — tài liệu scan + native text, OCR có thể tìm kiếm.
- `tests/pdf-500-browser.html` — 500 trang vector và 1 trang scan độc lập.
- `tests/pdf-redact-stages-browser.html` — che và ghép 251 trang.

Các bài Node tích hợp bổ sung trong `tests/pdf-operation-matrix.test.ts` cùng các ca nguồn/tiến trình, copy safety và kiểm thử hồi quy.

### Công thức tái tạo các hồ sơ lớn độc lập

- Vector: nguồn A có IDs `QA-A-000i` và khổ thay đổi theo i, nguồn B có 3 trang. Hoán vị theo `(i*37)%n`; nhân đôi các vị trí, thay hai trang bằng B; xoay 90°/270° theo các chu kỳ 31/29, cắt theo chu kỳ 47, chú thích và chữ ký theo chu kỳ 23. Đánh số từ 1000, dấu chìm QA-STAMP, tối ưu. Đảo thêm và nhân đôi trước khi chia phần 10/10/25 cho n=350/500/650. Dừng sau 3 phần, thử kế hoạch sai và lỗi, tiếp tục nguồn đúng. Đọc từng trang trong ZIP bằng PDF.js để kiểm nhãn, số, dấu chìm, hình học, xoay, chú thích, SHA nguồn.
- Che: 350 trang có CropBox và xoay 0/90/180/270, patch đỏ giả lập cần che và patch màu công khai phân biệt từng trang. Đảo cùng hoán vị; nhân đôi theo chu kỳ 23; thêm xoay bản thảo. Mỗi 3 trang lần lượt che đen, trắng, không che; chiếu mask theo tọa độ hiển thị, raster scale 1,5, 35 phần × 10. Dừng sau 2 phần; thử đổi mask/nguồn/thứ tự, lưu raw, lỗi quota và tham chiếu hỏng; tiếp tục, đối chiếu pixel màu công khai, pixel mask, không còn chữ/chú thích nguồn, SHA nguồn không đổi. Chọn 12 trang rồi xoay/cắt/đánh số/dấu chìm, kiểm vùng che vẫn đúng.
