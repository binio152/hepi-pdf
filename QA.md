> Ghi chú bản GitHub: các kết quả QA lịch sử dưới đây được chạy trên bản riêng; các fixture trình duyệt chứa dữ liệu mẫu liên hệ không được đưa vào kho công khai.

# Kiểm thử Hepi PDF

Dữ liệu tổng hợp được tạo riêng để kiểm thử, không sử dụng tài liệu của người dùng.

## Engine
- 5/5 bài kiểm thử: copy/merge/extract/reorder/duplicate/blank/rotation, ảnh JPEG/PNG, text Việt, nét/shape/highlight/image, watermark/page number, kiểm tra input và PDF mã hóa, giới hạn bộ nhớ. Màu/vị trí thực được render lại bằng PDF.js; trang crop, rotation 0/90/180/270 và UserUnit đã kiểm. Bản gốc giữ nguyên.
- 500 trang scan tổng hợp (500 JPEG khác nhau, 33,90 MiB) trong Node cloud fresh process: inspect 155 ms, xoay toàn bộ 493 ms, đảo thứ tự 368 ms, tách 100 trang 245 ms, ghép 1.000 trang 1,06 s. Peak RSS khoảng 139–232 MiB tùy thao tác; không tính overhead trình duyệt, không phải benchmark 500 MiB hay điện thoại thật.

## Render và OCR
- Chromium, viewport 390×844 DPR2, PDF 500 trang vector 330.935 B, 18 dòng/trang: mở 660 ms, first 39 ms, last 11 ms, TXT 829 ms; CDP CPU throttling 4×: mở 584 ms (dao động worker/network), first 137 ms, last 43 ms, TXT 2,89 s. Một canvas 780×1009 ~3,15 MB RGBA; không render 500 canvas. Bytes gốc giữ nguyên.
- OCR thực một scan sạch tiếng Việt/Anh: lời nhận dạng đúng có dấu; 0,94 s cold/0,64 s cached ở cloud CPU, 1,11 s/0,85 s khi throttled 4×. Một mẫu chữ in hoa đã mất dấu; không đảm bảo độ chính xác chung hoặc tốc độ của scan thực. OCR hủy được, model chỉ tải khi dùng, không có request ra ngoài origin.
- Nén raster giữ số trang/hướng; thử PDF vector nhẹ 14.482 B → 24.947 B (kích thước tăng), nên app phải báo trước/sau, không cam kết giảm dung lượng. PNG/JPG và TXT export thật đã thử.

## Giao diện
- Landing không tải engine/worker OCR trước khi chọn file. 500 trang chữ tổng hợp 107KB mobile 390: mở + 400 ms settle khoảng 581 ms; cửa sổ thumbnail tối đa 40, 5 thumbnail render lúc mở drawer, jump trang 500 thành công; không tràn ngang.
- Không có kiểm thử smartphone vật lý hoặc file 500 MiB. Có giới hạn file/trang và cảnh báo xử lý lớn; dùng desktop cho scan nặng.
- Tất cả 9 kiểm thử Node hiện tại đạt (5 engine + 4 render/math/text, 2,19 s). Browser thực: thêm/sửa/di chuyển/xóa lớp chú thích và undo, xoay/nhân bản/đổi thứ tự trang bằng nút/drag; xuất PDF có đúng số trang/hướng. Cỡ 320/390/1440 không tràn ngang; 500 trang cửa sổ thumbnail 40, jump trang 500; xuất đoạn `part-002-pages-51-100.pdf` có đúng 50 trang.
- Suite browser tích hợp cuối: TXT có nội dung đúng, PNG ZIP 3 trang, PDF watermark/số trang/nén parse lại đủ 3 trang, Tesseract TXT khớp chữ mẫu và thao tác hủy OCR đạt; không lỗi browser. Không kiểm thử thiết bị vật lý.
- Safety revision: xuất ảnh chọn tối đa 25 trang, tổng ảnh ≤100 MiB trước ZIP; test `2-3` chỉ có `trang-2.png`, `trang-3.png`; 500 trang không chọn phạm vi bị từ chối ngay. OCR chọn trang 2 chỉ nhận dạng nội dung trang 2. Hướng dẫn chia đoạn từng bước và nút `Xuất đoạn 2/10` kiểm thử tải PDF 50 trang đúng. Build cuối và cả bốn kiểm thử browser bổ sung đạt.

