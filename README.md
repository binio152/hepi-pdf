# Hepi PDF

Bộ công cụ PDF và trình chỉnh sửa tài liệu trên trình duyệt, ưu tiên sử dụng miễn phí, bảo mật và không phụ thuộc backend. Mỗi thiết bị xử lý tài liệu của chính nó.

## Chạy thử

Node.js 24+:

```bash
npm ci
npm run dev
```

Mở địa chỉ Vite được in ra terminal. `npm run build` tạo `dist/` để deploy lên hosting tĩnh; `npm run preview` xem bản build. Không cần `.env`, database, đăng ký tài khoản hoặc API key.

## Thiết kế

- PDF.js xử lý hiển thị và trích xuất chữ; pdf-lib tạo bản xuất mới, giữ tài liệu gốc không thay đổi; Tesseract.js OCR ảnh trang bằng WebAssembly cục bộ.
- Các file PDF được chọn từ máy, xử lý bằng File/ArrayBuffer và worker. Không gửi tài liệu, ảnh, nội dung OCR hoặc chữ ký lên máy chủ. Không có analytics; không tự lưu file gốc vào localStorage.
- Phông chữ, worker, CMaps, mô hình OCR Việt/Anh và các tài nguyên xử lý được cung cấp từ cùng origin, không cần CDN trả phí. Assets lớn chỉ tải khi dùng chức năng tương ứng.
- Kích thước và tốc độ hữu dụng phụ thuộc RAM/CPU của thiết bị. File scan lớn hoặc OCR nhiều trang có thể chậm, nhất là mobile. Giới hạn canvas và xử lý từng trang giúp giảm rủi ro bộ nhớ.

## Ranh giới kỹ thuật

- Chỉnh sửa trực tiếp là thêm lớp văn bản, ký tay, vẽ, đánh dấu hoặc hình ảnh vào PDF. Không phải trình soạn Word; thay thế văn bản gốc, bố cục reflow và font gốc của PDF không được đảm bảo. Lớp phủ trắng hoặc đen không tương đương redaction bảo mật.
- Chữ ký vẽ hoặc ảnh là chữ ký hiển thị, không phải chữ ký số xác thực chứng thư. Không tự bỏ mật khẩu PDF hoặc sửa tài liệu được bảo vệ.
- Trích xuất văn bản từ PDF có text layer nhanh hơn OCR. OCR scan Việt/Anh chỉ là kết quả nhận dạng, nên kiểm lại thông tin quan trọng. Nén raster có thể giảm chất lượng, mất text layer, liên kết hoặc form; chỉ tạo bản sao và phải thông báo cho người dùng.
- Chuyển PDF sang Word/Excel giữ nguyên layout hoàn hảo không nằm trong cam kết bản đầu. Cấu trúc bảng, font và reading order phức tạp cần xử lý bổ sung.

## Thành phần mã nguồn mở

