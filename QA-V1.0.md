# Hepi PDF V1.0 — hai vòng QA cuối

Theo yêu cầu rút gọn của Bình, hai mốc V0.10.12 và V0.10.13 tập trung vào phần thay đổi và tổ hợp thao tác; chỉ phát hành V1.0 sau đó.

- V0.10.12: 38 bài kiểm thử mục tiêu đạt, gồm bộ lập kế hoạch/khôi phục, che thông tin và quy trình đa tác vụ; 23 ca hồi quy mục tiêu chạy lại sau thêm chốt nhận dạng đúng checkpoint. TypeScript/Vite build đạt. Một ca browser thực trên tài liệu mẫu 3 trang: xuất ZIP, xoay trang, mở lại xuất ảnh, hủy vẫn giữ kết quả cũ, xác nhận xuất lại hoàn thành 3/3; dọn tiến trình mẫu bằng UI. Không xác minh file tải xuống riêng trong ca này.
- V0.10.13: 24 bài kiểm thử mục tiêu đạt. Ma trận PDF nhỏ gồm xoay/cắt/đảo/nhân đôi, chú thích, đánh số/dấu chìm, tách/gộp, che, khôi phục; thêm chuỗi thực 6 trang đổi thứ tự/phạm vi và tác vụ từ PDF sang TXT rồi trở lại PDF sau tạm dừng. Đối chiếu nhãn, hình học, SHA nguồn và checkpoint mới.
- V1.0: không đổi logic so với mốc 0.10.13, chỉ chốt phiên bản sau build. Kết quả benchmark lớn và OCR trước đó xem [QA-0.10.11.md](QA-0.10.11.md). Tránh lặp lại ca nặng không liên quan để tiết kiệm tài nguyên. Không khẳng định hiệu năng hoặc tỷ lệ thành công trên Android 6GB vật lý.

Tệp thử nghiệm tổng hợp, không dùng tài liệu người dùng. Khi dừng và chỉnh sửa, phải xác nhận rõ trước khi thay checkpoint cũ; tệp gốc không bị thay đổi. Tài liệu đặc biệt hoặc kế hoạch che không khớp phải được rà lại, không xuất nhầm dữ liệu.