## Bản nâng cấp che thông tin (v0.2)
- 13/13 test Node đạt, gồm nhận dạng định dạng số Việt Nam, loại trường hợp ngày tháng/CCCD/chuỗi số dài trong fixture, raster mask pixel màu đen/trắng, trang crop/xoay, kiểm tra input và hủy.
- Chromium detector thực: 3 số văn bản mẫu (có run tách và rotation/crop), vùng bao phủ glyph đã biết; OCR ảnh scan tạo vùng đúng vị trí và nhãn rút gọn. Không phát sinh request ngoài origin/JS error; OCR có thể nhầm hoặc bỏ sót dữ liệu thực.
- Chromium mobile 390×844 secure export: mask [0,0,0], màu đỏ không bị che [254,0,0], trang xuất giữ hình học 330×260 sau xoay/crop; text extraction trống, attachment/metadata gốc không còn. Tệp gốc bất biến. Bản xuất 2 trang qua UI cũng trích xuất chữ trống.
- UI mobile: chọn vùng, kéo, tay nắm 44×44, tăng chiều rộng, hoàn tác/làm lại chính xác, vẽ vùng thủ công, cảnh báo phạm vi chưa quét, ứng viên không còn hiển thị sai khi xoay trang. 320/390/1440 không tràn ngang, không lỗi browser. Không test điện thoại vật lý.

## Bản cải tiến công cụ thường dùng (v0.3)
- 22/22 bài kiểm thử Node đạt: thêm crop 4 góc xoay/UserUnit và bảo toàn trang khác, AcroForm tiếng Việt/checkbox/radio/dropdown/flatten/XFA/chữ ký, DOCX XML Unicode, tối ưu cấu trúc giữ form và không trả file lớn hơn, tìm chữ hoa/thường/dấu. DOCX mở lại bằng python-docx và đọc nguyên chữ Việt có dấu.
- Browser thực: crop chọn trang 2, search phạm vi trang 2–3 với highlight/jump/prev-next, xoay theo phạm vi [90,0,90], xuất DOCX và PDF tối ưu, điền tiếng Việt/checkbox/dropdown và xuất PDF, UI original-only form sau xoay. 320/390/1440 không overflow; không dùng thiết bị vật lý.
- Search/OCR: browser test trang scan thường và crop/xoay: OCR thêm lớp text rendering mode Invisible (Tr=3), 2 trang nhận dạng được chữ Việt, 0 byte RGBA khác so với ảnh gốc ở phép render 1.5×; trang text sẵn được bỏ qua. Mẫu synthetic 20.463→26.472 B. Đây không phải bảo đảm OCR chính xác trên mọi tài liệu. Privacy flag chặn OCR searchable; UI có cover tự chuyển TXT và khóa tùy chọn searchable. Không có request ngoài origin.

## Bản quy trình và thao tác nhanh (v0.4)
- Workflow engine single load/save, cố định thứ tự rotate→crop→watermark→numbers→optimize; kiểm thử 10/10 engine/common/workflow, nguồn không đổi, crop sau rotate, tiếng Việt, giữ biểu mẫu, signed/XFA/encrypted reject, hủy giữa bước.
- Browser UI actual five-step PDF (odd-range), review sequence, save recipe cài đặt không giữ PDF/text; batch select current/all/range/chẵn/lẻ, rotate/extract/duplicate/delete/undo, reverse all & selected giữ slots được kiểm qua kích thước trang PDF xuất, ngăn xóa hết. 320/390/1440 không overflow, page strip vẫn windowed. PDF→image odd range ZIP đúng tên, range rỗng bị chặn thay vì chạy tất cả.
- Dò trang trống browser synthetic: 3 trang trắng đúng ứng viên, loại 6 trang có chữ, nét nhỏ/mờ, crop/xoay, ảnh scan texture hoặc text invisible; 500 trang trắng nhẹ cloud 8,46 s, không JS lỗi/request ngoài. Không xóa tự động; cảnh báo review.
- Preview actual PDF: 320/390/1440, 2 trang pixel đỏ/xanh khớp bản xuất, điều hướng/jump, đóng giải phóng canvas và focus, known file 251 trang mở summary không canvas, click Tải PDF mới tải. Workflow/split/form/secure PDF qua preview; đóng không tải. Secure redaction 2 trang text extraction rỗng; guard vùng dời/undo còn hoạt động; searchable OCR bị vô hiệu khi có cover.
- OCR contrast: mẫu chữ in thiếu sáng/gradient/noise, OCR raw rỗng; contrast nhận đúng tiếng Việt/Anh mẫu, word boxes đúng, searchable PDF render pixel không đổi. Ảnh điện thoại EXIF orientation 6 120×60 sửa thành 60×120 và màu đúng; JPEG bình thường byte identity. Không claim handwriting accuracy; OCR thực có thể sai. Không request ngoài origin/JS lỗi.
- Root final: `npm run build` và toàn bộ 31/31 test Node đạt. Test browser photo/preview/workflow và regression đã hoàn tất, không có dữ liệu người dùng.


