# Kiểm thử độc lập

Trong checkout sạch của bản cần kiểm tra, khởi động Hustly Judge bằng lệnh ứng dụng. Chạy từ thư mục gốc khi máy chủ đã hoạt động.

```powershell
$env:HUSTLY_QA_URL = 'http://127.0.0.1:4173'
$env:HUSTLY_QA_FIXTURES = 'C:/path/to/qa-output/fixtures'
python tests/qa/make-fixtures.py $env:HUSTLY_QA_FIXTURES --oversized-bytes 2097152
node --test tests/qa/acceptance-api.mjs
python tests/qa/browser_probe.py $env:HUSTLY_QA_URL 'C:/path/to/qa-output/browser'
python -B tests/qa/browser-flow.py $env:HUSTLY_QA_URL 'C:/path/to/qa-output/flow'
```

`browser_probe.py` và `browser-flow.py` cần Playwright Python và Chromium. Dùng một thư mục đầu ra ngoài checkout. Probe mở trực tiếp sáu route trên browser desktop và mobile rồi ghi nhận lỗi trình duyệt và tràn ngang. Script thứ hai bấm các nút theo quy trình demo mẫu, ghi thời gian và chụp ảnh khi thực hiện từng bước.

Đặt `HUSTLY_QA_LIVE=1` khi có quyền chạy tác vụ AI thật. Tạo một bộ fixture mới trước mỗi lượt để kiểm tra dữ liệu chưa cache. Bộ test chỉ lấy metadata lời gọi từ phản hồi ứng dụng và dùng các phiên demo do test tự tạo.