- [PDF.js](https://github.com/mozilla/pdf.js) (Apache-2.0).
- [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), fontkit.
- [Tesseract.js](https://github.com/naptha/tesseract.js) và traineddata (Apache-2.0).
- React, Vite, lucide-react, fflate. Xem `package.json`, lockfile và các license đi kèm tài nguyên.

Hosting tĩnh vẫn chịu chính sách dung lượng/băng thông của nhà cung cấp; ứng dụng không yêu cầu mua dịch vụ xử lý PDF.

## Giới hạn và PDF lớn

- Mở tối đa 500 MiB tổng các tệp PDF nguồn đang giữ và 1.500 trang; cảnh báo trước khi đọc trên 250 MiB. Đây là giới hạn ứng dụng, không phải dung lượng mà mọi trình duyệt/điện thoại chắc chắn xử lý được. Tệp 500 MiB có thể cần nhiều lần dung lượng đó khi phân tích và xuất.
- OCR tối đa 100 trang/lần, nén dạng raster tối đa 250 trang/lần. Với 200–500 trang scan nặng, ưu tiên chia thành khoảng 25–50 trang, xuất từng đoạn, đóng tài liệu lớn, chỉnh sửa từng đoạn rồi ghép kết quả. Lần tách và ghép cuối vẫn cần RAM đủ cho tài liệu nguồn/kết quả; làm trên desktop nếu mobile không đủ.
- PDF.js dựng trang đang xem và thumbnail giới hạn cửa sổ, không tạo canvas cho cả tài liệu. Lúc mở app chỉ tải phần giao diện; thư viện PDF và OCR tải theo nhu cầu.

### Chia tài liệu lớn, rồi ghép lại
1. Mở Tách PDF → Chia theo đoạn, chọn 25/50/100 trang. Trên mobile ưu tiên 25–50.
2. Xuất từng đoạn; dùng nút đoạn trước/sau. Tệp tự đặt tên `part-001-pages-1-50.pdf`…
3. Đóng file gốc để giải phóng bộ nhớ, mở từng phần và tải xuống bản đã chỉnh.
4. Mở Gộp PDF, thêm các phần đã chỉnh theo đúng số đoạn, kiểm tra thứ tự thumbnail rồi xuất bản tổng hợp. Trên máy yếu, tách/ghép đầu cuối bằng desktop.

Xuất PDF sang ảnh chọn tối đa 25 trang mỗi lượt, tổng ảnh ≤100 MiB trước khi nén ZIP để ổn định bộ nhớ. OCR chỉ dựng những trang đã chọn.

## Che thông tin nhạy cảm

- Mở nhóm `Che thông tin nhạy cảm`: số điện thoại, email, mã số thuế (VN có nhãn), địa chỉ (cùng dòng sau nhãn) hoặc tùy chỉnh (cụm chữ literal, không phân biệt hoa/thường, có phân biệt dấu). Có thể chọn nhiều loại trong một lượt. Mặc định dò lớp chữ cục bộ; bật OCR cả ảnh trong trang, bao gồm trang có cả chữ và ảnh. Kết quả là **gợi ý**, có thể thiếu hoặc nhầm, cần kiểm tra từng trang. Không gửi dữ liệu lên mạng.
- Mỗi lượt tối đa 100 trang lớp chữ hoặc 25 trang OCR; không giới hạn số lượt/ngày. Chọn lô trang chưa dò, giữ vùng đã che giữa các lượt; bật Dò lại để kiểm tra lại trang. Xoay trang, sửa chú thích chữ hoặc đổi lựa chọn cần dò lại.
- Chọn vùng gợi ý hoặc thêm vùng thủ công. Chạm/chọn lại vùng che để kéo vị trí, đổi kích thước và sửa/xóa nếu cần. Các vùng có thể hoàn tác.
- Xuất PDF thường vẫn có thể chứa dữ liệu gốc dưới ô che. Để chia sẻ bản đã che, dùng **Xuất PDF đã che**. App dựng lại toàn bộ trang thành ảnh sau khi vẽ vùng che đục, tạo PDF mới không mang theo các đối tượng, metadata, form, attachment, text layer và tài liệu gốc. Đổi lại bản xuất mất chữ có thể chọn/tìm, liên kết, biểu mẫu, chữ ký số và có thể thay đổi độ nét/dung lượng. Tệp gốc không đổi.
- Chỉ vùng đã che đúng mới bị loại bỏ khỏi bản xuất; hãy kiểm tra vùng, thông tin còn sót và các trang chưa dò trước khi chia sẻ. Giới hạn bản xuất che bảo mật 250 trang/lượt, 150 MiB kết quả; dùng chia đoạn cho tài liệu nặng.

## Công cụ PDF thông dụng

- Trích xuất văn bản TXT hoặc DOCX chỉnh sửa được (chỉ nội dung chữ; không tái dựng ảnh, bảng, phông hay bố cục gốc). DOCX cục bộ theo định dạng Office Open XML, không có liên kết ngoài. PDF scan nên OCR trước.
- Nén **giữ chữ / tối ưu cấu trúc** thử lưu lại đối tượng PDF trong object streams, không chủ động raster hóa hoặc giảm chất lượng ảnh. Nếu kết quả lớn hơn hoặc bằng đầu vào thì giữ byte đầu vào. Đây không phải công cụ nén JPEG trong PDF; PDF scan lớn có thể không giảm. Các tệp có chữ ký/quyền chứng thực phát hiện được bị từ chối; mọi sửa PDF đều có thể ảnh hưởng chữ ký số. Chế độ nén ảnh vẫn tách riêng, báo mất text layer.
- **Tìm chữ:** mở nút kính lúp trên thanh công cụ tài liệu (Ctrl+F) để tìm văn bản gốc (không phân biệt hoa/thường; tùy chọn bỏ dấu tiếng Việt), đi tới từng kết quả và tô vùng tìm thấy. Phạm vi chọn được, hỗ trợ hủy. Trang scan không có text layer cần OCR, kết quả giữa hai dòng hoặc layout phức tạp có thể bị bỏ sót.
- **Cắt lề:** xem trước viền, chọn trang hiện tại, một khoảng hoặc tất cả. CropBox chỉ thay đổi vùng hiển thị, không xóa nội dung gốc. Không dùng để che thông tin nhạy cảm.
- **Điền trực quan:** dùng Thêm chữ/chú thích trong Chỉnh sửa. Không còn mục điền biểu mẫu riêng; các bảo vệ PDF ký số/XFA và biểu mẫu vẫn giữ.
- **OCR tạo PDF tìm kiếm được:** tùy chọn riêng, thêm lớp chữ vô hình vào những trang scan đã chọn, giữ hình ảnh trang; có thể nhận dạng sai. Tối đa 25 trang mỗi lượt và đầu vào 120 MiB. Không dùng khi có vùng che thông tin/cảnh báo riêng tư. Bản đỏ bảo mật dạng ảnh là quy trình riêng, không tự thêm lại lớp chữ.
- Xoay trang theo phạm vi, nhóm công cụ trên Home: chỉnh sửa, che thông tin nhạy cảm, quản lý trang, chuyển đổi; không bắt thực hiện các bước không cần thiết.

## Quy trình nhanh, quản lý hàng loạt và bản thảo

- **Quy trình nhanh** ghép các thao tác đã chọn theo thứ tự rõ trước khi chạy: xoay → cắt lề → dấu chìm → đánh số → tối ưu cấu trúc. Xoay/cắt có phạm vi, dấu chìm/đánh số thực hiện toàn tài liệu. PDF chỉ load/save một lần trong engine, báo tiến trình và có hủy giữa các bước. Không tự OCR/che bảo mật, không tự nén ảnh làm mất chữ. Chỉ tối ưu cấu trúc nếu bật, không bảo đảm giảm dung lượng sau khi thêm nội dung. Mẫu quy trình lưu cài đặt do người dùng chủ động chọn, không lưu PDF/nội dung riêng tư.
- **Quản lý trang hàng loạt**: chọn trang hiện tại, tất cả, chẵn/lẻ hoặc khoảng; xoay, nhân bản, xóa (không thể xóa hết), tách, di chuyển nhóm hoặc đảo thứ tự. Có hoàn tác. Danh sách thumbnail vẫn chia cửa sổ nhỏ để hạn chế RAM.
- **Dò trang có vẻ trống** tối đa 500 trang/lượt. PDF.js dựng lần lượt, bộ dò bảo thủ loại trang có chữ hoặc dấu vết hình ảnh. Chỉ chọn ứng viên để người dùng xem lại, không tự xóa, không bảo đảm nhận ra mọi trang trắng.
- **Xem trước khi xuất** PDF thực tế đã tạo, trang trước/sau/nhảy trang, dung lượng và nút Tải. File trên 120 MiB hoặc trên 250 trang có cảnh báo/bước xem theo lựa chọn để không tự nạp thêm bản sao lớn; bản gốc không bị ghi đè. TXT/DOCX/ZIP ảnh vẫn tải trực tiếp.
- **Ảnh chụp / scan:** nhận hướng EXIF của JPEG chụp điện thoại và sửa hướng khi cần trước khi tạo PDF (JPG/PNG bình thường giữ nguyên bytes). OCR có lựa chọn Giữ nguyên, Tăng tương phản, Xám hoặc Nhị phân; chỉnh trên canvas tạm thời, giữ tọa độ và PDF gốc. Tăng tương phản có thể hữu ích với ảnh chữ in mờ/tối nhưng không bảo đảm OCR, đặc biệt chữ viết tay; người dùng kiểm lại kết quả.


## V0.5 — Làm việc nhanh và xử lý ảnh scan
- **Xử lý nhiều PDF:** chọn tối đa 20 tệp, mỗi tệp ≤120 MiB và tổng đầu vào ≤250 MiB. Chọn một lần thao tác xoay, cắt lề, dấu chìm, số trang và tối ưu cấu trúc; áp dụng tuần tự từng tài liệu trong Web Worker riêng, không gộp. Dừng có hiệu lực bằng cách kết thúc Worker; giữ các kết quả đã xong. Mỗi kết quả có PDF thật để xem trước/tải riêng, hoặc tải ZIP chỉ chứa các tệp thành công (tổng kết quả ≤100 MiB). Tên ZIP có thứ tự, không trùng tên hoặc tạo đường dẫn. Lưu/nạp mẫu chung với Quy trình nhanh, không lưu PDF hoặc nội dung dấu chìm.
- **Làm rõ bản scan:** tùy chọn trong Nén PDF và Ảnh sang PDF. Giữ ảnh gốc mặc định khi ghép ảnh; tùy chọn làm rõ nền giấy, xám hoặc đen trắng. Xuất bản PDF dạng ảnh mới, giữ kích thước trang nhưng mất lớp chữ có thể chọn, liên kết/biểu mẫu/chữ ký số; không phải redaction an toàn. Hỗ trợ tối đa 100 trang/lượt, xem trước bản xuất thực tế. Chế độ đen trắng có thể mất nét mờ; với chữ tay thử xám trước. Không cam kết OCR chữ viết tay.
- Từ chối sửa trực tiếp PDF có chữ ký số/chứng thực hoặc XFA động ở ghép/tách/đổi thứ tự/xoay/chú thích/dấu chìm/số trang/tối ưu cấu trúc và OCR lớp chữ. Đọc hoặc lưu bản gốc không chỉnh vẫn được. Bản xuất raster riêng có cảnh báo rõ ràng. Tất cả chạy cục bộ trên thiết bị.


## V0.6 — Xem trước theo ngữ cảnh
- PDF xuất mở đúng trang đang xem trong trình chỉnh sửa khi đầu ra giữ tất cả các trang; kết quả tách/chọn trang bắt đầu từ trang đầu của bản xuất thực tế.
- Mặc định vừa toàn trang, có chế độ vừa chiều rộng, thu/phóng đến 200%, chuyển trang và nhập số trang. Vùng PDF cuộn độc lập, thanh tải/quay lại luôn thấy trên mobile.
- Giữ tối đa một bản thảo PDF đã tạo (≤32 MiB, ≤250 trang), chỉ trong RAM. Khi xem lại với đúng tài liệu và cấu hình không đổi, dùng lại đúng byte đã tạo; thay đổi tài liệu, thứ tự, phạm vi hoặc cấu hình làm mất hiệu lực bản thảo. Không lưu cache bản có vùng che hoặc nghi vấn dữ liệu riêng tư. Không lưu PDF lên máy chủ hay localStorage.
- Không bắt tải xuống: Quay lại giữ tài liệu và thao tác đã làm. Tệp lớn vẫn hỏi trước khi render; người dùng được tải bản thực tế hoặc kiểm tra từng trang.

### Xuất bảo mật theo đoạn (v0.8)
- Với tệp nhiều trang (đặc biệt >250 trang), vào Che thông tin nhạy cảm → Xuất theo đoạn, chọn 10/25/50 trang mỗi đoạn, xác nhận kế hoạch và rà vùng trong từng đoạn. Có thể dò tiếp từ đoạn chưa kiểm. Không tự áp vùng hoặc tự duyệt.
- Các đoạn xác nhận được dựng thành PDF mới chỉ chứa ảnh JPEG sau khi vẽ vùng che đục. Các trang không có vùng che cũng được dựng ảnh nếu đã được người dùng rà; không giữ lớp chữ, biểu mẫu hoặc đối tượng PDF nguồn.
- Dò/xuất đoạn cover-only dùng trực tiếp PDF.js source đã mở, tránh lặp việc dựng PDF nguồn. Có chú thích khác thì dùng đoạn PDF lắp ráp có bảo vệ sẵn. Signed/XFA vẫn từ chối chỉnh sửa.
- Đoạn đã xong là Blob tạm trong phiên trình duyệt; sửa lại một trang khiến đoạn tương ứng phải xử lý lại, còn đoạn khác được giữ nếu không đổi. Nếu đổi thứ tự/số trang, hoàn tác hoặc lập kế hoạch lại. Hủy/xử lý lỗi không bỏ các đoạn đã hoàn thành. Đóng/tải lại tab mất tiến độ.
- Ghép cuối chỉ đọc và nhúng lại JPEG sau che, không copy đối tượng PDF của đoạn hay nguồn; xác nhận cấu trúc ảnh và đủ thứ tự trang trước khi ghép. Tối đa 1.500 trang và tổng 150 MiB đầu ra, không đảm bảo máy đủ bộ nhớ (đặc biệt 500 MiB PDF nguồn). Nếu vượt, có thể xem/tải từng đoạn đã hoàn thành; không có dịch vụ máy chủ.
- Xem trước PDF cuối rồi tải. Sau yêu cầu tải, dọn đoạn tạm; giữ bản ghép trong phiên để tải lại nếu cần. Người dùng có thể dọn bản ghép khi xong. Trình duyệt không xác nhận việc đã lưu thành công trên đĩa. Tệp nguồn và các vùng che hiện tại không bị xóa.
- Nút Không gian PDF cạnh nút giao diện mở tài liệu hoặc trở về bảng công cụ của tài liệu đang mở mà không nhập lại tệp. Khối mở PDF và các lối tắt trang chủ vẫn giữ.

### Không gian PDF (desktop, v0.9)
Nút nhỏ trên thanh đầu vào bản thảo cùng một tài liệu, không mở lại tệp. Sử dụng thanh trang bên trái, trang hiện tại ở giữa và công cụ bên phải. Có thể xoay trang 1, áp dụng cắt lề trang 2, thêm chữ/chú thích vào trang đã cắt, hoặc che trang 3 và đổi thứ tự. Cắt lề áp dụng cho trang hiện tại/khoảng/tất cả hoặc các trang đã chọn, có hoàn tác/khôi phục. Để bảo vệ tọa độ, cắt hoặc xoay trên một trang trước khi thêm chú thích/vùng che trên chính trang đó. Cắt lề chỉ ẩn thông tin; bản thảo có vùng che dùng xuất bảo mật dạng ảnh và các bảo vệ v0.8. Nút Xem bản thảo kết hợp các thay đổi thực sự đã áp dụng, rồi xem bản PDF xuất trước khi tải. Các thao tác nhanh như dấu chìm, đánh số, chuyển đổi vẫn là các lối tắt xuất riêng, không tự ghi vào bản thảo từng trang. Mobile dùng giao diện công cụ nhanh như cũ; không gian nâng cao chỉ mở trên desktop. Không thêm thư viện hoặc dịch vụ trả phí.

### v0.9.1
Không gian PDF desktop: mở nhiều PDF hoặc kéo thả để thêm vào bản thảo, tên nguồn trên danh sách trang; kéo khung cắt lề trực tiếp, áp dụng rồi tiếp tục chỉnh; xoay trang sau khi đã che; xem ảnh đã che trên chính trang đang làm; nút Xuất PDF dùng bản thảo đã áp dụng, tự chuyển sang xuất an toàn dạng ảnh khi có vùng che. Tệp gốc không đổi. Tìm được chuyển xuống hàng công cụ. Tùy chọn nhanh trên mobile giữ luồng xem trước khi tải. Cắt sau khi trang có chú thích và xoay chú thích chữ/ảnh vẫn có giới hạn bảo vệ.

### v0.9.2
Không gian PDF mở thẳng trình chỉnh sửa rỗng; chọn/kéo nhiều PDF vào danh sách trang và thêm vào bản thảo đang mở. Nút Thêm PDF luôn có nhãn; nhận tệp cả khi mở qua công cụ thông thường. Không đổi trang đang làm khi còn khung cắt chưa áp dụng hoặc đang chọn nhiều trang. Nếu đã lập kế hoạch xuất từng đoạn, cần hoàn tất/dọn kế hoạch trước khi thêm tệp (giữ bản thảo). Tìm kiếm có chữ; Vừa trang và Vừa chiều rộng tách riêng. Xuất theo đoạn là cơ chế xuất bản PDF an toàn dạng ảnh khi che thông tin, không phải mọi loại chỉnh sửa đều có thể xử lý 500 MB trên mọi máy. Tổng đầu vào tối đa 500 MB hoặc 1.500 trang; gợi ý chia thành lượt nhỏ trên tài liệu lớn. Giảm thông tin phụ nhưng giữ cảnh báo bảo mật.

### v0.9.3
Không gian PDF desktop chia thanh công cụ ngữ cảnh: Chữ, Đánh dấu, Ảnh & ký; Chọn/cuộn đặt riêng. Chọn chú thích trên trang sẽ mở nhóm phù hợp; vẫn kéo, chỉnh và xóa như trước. Che thông tin có Thủ công, Dò, Rà, Theo đoạn độc lập; dò xong chuyển sang Rà, số vùng và tiến độ luôn hiển thị. Điều hướng tab bằng mũi tên/Home/End. Mobile/quick giữ trải nghiệm trước. PDF gốc không đổi; quy trình che và xuất an toàn không thay đổi.

### v0.9.4
Giảm nội dung hướng dẫn lặp. Icon ? mở trợ giúp bằng hover/focus hoặc click/tap, đóng bằng ×, Escape hoặc click bên ngoài. Thông tin an toàn quan trọng (cắt lề không xóa nội dung, OCR có thể bỏ sót, che/xuất dạng ảnh, giới hạn và mất tiến độ đoạn tạm) vẫn hiển thị trực tiếp. Sắp xếp tách Trang & xoay / Trang trống; Quy trình nhanh tách Thiết lập / Xem lại, giữ lựa chọn và thứ tự. Các nhóm chỉnh sửa/che desktop, logic append/crop/secure export và quick tools mobile được giữ.

### v0.9.5
Một lần quét OCR cho tối đa 100 trang (TXT, dò thông tin nhạy cảm bằng OCR, và tạo PDF có chữ tìm kiếm). Dò bằng lớp chữ gốc hỗ trợ 500 trang/lượt. Nội bộ xử lý tuần tự từng trang, 25 trang/lô desktop hoặc 10 trang/lô mobile/RAM thấp; canvas được giải phóng sau từng trang, worker tái sử dụng theo nguồn. Với bản thảo đã cắt/chú thích, TXT và dò thông tin dựng từng nhóm nhỏ. Tải mô hình OCR từ cùng Site, tài liệu không gửi máy chủ. Khi hủy dò hoặc TXT, giữ trang đã hoàn tất trong phiên; tiếp tục cùng phạm vi để xử lý phần còn. Nếu thay đổi tài liệu/phạm vi/ngôn ngữ OCR TXT, bộ nhớ tạm cũ được xóa. PDF searchable bị hủy thì không tải bản dở; cần chạy lại. Dò có thể bỏ sót, vẫn rà trước khi xuất an toàn; giới hạn 120 MB cho PDF searchable và xử lý theo đoạn riêng của xuất đã che không đổi. Không bảo đảm tốc độ trên mọi máy thật.

### v0.10.0 — luồng thao tác và PDF lớn

- Trang chủ và editor phân thành 5 nhóm thao tác chính, nút trực tiếp và hướng dẫn phụ trong nút trợ giúp. Trên điện thoại, thao tác theo ngữ cảnh xuất hiện trong bảng công cụ; các thiết lập có giá trị lựa chọn vẫn dùng điều khiển thích hợp.
- 8 nhóm công cụ bổ sung ở hai khu vực riêng: **Trang nâng cao** (sắp xếp, tách tệp, khổ giấy/in) và **Tài liệu & dữ liệu** (thông tin tệp, biểu mẫu, cấu trúc, văn bản, so sánh). Hai khu vực chỉ nhận tệp nguồn do người dùng chủ động chọn, không tự lấy bản thảo hoặc bản gốc của tài liệu đang che.
- Trang nâng cao có 10 thao tác: nhân đôi nhiều trang, đảo, ghép bản scan hai mặt, chèn trang trắng định kỳ, tách ở các mốc, tách lẻ/chẵn, chuẩn hóa khổ giấy, thêm lề, dàn 2/4 trang một tờ, dàn sách gấp.
- Tài liệu & dữ liệu có 11 thao tác: xem/sửa/đặt lại thông tin chuẩn, xuất và điền/flatten biểu mẫu, xuất mục lục/liên kết/kích thước trang, thống kê và trích chữ theo trang, so sánh lớp chữ. Đặt lại thông tin chuẩn không phải xóa toàn bộ metadata ẩn; so sánh lớp chữ không phải so sánh hình ảnh.
- Xử lý tài liệu lớn: bấm chạy một lần, tiến trình tự chia đoạn bên trong; lưu từng phần đã xác minh và có thể tiếp tục bằng đúng PDF nguồn. Quá trình có tiến độ, tạm dừng, thử lại giới hạn khi lỗi tải tài nguyên, chia nhỏ nếu vượt ngân sách. TXT/ZIP có thể tạo một kết quả tổng hợp theo luồng; PDF dạng ảnh chỉ gộp khi trong giới hạn bộ nhớ, nếu không cung cấp ZIP các phần. Không bỏ các giới hạn an toàn chỉ để đạt số trang.
- PDF.js dùng cặp module/worker legacy chính thức cùng phiên bản, tương thích hơn với trình duyệt cũ. Bộ nhớ đệm cho tài nguyên tĩnh không lưu nội dung PDF nguồn hay kết quả. Tiến trình và tệp tạm dùng lưu trữ cục bộ theo lựa chọn của người dùng; chỉ xóa sau xác nhận, bảo vệ job mới và file tải đang được giữ bởi tab khác.
- Giữ cơ chế từ chối tệp mã hóa/giới hạn quyền, chữ ký số và XFA khi không thể bảo đảm phép sửa; từ chối tái cấu trúc các PDF có tương tác mà công cụ không thể giữ nguyên. Không làm mất dữ liệu che an toàn, không coi crop hoặc sửa metadata là xóa bí mật.
- Mục tiêu 350–500 trang mobile và trên 500 trang desktop được kiểm thử theo từng dạng dữ liệu tổng hợp. Dữ liệu scan nặng, OCR hàng trăm trang, hạn chế RAM trình duyệt và lưu trữ của Android thực tế cần kiểm thử thêm trên máy thật; không có cam kết mọi tài liệu đều hoàn tất trong một lần.

### v0.10.1 – Chuyển đổi và tách theo đoạn

- PDF sang ảnh mở trực tiếp chế độ chia đoạn, cho tải ZIP toàn bộ; từ editor dùng đúng thứ tự, crop, xoay và chú thích của bản thảo. Khi tải lại, chỉ tiếp tục nếu tái lập đúng bản thảo.
- Thêm Tách PDF gốc theo đoạn (ZIP), giữ chữ/hình ảnh; tối đa 40 MiB điện thoại hoặc 100 MiB desktop; từ chối cấu trúc tương tác, chữ ký, mã hóa. Các tác vụ không thể chia an toàn vẫn giữ đường xử lý cũ.
- Chuyển đổi có lối vào rõ cho OCR TXT, trích chữ TXT, nén dạng ảnh và xuất ảnh theo đoạn; DOCX, searchable PDF và nén cấu trúc không bị thay đổi.

### v0.10.2 – Sửa phục hồi kết nối khi tách PDF

- Tự thử lại khi tải thành phần tách PDF gặp lỗi kết nối tạm thời; kiểm tra nguồn/tệp worker, thời gian và dung lượng tải trước khi khởi động. Không tự thử lại lỗi tài liệu, quyền hoặc định dạng. Các đoạn đã xác minh giữ nguyên.

### v0.10.3 – Sửa phân loại mã số thuế

- Mã số thuế có nhãn tiếng Việt hoặc tiếng Anh được phân loại đúng, không nhầm thành số điện thoại. Các số điện thoại độc lập, kể cả trùng dãy số, vẫn được nhận diện. Giữ rà soát vùng che trước xuất.

### v0.10.4 – Kiểm thử tổ hợp và bảo vệ dữ liệu

- Phân biệt kết quả đã lưu với bản thảo hiện tại; kiểm đúng checkpoint trước tiếp tục, ngăn tự nhận công việc khác từ tab khác. Xóa có xác nhận trả lại tác vụ/định dạng/phạm vi đã yêu cầu.
- Sắp xếp kết quả tìm kiếm theo thứ tự trang hiện tại, không bỏ qua kết quả đầu khi trang đang chọn bị xóa.
- Chặn sao chép trang làm đứt trường biểu mẫu, dấu trang hoặc liên kết nội bộ; luồng PDF thường và chỉnh sửa toàn tài liệu vẫn giữ chức năng. Báo lỗi PDF hỏng bằng tiếng Việt.
- Nhắc tìm lại khi bản thảo/phạm vi/từ khóa đã thay đổi; đề phòng kết quả bỏ sót trang mới.
- Khôi phục kích thước Vừa trang đúng sau khi quay lại editor từ luồng theo đoạn.

### v0.10.5 – Không gian chỉnh sửa trên mobile

- Trang chủ mobile có lối vào Không gian chỉnh sửa PDF; cùng Workspace với PC, giữ chế độ khi đổi kích thước màn hình.
- Danh sách trang và công cụ mở dạng ngăn kéo ở điện thoại/tablet; nút xuất riêng theo ngữ cảnh, giữ luồng nhanh cũ và giới hạn bộ nhớ. Tệp lớn có lối vào xử lý theo đoạn.


## Bản GitHub V0.10.5

Mã nguồn ứng dụng đầy đủ, không gồm cấu hình hosting riêng. Một số bài kiểm thử trình duyệt có dữ liệu mẫu liên hệ được giữ riêng; kiểm thử raster Node dùng chuỗi giả TEST-ALPHA thay cho số điện thoại mẫu. Chạy `npm test` để kiểm tra bộ unit test và `npm run build` để tạo bản triển khai.

## V0.10.6 — tự động chọn xử lý theo đoạn

- Xuất ảnh luôn theo đoạn. OCR TXT, trích TXT, nén/làm rõ PDF dạng ảnh, và tách PDF gốc chưa chỉnh sửa chọn quy trình bền vững tự động khi lớn (ngưỡng 40 trang/32 MiB trên thiết bị hạn chế; 75 trang/64 MiB trên PC; giới hạn tách gốc vẫn giữ). Lưu kết quả tạm cần đồng ý. Các đoạn quá nặng tự chia nhỏ.
- Khi xuất tài liệu lớn đã che, tự lập kế hoạch theo ngân sách thiết bị; xác nhận lưu cục bộ và rà từng đoạn trước khi xử lý. Sau khi hoàn tất bản PDF an toàn, nút tiếp tục mở đúng bản ảnh đã che làm tài liệu mới, không dùng dữ liệu nguồn cũ. Bản gốc trên máy không thay đổi. Nếu quá ngân sách ghép, tải đoạn riêng.
- Không tự chia thao tác cần toàn bộ cấu trúc PDF như tối ưu cấu trúc, biểu mẫu, gộp, OCR PDF tìm kiếm được hoặc DOCX. Các giới hạn an toàn riêng vẫn áp dụng.
- Desktop: kéo hai ranh giới sidebar hoặc dùng phím mũi tên. Thanh phải mặc định rộng 140% nếu đủ không gian. Công cụ phụ chuyển vào thanh bên phải; mobile giữ ngăn Trang/Công cụ/Xuất.

## V0.10.7 — làm nhiều thao tác mà không mở tệp lại

- Mỗi PDF kết quả có thể dùng làm bản thảo mới ngay từ màn xem trước. Công cụ tiếp theo dùng đúng bytes của kết quả, không phải tệp gốc; bản thảo cũ chỉ đóng khi bản mới đọc thành công. Với vùng che, chỉ bản đã rà và xuất an toàn được dùng tiếp.
- Trang nâng cao và Tiện ích tài liệu mở bằng bản thảo hiện tại, tự chọn PDF nguồn; có thể quay lại bản thảo hoặc dùng PDF kết quả để tiếp tục. Giới hạn và kiểm tra cấu trúc vẫn giữ.
- Với xử lý theo đoạn, mở trực tiếp đoạn PDF đã xác minh hoặc PDF tổng khi đủ ngân sách. Tiến trình lưu không bị tự xóa; người dùng có thể dọn sau khi kiểm tra. Kết quả TXT/ảnh/ZIP vẫn là đầu ra tải xuống.
- Thanh nhóm công cụ và các tab ngữ cảnh bên phải đồng bộ, nằm ngang, cuộn cục bộ nếu hẹp.

- Bảo mật chỉ còn Thủ công / Dò / Rà ở thanh tab chính. Tệp lớn tự lập kế hoạch và hiện tiến trình; lối vào Tiến trình đã lưu chỉ dành cho khôi phục hoặc dọn dữ liệu.

## V0.10.8 — kiểm thử chéo và hoàn thiện luồng

- Sửa lỗi vừa trang/vừa chiều rộng và cuộn thanh tab khi quay lại từ tiện ích. Nút Chạy quy trình phân biệt với Xuất PDF của bản thảo.
- Tách PDF gốc từ bản thảo chưa sửa chạy bằng phiên worker, dùng lại nguồn trong một lượt Start/Resume; hủy/thử lại giải phóng worker.
- Làm phẳng biểu mẫu xử lý đúng các widget đã làm phẳng, bỏ AcroForm rỗng, giữ chú thích ngoài biểu mẫu và từ chối widget không xác định. Đây không phải redaction.
- Chống xóa tiến trình che khi tab khác đã bổ sung đoạn xác minh. Chỉ dọn kho hỏng sau xác nhận và kiểm tra lại dưới khóa liên tab.
- Test mới: chuỗi duplex → nhân đôi → đảo trang → xoay/cắt → đánh số/dấu chìm → tách/gộp → metadata/DOCX; điền/làm phẳng → sắp xếp; tách–dừng–tiếp tục 350/650 trang tổng hợp; kiểm thử hồi quy fit khi trở từ tiện ích. Các hồ sơ tổng hợp không chứng minh hiệu năng trên Android 6 GB vật lý.

- Mở kết quả PDF giữ bản thảo cũ đến khi đọc thành công, chặn thao tác trùng, thông báo lỗi trong màn hình kết quả. Kết quả đã lưu của tác vụ khác và từng phần PDF được ghi nhãn/xác nhận riêng. Luồng che để chuyển đổi mở bản xem trước an toàn thay vì tự tải xuống bản trung gian.

## V0.10.9 — tự động xuất và màn tiến trình

- Xuất theo đoạn: bấm một lần Bắt đầu và tải kết quả (đồng ý lưu đầu ra tạm, không lưu PDF gốc); tự xử lý, kiểm tra, ghép và yêu cầu tải nếu app còn hiển thị. Dừng hoặc lỗi không xóa phần đã xác minh. Nếu ghép dừng, tải lại bản tổng không xử lý lại trang. Tải về là yêu cầu tới trình duyệt, không thể xác nhận tiến độ ghi vào Downloads. Không thêm chạy ngầm.
- PDF đã che: xác nhận một lần đã rà toàn bộ tài liệu; tự xử lý từng đoạn với đúng kế hoạch. Tạm dừng/tiếp tục cùng bản thảo và kết quả dò không hỏi lại; thay đổi vùng che/kế hoạch hoặc khôi phục sau reload cần rà/xác nhận, đoạn lưu khác kế hoạch không bị tự ghi đè. Tài liệu vượt ngân sách ghép giữ các đoạn đã xác minh riêng.
- Popup tiến trình trên PC/toàn màn hình trên mobile, hiển thị số trang đã xác minh, chuẩn bị đầu ra, dừng/tiếp tục và tải lại. Không thêm cache trang hay chạy ngầm.
- Tối ưu xuất tổng bằng một giao dịch khóa dữ liệu đã xác minh, ghi văn bản nhỏ và nhóm lệnh ghi ZIP trong bộ đệm tạm 256 KiB (ngoài khối đầu vào hiện tại). Giữ kiểm hash và ngân sách RAM. [So sánh benchmark trước/sau](BENCHMARK-0.10.9.md).

## V0.10.10 — một trình chỉnh sửa thống nhất

- Các lối tắt thường trên trang chủ mở cùng Workspace với nhóm thao tác được chọn sẵn. PC/mobile có cùng tính năng, không còn tạo trình chỉnh sửa rút gọn. Kéo thả hay chọn nhiều PDF cũng vào Workspace; hủy chọn tệp không rời trang chủ.
- Quy trình nhanh chạy thẳng từ thiết lập; tab xem lại là tùy chọn. Các xác nhận liên quan đến vùng che, thay bản thảo và loại bỏ dữ liệu vẫn giữ.
- Chia toàn bộ PDF tự tạo các phần và ZIP với luồng tiến trình chung; hỗ trợ bản thảo đã chỉnh sửa trong giới hạn bộ nhớ. Khi vượt ngân sách, vẫn có thể chọn trang hoặc tách từng phần an toàn. Tác vụ hàng loạt nhiều tệp và phục hồi công việc lớn giữ không gian riêng.
- Lối tắt Trang nâng cao / Tài liệu & dữ liệu mở PDF làm bản thảo trước, đi vào tiện ích tương ứng và quay lại đúng Workspace. Không lưu tệp gốc khi khôi phục qua tải lại.


## V0.10.11 — bảo toàn bản thảo và đơn giản xuất theo đoạn

- Tách trang đã chọn yêu cầu áp dụng hoặc đặt lại lề xem trước và cảnh báo vùng thông tin đã dò nhưng chưa che trên đúng các trang sắp xuất. Không vượt 1.500 trang khi chèn/nhân đôi.
- Tách PDF theo đoạn kiểm tra cấu trúc nguồn trước khi tạo tiến trình mới, kể cả bản thảo đã sửa. Không sao chép trang làm mất tệp đính kèm, lớp hiển thị hoặc nhãn trang; thao tác xoay nguyên tài liệu vẫn giữ cấu trúc.
- OCR/nén ảnh theo đoạn của bản thảo đảo hoặc nhân đôi trang xử lý đúng thứ tự và số trang đã chỉnh. Tiến trình OCR và tách bản thảo đã sửa từ V0.10.10 vẫn tải riêng được nhưng không tái dùng như kết quả hiện tại của kế hoạch mới.
- Trên mobile, cắt lề có lối đóng bảng để kéo khung, áp dụng trực tiếp và tự dọn cảnh báo lề đã xử lý. Trang xuất theo đoạn từ bản thảo gọn hơn; kết quả công việc cũ có nút dọn riêng sau xác nhận để chuyển tới tác vụ mới. Thông báo thao tác không chặn nút khi người dùng bấm liên tục.

- Dấu chìm và số trang tự điều chỉnh cỡ chữ/lề nếu không vừa khung trang đã cắt/xoay; giữ đủ nội dung và vẫn từ chối trang quá nhỏ thay vì cắt mất chữ.
- Kiểm thử tổ hợp thực tế: 6 cấu hình góc xoay/phạm vi/lề/vị trí số trang; nhân đôi một/nhiều trang; chuỗi chỉnh sửa và ZIP 12/37/96 trang nguồn; dừng/khôi phục thử khi thiếu dung lượng hoặc dữ liệu hỏng; che ảnh và dùng kết quả tiếp tục. Bộ thử trình duyệt riêng kiểm tra OCR và nén ảnh đúng thứ tự với trang đảo/nhân đôi (4 ảnh tổng hợp, OCR lại sau nén). Không khẳng định hiệu năng trên thiết bị vật lý từ mô phỏng.

## V0.10.12 — Dừng, sửa và xuất lại

- Hiển thị nút xuất lại cho tiến trình đã tạm dừng hoặc hoàn thành nhưng không khớp bản thảo/thiết lập hiện tại. Giữ kết quả cũ nếu hủy; chỉ thay kế hoạch sau xác nhận và kiểm tra nguồn, ghi rồi đọc lại manifest mới dưới khóa chung.
- Chặn dùng sai tiến trình và yêu cầu rà lại ngữ cảnh che trước các đường ghép/tải/xem/tiếp tục; nếu bỏ vùng che sau khi đã bắt đầu xuất an toàn, không tự chuyển sang xuất thô.
- Kiểm thử hồi quy mục tiêu: 38 ca, build đạt; browser mẫu 3 trang xuất ZIP, xoay, hủy giữ bản cũ, xác nhận xuất lại 3/3 và dọn tiến trình. Tái sử dụng QA nặng V0.10.11, không lặp stress OCR.

## V0.10.13 — kiểm thử tích hợp cuối

- 24 kiểm thử mục tiêu đạt, gồm chuỗi PDF 6 trang: xoay/cắt/chú thích/đánh số/dấu chìm → tách và tạm dừng → đổi thứ tự, phạm vi và xuất TXT → tách PDF lần nữa. Đọc lại từng nhãn trang, hình học và SHA nguồn; không dùng phần từ bản thảo cũ.
- Dùng các fixture nhỏ và tái sử dụng kết quả benchmark lớn V0.10.11. Không lặp OCR 350 trang hay bộ stress không liên quan.

## V1.0.0

Chốt hai vòng QA cuối. Xem [QA-V1.0.md](QA-V1.0.md) và [QA-0.10.11.md](QA-0.10.11.md).