## V0.5 — Xử lý hàng loạt và làm rõ ảnh
- 35/35 test Node và build TypeScript/Vite đạt: thêm giới hạn lô, tên ZIP an toàn/không trùng, từ chối sửa PDF ký số/XFA động nhưng vẫn inspect và giữ bản gốc.
- Chromium production bundle: 4 tệp tổng hợp gồm 2 PDF cùng tên, 1 ký số giả lập, 1 hỏng; Web Worker tạo đúng 2 kết quả riêng, 2 lỗi độc lập, đúng số trang, xoay và crop. Xem trước canvas bằng PDF đã tạo, tải riêng và ZIP chứa đúng cùng bytes, không gộp. Mẫu lưu không có tên tệp hay nội dung dấu chìm; hủy worker 500 trang không sinh kết quả muộn. Kiểm tra 320/390/1440 không tràn ngang, nút ≥44 px, không lỗi JS/request ngoài origin.
- Làm rõ bản scan: Chromium production bundle, bản chữ in synthetic nền nâu tối đã thành xám có độ sáng 0–255, kích thước 450×620 điểm giữ nguyên, bản thực xem trước và tải được. Ảnh sang PDF tùy chọn xám xuất 1 trang, không còn pixel màu. Không benchmark scan lớn thực hoặc chữ viết tay; giữ giới hạn 100 trang và cảnh báo mất nét, xem trước trước khi tải.
- Regression workflow v0.4 production build: quy trình năm bước, odd range, giữ mẫu, đảo thứ tự toàn bộ/chọn, đổi/xoay/tách/nhân bản/xóa/undo, dò trang trống, mobile drawer, odd PDF-to-image và chặn khoảng rỗng, large preview 251 trang chỉ hiện tóm tắt trước khi đồng ý; tất cả đạt.


## V0.6 — Xem trước
- 37/37 kiểm thử Node: cache giới hạn bộ nhớ, không dùng khi key null, tài liệu/thông số thay đổi hoặc >250 trang/>32 MiB.
- Chromium production bundle: mở đúng trang 3 của tài liệu 5 trang màu, điều hướng và nhảy trang kiểm pixel thực; vừa trang 320/390/1440 không tràn, phóng to và vừa rộng; đóng không tải. Mở lại quy trình không xác nhận/làm mới; tệp tải lần hai có byte giống nhau. Sửa số trang bắt đầu tạo bản khác và yêu cầu xác nhận.
- Regression: workflow 5 bước, phạm vi lẻ, đảo trang, chọn/nhân bản/tách/xóa và undo, dò trang trống, mobile drawer, chặn phạm vi rỗng, preview tệp 251 trang, che số điện thoại đã rà vùng và xuất PDF không còn chữ có thể trích xuất đều pass.

