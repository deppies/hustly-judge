# Hustly Judge

Hustly Judge là demo độc lập cho HACK@HUSTLY 2026. BTC công bố rubric, đội soát nháp và nộp bản cuối, giám khảo chấm độc lập, rồi BTC duyệt nhận xét và công bố riêng cho từng đội. Demo dùng bốn đội giả lập và không kết nối dữ liệu Hustlyspace.

## Chạy local

Cần Node.js 24 và npm. SQLite nằm trong `.data/` mặc định, ngoài vùng tệp web.

```sh
npm ci
npm start
```

Mở [Hustly Judge local](http://127.0.0.1:4173). Dùng menu **Vai demo** để chuyển BTC, Đội thi hoặc Giám khảo. **Đặt lại phiên** có ba chế độ.

- **Xem nhanh** có rubric, bài nộp và nhận định mô phỏng để mở trực tiếp từng bước.
- **Đi xuyên luồng** mở vòng nộp, giữ ba đội mẫu và để Đội A soát rồi nộp từ đầu.
- **Bắt đầu trống** giữ bốn đội giả lập và chờ BTC công bố rubric mới.

| Biến | Công dụng |
| --- | --- |
| `AI_API_KEY` | Secret phía server của dự án OpenAI có quyền gọi model. |
| `AI_MODEL` | Model hỗ trợ Chat Completions structured outputs, mặc định `gpt-4.1-mini`. |
| `AI_DAILY_LIMIT` | Trần lượt gọi toàn demo mỗi ngày, tính cả retry. |
| `PORT`, `HOST` | Bind HTTP local, mặc định `127.0.0.1:4173`. |
| `DATA_DIR` | Thư mục SQLite trên ổ lưu trữ bền, mặc định `.data`. |
| `TRUST_PROXY` | Đặt `true` khi toàn bộ truy cập backend đi qua reverse proxy HTTPS tin cậy. |

Đặt khóa trong `.env` local hoặc mục Secrets trên host. `AI trực tiếp` và `Dữ liệu mẫu` là hai lựa chọn rõ ràng trên giao diện. Demo chỉ nhận PDF giả lập có lớp văn bản, tối đa 2 MiB. Với liên kết ngoài chưa được xác minh, BTC nhận cờ để kiểm tra thủ công. Các trường hợp thời lượng mẫu dùng metadata giả lập được gắn với đúng fixture.

## Kịch bản trình diễn

| Thời gian | Thao tác |
| --- | --- |
| 0:00–0:25 | Chọn **Đi xuyên luồng**. Mở **Rubric** với vai BTC, dùng booklet mẫu hoặc xem nguồn và công bố. |
| 0:25–1:10 | Qua **Soát bài**, chọn Đội A, soát hai bản mẫu và đối chiếu bảng thời gian cùng cỡ mẫu. |
| 1:10–1:35 | Mở **Nộp bài**, chọn bản cuối riêng, kiểm tra link và nhận biên nhận. Đổi sang BTC để xem hồ sơ chính thức. |
| 1:35–2:30 | BTC đóng vòng trong demo và chạy sơ loại. Vào hàng đợi giám khảo, mở trang có bằng chứng, lưu nhận định rồi mở điểm AI và chốt điểm kèm lý do. |
| 2:30–3:00 | Mở **Kết quả** với điểm đã chuẩn bị đủ hai giám khảo, duyệt nhận xét, chốt top và đổi về đúng đội để xem thông báo. |

## Kiểm tra và triển khai

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

Hướng dẫn QA độc lập nằm trong [tests/qa](tests/qa/README.md). `typecheck` kiểm tra kiểu hợp đồng fixture TypeScript và phân giải module. Bộ unit kiểm tra quy tắc điểm/video, đọc PDF và schema AI, cùng lưu trữ chunk có khóa phiên bản.

Deploy Cloudflare qua dự án Sites **Hustly Judge**. `npm run build` tạo Worker tại `dist/server/index.js`. Sites đọc `.openai/hosting.json`, áp migration từ `drizzle/`, và gắn D1 cho dữ liệu phiên. Dùng trình lưu phiên bản của Sites với archive và SHA đã QA, sau đó xuất bản lên audience `public`. Kiểm tra `/api/health`, toàn bộ route sâu và trình duyệt mới sau khi publish. Dữ liệu phiên hết hạn sau 24 giờ và được dọn khi tạo phiên tiếp theo. **Đặt lại phiên** xóa ngay dữ liệu cũ của phiên đó.

Migration `0001_ai_operations.sql` thêm bảng theo dõi yêu cầu AI trên D1. Worker dùng chung cache kết quả đã xác thực trong một giờ. Nếu cùng yêu cầu đang chạy, hệ thống báo chờ để người dùng thử lại. Lượt đọc cache không tính vào hạn mức provider và reset của phiên xóa cache phiên đó.

Để quay lại, triển khai lại version đã qua QA trong lịch sử Sites và kiểm tra khả năng tương thích với migration hiện tại. Migration đã áp dụng được giữ nguyên. Với host Node riêng, cài từ lockfile, chạy `npm start` sau reverse proxy HTTPS và mount `DATA_DIR` bền vững. Quay lại commit trước bằng một bản triển khai mới trên host.

Xem [hợp đồng sáu màn hình](SPEC.md) và [mô tả bốn tác vụ AI](ai-prompts.md). Ước lượng mặc định của AI dùng mức giá model `gpt-4.1-mini` từ [bảng giá OpenAI](https://platform.openai.com/pricing/). Latency và token được ghi sau mỗi lượt thật, chỉ với metadata kỹ thuật.
