# Hustly Judge

**Đội Passione · HACK@HUSTLY 2026**

**Xem demo:** https://deppies.github.io/hustly-judge/
(Lần mở đầu có thể mất 10–30 giây để máy chủ khởi động.)

Hustly Judge thêm phần còn thiếu cho cuộc thi trên Hustlyspace: rubric, nộp bài, sơ loại, chấm điểm và trả kết quả. AI đọc thể lệ, soát bài và gợi ý chấm. Ban tổ chức và giám khảo luôn là người quyết định cuối.

Demo dùng bốn đội và hai giám khảo giả lập, không dùng dữ liệu người dùng Hustlyspace.

## Tính năng chính

1. **Thiết lập rubric:** AI đọc thể lệ PDF, đề xuất tiêu chí và trích nguồn từng trang. Ban tổ chức sửa rồi công bố.
2. **Soát bài:** đội tải memo nháp, nhận phản hồi theo từng tiêu chí và so sánh hai phiên bản.
3. **Nộp bài:** nộp memo, link video và prototype, nhận biên nhận.
4. **Bảng sơ loại:** AI chấm gợi ý và gắn cờ những gì cần kiểm tra thủ công.
5. **Giám khảo chấm:** giám khảo ghi nhận định độc lập trước khi xem gợi ý AI, rồi chốt điểm.
6. **Kết quả:** Ban tổ chức duyệt nhận xét và công bố. Mỗi đội chỉ xem được kết quả của mình.

## Cách dùng chế độ demo

- **Vai demo** (thanh trên cùng): đổi giữa Ban tổ chức, Thí sinh và Giám khảo.
- **Chế độ demo:**
  - **Đi hết luồng từ đầu:** trình diễn từ lúc vòng nộp còn mở.
  - **Xem dữ liệu sẵn sàng:** có sẵn điểm của các đội, đi thẳng tới phần công bố.
  - **Bắt đầu với dữ liệu trống:** tự làm từ đầu.
- Mỗi tác vụ AI có hai nút: **AI thật** và **kết quả mẫu**. Kết quả mẫu có nhãn **Dữ liệu mẫu**.

## AI

Dùng Google Gemini (mặc định `gemini-3.5-flash-lite`). Khóa AI chỉ nằm ở máy chủ. Mỗi nhận xét của AI đều kèm trích dẫn từ bài gốc. Có giới hạn số lượt gọi mỗi ngày và bộ nhớ đệm để tránh gọi lặp.

## Chạy trên máy

Cần Node.js 24.

```sh
npm ci
npm start
```

Mở http://127.0.0.1:4173. Để bật AI thật, tạo file `.env` có dòng `GEMINI_API_KEY=...`. Nếu không có khóa, demo vẫn chạy bằng kết quả mẫu.

## Tài liệu thêm

- [Đặc tả sáu màn hình](SPEC.md)
- [Mô tả các tác vụ AI](ai-prompts.md)
- [Kiểm thử QA](tests/qa/README.md)