## v0.7 — Che thông tin nhạy cảm
- Node: 43/43 pass, includes 6 new multi-field pattern/offset cases, previous phone, redaction, signed/XFA, workflow, PDF operations.
- Browser fixtures: old phone detector, multi-field synthetic text page and mixed native/scan page (all 5 fields recovered), secure export, search/OCR regression PASS. Fresh secure PDF contains no extractable text, source Title/Author absent, black center of each reviewed mask; existing rotated redaction test preserves harmless visible pixel.
- Desktop 1440: 5 dedicated home cards, email card opens that type only, 5 candidate types, no automatic mask, confirm/cancel review, 3-page next-batch scan, 15 masks retained, viewer search independent, download only after actual preview, 3-page image-only output pass.
- Mobile 320/390: home and privacy editor no document horizontal overflow; card opens correct field. Real physical phones not tested.
- Local OCR using existing Vietnamese/English Tesseract, no daily quota; format/field/geometry limitations and scope warnings remain. Staged scan UI does not imply unlimited secure-export size. v0.7 secure export remains max 250 pages/150 MiB; no promise of success for every device.
- Re-run browser fixture on Vite dev via /tests/pdf-sensitive-browser.html; for full UI use `PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_PATH=/path/to/chromium HEPI_PDF_URL=http://127.0.0.1:5189 node tests/pdf-sensitive-ui-qa.cjs` with dev server on same environment.

## v0.8 — Xuất bảo mật theo đoạn
- Build pass; 47/47 Node tests pass. Bổ sung plan 251/1.500 trang, phạm vi, hủy, giữ đoạn không đổi, từ chối đoạn dữ liệu vector/text/thiếu/trùng/sai thứ tự và ngân sách.
- Chromium: synthetic 251 trang nhỏ, 11 đoạn 25 trang; cả đoạn có và không có vùng che được dựng ảnh; ghép đủ 251 trang (454.245 bytes), kiểm trang đầu/25/125/cuối không còn chữ trích xuất, màu trang đúng thứ tự, vùng che đen đục, metadata nguồn bị loại, nguồn vẫn mở và trích được chữ. Không phải test 500 MiB, không suy rộng RAM/điện thoại.
- Actual UI 1440: 11 trang, hai đoạn, xác nhận/hủy; dò từ PDF.js nguồn, giữ phiên khi dùng Không gian PDF; thay đổi/undo-redo làm mất/khôi phục trạng thái đoạn đúng; đoạn không có mask vẫn xử lý khi rà; PDF cuối 11 trang không chữ/Title, xem trước rồi tải, dọn chunk và tải lại bản ghép có sẵn.
- 320/390 kiểm nút Không gian PDF, không tràn ngang, editor thường vẫn mở đúng. Chưa đo thiết bị thật.
- Regresion Chromium phone, 5-field native+OCR mixed, secure redaction and search/OCR PASS sau thay đổi.
- Full UI: same dev-server/browser environment, `PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_PATH=/path/to/chromium HEPI_PDF_URL=http://127.0.0.1:5190 node tests/pdf-redact-stages-ui-qa.cjs`.

## v0.9 — Không gian PDF (recovered source)
- Khôi phục từ remote Sites commit v0.8 8132f00363831d45f9e5b6613252dd088c644505 và tái áp dụng patch v0.9.
- Build pass; 50/50 Node tests pass (47 cũ + 3 toán học lề/crop cộng dồn/xoay/reset).
- **Actual production UI rerun** using synthetic 3-page PDF: rotate page 1; crop page 2 (20% left, 10% right/top), add text; vector draft exact crop box 210×360, rotate 90°, annotation text present; page 3 crop horizontal 10%+10%, rotate, detect phone in changed coordinates, apply mask and reorder. Combined export exact page sizes 400×300, 400×240, 210×360; masked pixel black, uncovered red pixel retained, no extractable text/source Title. Original PDF not modified.
- Mobile 320/390: advanced shortcut hidden, quick tools open normally, no horizontal overflow. Actual Chrome on computer, not real phone.
- Recovered full independent browser fixtures PASS: previous phone matcher, mixed native/OCR 5-field privacy, rotated secure export, search/OCR, staged 251-page image-only merger.
- Previous pre-rollback production test with exact replay changes on synthetic 80 pages: max rail window 40 mounted; sampled only 2 canvases rendered (58,438 px), old first canvas released on scrolling, no home heavy PDF worker/engine/Tesseract chunk, no external requests or page errors. This is sampled cloud performance, not physical-device or 500MiB benchmark.
- Re-run `tests/pdf-workspace-recovery-ui.cjs` with PLAYWRIGHT_MODULE, CHROMIUM_MODULE, HEPI_PDF_URL (production), optional HEPI_PDF_DEV_URL (legacy fixture tests).

