# Bốn lệnh AI của demo

Phần hướng dẫn, schema và ví dụ do nhóm dựng demo soạn. Prompt thực thi nằm trong `server/ai.mjs`. Cả bốn tác vụ xem PDF, rubric nhập và ghi chú như dữ liệu không đáng tin. Model không có công cụ, không được mở link, thực thi lệnh, dùng kiến thức thay thế nguồn hay tự nhận đã xem video. Trích dẫn phải khớp chữ với trang được đọc. Thiếu căn cứ phải ghi rõ.

| Tác vụ | Nội dung được gửi | Kết quả kiểm tra |
| --- | --- | --- |
| Tách rubric | PDF theo từng trang hoặc nội dung BTC dán | Tiêu chí, trọng số, mức 1/3/5, nguồn và nhãn mức tự suy ra. BTC xác nhận trước khi công bố. |
| Soát bản nháp | Rubric công bố và đúng bản nháp của một đội | Bằng chứng, phần thiếu, câu hỏi, đề xuất, lỗi quy định. Schema không có điểm, dự đoán hạng, giải hoặc xác suất. |
| Đánh giá sơ loại | Chỉ bản nộp chính thức và phiên bản rubric đã khóa | Mỗi tiêu chí đúng một điểm nguyên 1–5, giải thích, bằng chứng theo trang và cờ. Mã server tính tổng. |
| Soạn nhận xét | Điểm người chấm đã xác nhận và ghi chú của họ | Văn bản riêng cho đội, cụ thể và phù hợp với ghi chú. BTC duyệt trước khi công bố. |

Dữ liệu mẫu chỉ được đọc khi người dùng chọn tác vụ mẫu và đầu vào khớp fixture đã định. Khi dịch vụ thật gặp lỗi, giao diện cho phép thử lại và giữ trạng thái lỗi.
