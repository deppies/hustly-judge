# Hustly Judge

**Xem demo trực tuyến:** https://deppies.github.io/hustly-judge/

Lần mở đầu tiên có thể mất 10–30 giây để máy chủ khởi động.

Hustly Judge là demo độc lập cho HACK@HUSTLY 2026. BTC công bố rubric, đội soát nháp và nộp bản cuối, giám khảo chấm độc lập, rồi BTC duyệt nhận xét và công bố riêng cho từng đội. Demo dùng bốn đội giả lập và không kết nối dữ liệu Hustlyspace.

## Chạy local

Cần Node.js 24 và npm. SQLite nằm trong `.data/` mặc định, ngoài vùng tệp web.

```sh
npm ci
npm start
```

Mở [Hustly Judge local](http://127.0.0.1:4173). Dùng menu **Vai demo** trên thanh trên cùng để chọn **Ban tổ chức**, **Thí sinh** hoặc **Giám khảo**. Với vai **Thí sinh**, dùng menu **Đội demo** để chọn đội. Với vai **Giám khảo**, dùng menu **Giám khảo demo** để chọn **Giám khảo 1** hoặc **Giám khảo 2**.

Mỗi lựa chọn trong **Chế độ demo** thay toàn bộ dữ liệu phiên hiện tại bằng dữ liệu của chế độ đó.

- **Đi hết luồng từ đầu** dùng để trình diễn từ lúc vòng nộp còn mở. Phiên có rubric mẫu đã công bố và bài nộp của ba đội. **Đội A · Mở Lối** bắt đầu soát và nộp bài từ đầu.
- **Xem dữ liệu sẵn sàng** dùng để xem ngay giai đoạn sau hạn nộp hoặc chuẩn bị cảnh công bố. Phiên có bài nộp của bốn đội, điểm sơ loại mẫu và điểm mô phỏng của hai giám khảo. Ban tổ chức vẫn cần duyệt nhận xét và công bố.
- **Bắt đầu với dữ liệu trống** dùng để tự tạo rubric và tải tất cả bài thi cho bốn đội giả lập.

| Biến | Công dụng |
| --- | --- |
| `AI_API_KEY` | Secret phía server của dự án OpenAI có quyền gọi model. |
| `AI_MODEL` | Model hỗ trợ Chat Completions structured outputs, mặc định `gpt-4.1-mini`. |
| `AI_DAILY_LIMIT` | Trần lượt gọi toàn demo mỗi ngày, tính cả retry. |
| `PORT`, `HOST` | Bind HTTP local, mặc định `127.0.0.1:4173`. |
| `DATA_DIR` | Thư mục SQLite trên ổ lưu trữ bền, mặc định `.data`. |
| `TRUST_PROXY` | Đặt `true` khi toàn bộ truy cập backend đi qua reverse proxy HTTPS tin cậy. |

Đặt khóa trong `.env` local hoặc mục Secrets trên host. Các tác vụ AI có nút chạy AI thật và tùy chọn dùng kết quả mẫu cho dữ liệu được hỗ trợ. Kết quả mẫu có nhãn **Dữ liệu mẫu**. Demo chỉ nhận PDF giả lập có lớp văn bản, tối đa 2 MiB. Với liên kết ngoài chưa được xác minh, BTC nhận cờ để kiểm tra thủ công. Các trường hợp thời lượng mẫu dùng metadata giả lập được gắn với đúng fixture.

Ở **Nộp bài**, đội có thể dán bản chép lời video hoặc mô tả prototype giả lập dưới dạng văn bản thuần. Mỗi nguồn có tối đa 4.000 ký tự và được lưu cùng bản nộp chính thức. Giám khảo có thể đối chiếu câu trích theo tên nguồn khi chấm. Link, thời lượng và nguồn do đội cung cấp vẫn qua bước kiểm tra thủ công của BTC.

## Kịch bản trình diễn

Các mốc dưới đây là mục tiêu cho video ba phút dùng **Dữ liệu mẫu**. Mở phiên **Đi hết luồng từ đầu** cho các cảnh rubric, nộp và chấm. Để quay cảnh cuối với điểm đã chuẩn bị, dùng hai hồ sơ trình duyệt hoặc một cửa sổ thường và một cửa sổ ẩn danh. Các tab trong cùng hồ sơ dùng chung cookie phiên. Trong cửa sổ dành cho cảnh cuối, chọn **Chế độ demo** → **Xem dữ liệu sẵn sàng** trước khi quay. Với vai **Ban tổ chức**, mở **Kết quả**, đặt **Số đội được chọn (top N)**, duyệt trước nhận xét của ba đội và để lại nhận xét của **Đội A · Mở Lối** để duyệt trong cảnh cuối. Nói rõ khi chuyển cảnh rằng phần công bố dùng một phiên có điểm mẫu đã chuẩn bị sẵn.

| Thời gian | Thao tác |
| --- | --- |
| 0:00–0:25 | Chọn **Chế độ demo** → **Đi hết luồng từ đầu**. Với vai **Ban tổ chức**, mở **Thiết lập rubric**, chọn **Dùng rubric mẫu**, xem nguồn và chọn **Công bố rubric**. |
| 0:25–1:10 | Mở **Soát bài** với vai **Thí sinh** và chọn **Đội A · Mở Lối**. Chọn **Bản đầu · thiếu số đo** rồi bấm **Chạy soát bài mẫu**. Lặp lại với **Bản sửa · bổ sung bảng đo** rồi bật **So sánh hai bản** để đối chiếu bảng thời gian và cỡ mẫu. |
| 1:10–1:35 | Mở **Nộp bài**, chọn **Dùng bài nộp mẫu** để lấy memo cuối, kiểm tra link video và prototype rồi chọn **Nộp bài chính thức** để hiện biên nhận. Đổi sang **Ban tổ chức** để xem hồ sơ ở **Bảng sơ loại**. |
| 1:35–2:30 | Chọn **Đóng vòng nộp demo** và **Chạy chấm mẫu** cho Đội A. Mở **Duyệt bài**, đổi sang vai **Giám khảo** rồi chọn **Giám khảo 1**. Xem trích dẫn, điền **Nhận định của giám khảo**, chọn **Lưu nhận định độc lập** rồi **Mở gợi ý AI** để xem gợi ý mẫu. Điền điểm và lý do, rồi chọn **Lưu điểm cuối**. |
| 2:30–3:00 | Chuyển sang phiên kết quả đã chuẩn bị. Với vai **Ban tổ chức** ở **Kết quả**, dùng nhận xét mẫu cho Đội A, xác nhận các cờ nếu có rồi chọn **Duyệt nhận xét**. Chờ **4 / 4 nhận xét đã duyệt**, đánh dấu **Tôi xác nhận công bố kết quả** rồi chọn **Công bố kết quả**. Chọn **Xem hộp kết quả đội** và kiểm tra **Đội A · Mở Lối** đang được chọn. |

Nếu trình diễn liên tục trong một phiên, giữ **Đi hết luồng từ đầu** đến cuối. Hai giám khảo cần chốt điểm cho cả bốn bài nộp. Trước khi công bố, Ban tổ chức cần chọn top N, xử lý đồng điểm ở ngưỡng nếu có và duyệt nhận xét cho cả bốn đội. Dành thêm thời gian cho các thao tác này.

## Kiểm tra và triển khai

### GitHub Pages và Render

1. Trên Render, tạo Web Service từ repo `deppies/hustly-judge` và nhánh `feat/hustly-judge-demo`. Có thể dùng `render.yaml` hoặc chọn Node 24, chạy `npm ci --omit=dev` khi build và `npm start` khi khởi động. Dùng `HOST=0.0.0.0`, `TRUST_PROXY=true` và `CLIENT_ORIGIN=https://deppies.github.io` (gốc URL, không kèm `/hustly-judge`). Kiểm tra `/api/health` trên URL của Render.
2. Trong Render **Environment**, lưu một khóa `GEMINI_API_KEY` từ dự án Google đã chọn. Khóa chỉ cần ở backend. Website tĩnh chỉ cần địa chỉ API công khai.
3. Trên GitHub vào **Settings → Pages**, chọn **GitHub Actions** làm nguồn. Trong **Settings → Secrets and variables → Actions → Variables**, thêm `RENDER_API_ORIGIN` với URL `https://<service>.onrender.com` của bước 1, không có dấu `/` ở cuối. Chạy workflow **Deploy Hustly Judge frontend** cho nhánh trên. Địa chỉ frontend dự kiến là `https://deppies.github.io/hustly-judge/`.

GitHub Pages ghi nhớ mã phiên demo trong tab hiện tại. Khi tải lại trang hoặc chuyển giữa sáu màn hình, tab vẫn dùng cùng phiên. Mở tab độc lập để kiểm thử phiên khác. Bản demo dùng SQLite trên ổ cục bộ của Render. Với gói miễn phí, dữ liệu có thể mất khi dịch vụ ngủ, khởi động lại hoặc triển khai lại. Muốn giữ dữ liệu qua các lần đó, cần ổ lưu trữ bền và `DATA_DIR` trỏ vào thư mục được gắn.

### Kiểm tra cục bộ và deploy Workers

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Hướng dẫn QA độc lập nằm trong [tests/qa](tests/qa/README.md). `typecheck` kiểm tra kiểu hợp đồng fixture TypeScript và phân giải module. Bộ unit kiểm tra quy tắc điểm/video, đọc PDF và schema AI, cùng lưu trữ chunk có khóa phiên bản.

Deploy Cloudflare qua dự án Sites **Hustly Judge**. `npm run build` tạo Worker tại `dist/server/index.js`. Sites đọc `.openai/hosting.json`, áp migration từ `drizzle/`, và gắn D1 cho dữ liệu phiên. Dùng trình lưu phiên bản của Sites với archive và SHA đã QA, sau đó xuất bản lên audience `public`. Kiểm tra `/api/health`, toàn bộ route sâu và trình duyệt mới sau khi publish. Dữ liệu phiên hết hạn sau 24 giờ và được dọn khi tạo phiên tiếp theo. Chọn một mục trong **Chế độ demo** xóa ngay dữ liệu cũ của phiên đó.

Trên Windows, dùng `git -c core.autocrlf=false archive` khi tạo archive triển khai. Lệnh giữ nguyên nội dung tệp đã commit để kết quả build có thể tái tạo đúng SHA của Worker.

Migration `0001_ai_operations.sql` thêm bảng theo dõi yêu cầu AI trên D1. Worker dùng chung cache kết quả đã xác thực trong một giờ. Nếu cùng yêu cầu đang chạy, hệ thống báo chờ để người dùng thử lại. Lượt đọc cache không tính vào hạn mức provider và reset của phiên xóa cache phiên đó.

Để quay lại, triển khai lại version đã qua QA trong lịch sử Sites và kiểm tra khả năng tương thích với migration hiện tại. Migration đã áp dụng được giữ nguyên. Với host Node riêng, cài từ lockfile, chạy `npm start` sau reverse proxy HTTPS và mount `DATA_DIR` bền vững. Quay lại commit trước bằng một bản triển khai mới trên host.

Xem [hợp đồng sáu màn hình](SPEC.md) và [mô tả bốn tác vụ AI](ai-prompts.md). Ước lượng mặc định của AI dùng mức giá model `gpt-4.1-mini` từ [bảng giá OpenAI](https://platform.openai.com/pricing/). Latency và token được ghi sau mỗi lượt thật, chỉ với metadata kỹ thuật.