## v0.9.1 — Desktop workspace direct edits + multiple PDF input
- 57/57 Node tests, TypeScript + Vite build passed; original files not modified.
- Production bundle real browser: initial multi-picker two PDF files with page provenance/order; search icon in tool row; vector PDF direct download; drag crop, numeric and keyboard synchronization; exact 240×360 CropBox; redact before rotation then 90/180/270 + counter-clockwise + undo; actual local raster preview; exported pixels black where expected, zero extractable text and no original title; append via picker, undo/redo, append via external file drop, secure output contains all four pages; narrow 320/390 quick-tool flow without horizontal scrolling.
- Desktop staged export remains explicit review/merge; no promise 500 MB final merge on every machine. Source originals owned by user and retained in current browser session. Crop/restore after an existing annotation is guarded; rotation after cover works, rotation with text or image annotations remains explicitly guarded. Mobile quick tool route retains inline output preview.
- Candidate browser QA script: tests/pdf-091-ui.cjs (local HTTP server + Playwright; uses synthetic PDFs only).

## v0.9.2
- TypeScript and Vite production build passed; 57/57 Node tests.
- Browser core: empty desktop workspace without file chooser; initial multi-file picker order/provenance; labeled search tool; Fit page viewport shows full page including crop handles; actual crop dimensions; secure preview and rotate-after-mask 90/180/270; direct vector and secure files, zero extractable text/original title in secure output; append/undo/redo and external drop with four output pages.
- Browser additional: two files dropped directly into empty page rail, drop onto thumbnail while selecting multiple pages preserves selection; staged plan visible, requires clearing/finishing before append, then drop succeeds. Quick path picker event verified after initial harness timeout; add PDF, switch workspace, append with pending crop while preserving current page and margin.
- Synthetic test files only. No personal files, no backend, no unrelated app changes.

## v0.9.4
- TypeScript/Vite build and 57/57 Node tests passed.
- Browser QA on final static build: help hover/focus/Escape/click-pinned/close/focus restore/outside click/viewport; Sắp xếp tabs and actual blank-page selection; crop; searchable-data scan and review; critical warning still visible; secure staged plan and PDF download.
- Quick workflow setup/review preserved scope and produced PDF preview; two-file batch processed with ZIP ready. Mobile 320/390: tap help opens and closes inside viewport; quick tools intact; no horizontal page overflow.
- Regression: 1440 text auto properties/edit, shape/image, crop/search, Dò/Rà/Theo đoạn, secure export six pages, no original title/text; 1024 privacy tabs fit; mobile 320/390 quick tool regression. Synthetic PDFs only.

## v0.9.5
- TypeScript/Vite build and 61/61 Node pass, including 100-page ordered bounded driver, max active page = 1, 25/10 batch profile, cancellation/retry, input limits.
- Actual Chromium mobile emulation 390: 100-page native text privacy scan, one action, 100 candidates, truthful 100/100 completion.
- Actual local Tesseract, mobile emulation 320: 26 raster pages, cancel after 3, retain exactly 3, retry remaining, total 26 distinct phone candidates.
- Actual local Tesseract, mobile emulation 390: 100 raster pages OCR TXT, cancel at 3/100 then resume 97; downloaded text has 100 unique PAGE 001–100 markers in original order. No partial download on cancel.
- Searchable mixed document of 100 pages: 26 real OCR pages in 25+1 batches, 74 native text pages skipped, 0 failed, progress 100, unchanged source bytes, page count and sampled display pixels. Instrumented 26 temporary OCR canvas allocations reset to 1×1. No claim of actual mobile-device peak RSS or speed.
- Existing OCR text/phone/sensitive geometry and scan-enhance browser fixtures pass. Workspace regression 1440/1024 and mobile 320/390 passes with actual secure output 6 pages, no extracted text/title; staged export semantics remain unchanged.
