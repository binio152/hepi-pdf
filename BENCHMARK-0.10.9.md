# Hepi PDF — benchmark trước/sau V0.10.9

Ngày 30/12/2026. Bản đối chứng V0.10.8, commit `07970e1404d5eae4922c59b50930d0a3ff283d9c` (đang chạy Vercel trước khi cập nhật). Ứng viên V0.10.9 giữ nguyên các bước kiểm tra hash và dữ liệu tạm có xác minh, không thêm cache trang.

## Điều kiện đo
- Chrome PC trên môi trường kiểm thử cloud; kho OPFS thật, dữ liệu PDF/ảnh/văn bản tổng hợp (không dùng tệp cá nhân).
- Đo riêng bước xuất một tệp tổng **sau khi các đoạn đã xử lý và lưu hoàn tất**, không bao gồm OCR, render hoặc thời gian trình duyệt lưu vào thư mục Downloads.
- Mỗi kịch bản 1 lượt warm-up ở mỗi phiên bản, 5 lượt đo xen kẽ cũ/mới. Trung vị; tất cả 12 lượt/kịch bản kiểm tra thứ tự/tính đầy đủ đầu ra. Không phải thiết bị Android RAM 6GB vật lý.

| Đầu ra | Trang/đoạn | V0.10.8 (ms) | V0.10.9 (ms) | Giảm trung vị | Kích thước (bytes), không đổi |
|---|---:|---:|---:|---:|---:|
| TXT tổng | 350/35 | 358 | 123 | 65.6% | 351,748 |
| ZIP ảnh JPG | 500/100 | 2,305 | 460 | 80.0% | 11,464,758 |
| ZIP PDF gốc | 650/26 | 240 | 69 | 71.3% | 151,613 |

Lượt đo thô (ms): TXT cũ [930,340,363,352,358], mới [401,118,123,114,647]; ảnh cũ [2305,2025,2205,2339,2310], mới [422,749,477,408,460]; PDF cũ [240,222,218,241,248], mới [60,69,63,87,79]. Tệp giữ nguyên số trang, thứ tự và kích thước. Unit test riêng đối chiếu nội dung từng ảnh giả/text; không suy ra mọi tài liệu nhanh giống vậy.

## Vòng lặp tối ưu
1. Đọc/kiểm tra manifest một lần dưới khóa liên tab của phiên xuất, thay vì mở bộ lưu trữ mỗi đoạn. 35/100/26 phiên giao dịch → 1; toàn bộ phần vẫn kiểm SHA-256 khi đọc. Trung vị lượt thử đầu TXT 325→164 ms, ảnh 2033→1585 ms, PDF 219→125 ms.
2. Ghi Blob văn bản nhỏ trực tiếp vào OPFS, gộp dấu phân trang với đoạn; đường dự phòng và đoạn >4 MiB vẫn ghi theo khối có thể hủy. TXT 350 trang 152→105 ms, 650 trang 129→91 ms khi đo riêng vòng này.
3. Gom các lệnh ghi ZIP nhỏ trong bộ đệm tạm 256 KiB; cộng thêm khối dữ liệu vào hiện tại tối đa 1 MiB, không giữ toàn bộ kết quả trong RAM. Ảnh 500 trang 1782→646 ms, ZIP PDF 650 trang 222→110 ms khi đo riêng.
4. Thử ngưỡng 1 MiB thay 256 KiB: ảnh 554→601 ms, PDF 78→87 ms (không cải thiện). Bỏ phương án này, chốt 256 KiB. Không giảm các kiểm tra tính toàn vẹn để đổi lấy tốc độ; không có cache trang mới hay chạy ngầm.
