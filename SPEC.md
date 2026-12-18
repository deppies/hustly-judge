# Hustly Judge

Demo độc lập, hướng Enhance. Nguồn quy định công khai là booklet HACK@HUSTLY 2026 trang 5–10. Quy trình demo bắt đầu sau Competition Info và Registration. Các đội, bài nộp, thời gian mô phỏng, ngưỡng và nhận xét mẫu do nhóm dựng demo tự suy ra.

## Giao diện và hợp đồng API

Node.js 24, HTTP cùng origin, JSON, frontend ES modules trong `public/`. Điểm vào `/` dẫn tới `/soat-bai`. Sáu route `/rubric`, `/soat-bai`, `/nop-bai`, `/so-loai`, `/giam-khao`, `/ket-qua`. Runtime mặc định `http://127.0.0.1:4173`. Mọi yêu cầu có cookie phiên cùng origin. `POST` gửi JSON. Phản hồi thành công `{ data: … }`, lỗi `{ error: { code, message } }` theo HTTP 400/403/404/409/413/422/429/502/503. Dữ liệu tệp JSON dùng `{ name, base64 }` (chuỗi Base64 thuần). Tối đa 2 MiB, memo tối đa 1 trang, booklet tối đa 20 trang, yêu cầu PDF có văn bản đọc được. Chọn đúng một `fixtureId` hoặc `file` cho mỗi nguồn tài liệu.

### Kiểu dữ liệu

- `Criterion = { id, name, weight, description, levels: { '1': string, '3': string, '5': string }, inferred: boolean, source?: {page?: number, quote: string} }`.
- `Rubric = { version, criteria: Criterion[], publishedAt }`. ID cuộc thi `hack-hustly-2026`. Phiên bản dạng số nguyên tăng, mỗi bài chính thức lưu phiên bản tại lần chốt. Tổng điểm giữ độ chính xác gốc và làm tròn ở UI. Trung bình cộng điểm hai giám khảo là điểm đội.
- `actor = {role: 'organizer'|'team'|'judge', teamId: 'a'|'b'|'c'|'d', judgeId: 'j1'|'j2'}`. `Team={id,name,project}`. `phase` là `open` hoặc `closed`. Đổi vai là điều khiển demo chỉ tác động phiên riêng.
- `Page={page,text}`, `Citation={page,quote}`, `ReportItem={criterionId,evidence:Citation[],gap,question,suggestion}`. `ReviewItem={criterionId,evidence:(Citation|SupplementalCitation)[],gap,score,reason}`. `SupplementalCitation={source:'videoTranscript'|'prototypeText',quote}` chỉ dùng khi chấm bản chính thức. `Mode='live'|'sample'`. `meta` từ AI thật gồm `{model, durationMs, inputTokens, outputTokens, estimatedUsd?, cached?}`.
- `Draft={id,name,at,pages,mode,items:ReportItem[],issues:string[],meta?}`. Draft/report tuyệt đối không chứa điểm, xếp hạng, xác suất.
- `Submission={id,teamId,rubricVersion,receipt,submittedAt,name,pages,videoUrl,prototypeUrl,supplementalSources?,flags:string[]}`. `supplementalSources` nhận `videoTranscript` và `prototypeText` dưới dạng văn bản thuần do đội cung cấp, mỗi nguồn tối đa 4.000 ký tự sau khi cắt khoảng trắng đầu/cuối. Nguồn được chốt cùng bản nộp và hiển thị cho đội sở hữu và giám khảo ở trang chi tiết sau hạn. Danh sách sơ loại và hàng đợi bỏ nội dung văn bản này.
- `Assessment={mode,items:ReviewItem[],total,flags:string[],meta?}`. `Review={judgement, scores?: Record<criterionId,number>, rationale?, savedAt, simulated?:boolean, history?: [{scores,rationale,savedAt}]}`. Với nhận định mô phỏng, người xem phải lưu nhận định của mình trước khi mở gợi ý AI.
- `ResultRow={teamId,submissionId,total:number|null,reviewCount,flags:string[],feedback?:string,approved?:boolean,selected?:boolean}`. `Result={topN,rows:ResultRow[],publishedAt?:string}`.

### Routes

| Method và route | Input và output `data` |
| --- | --- |
| `GET /api/session` | `{actor,competitionId,competitionName,phase,deadline,teams,rubric:Rubric|null,notice?:string,aiEnabled:boolean}`. Tạo demo sẵn sàng khi phiên mới. |
| `POST /api/actor` | `{role,teamId?,judgeId?}` → actor. |
| `POST /api/reset` | `{preset:'ready'|'guided'|'fresh'}` → session. `ready` có 4 bài chính thức, rubric, mẫu sơ loại và 2 bộ nhận định con người có nhãn mô phỏng để xem mọi màn; `guided` có rubric và bài B–D, đội A trống để đi hết luồng; `fresh` có 4 đội, chưa có bài hoặc rubric. |
| `POST /api/phase` | BTC `{phase:'closed'}` → `{phase}`. Mô phỏng hết hạn, reset để quay lại. |
| `POST /api/rubric/extract` | BTC `{text?,file?,fixtureId?,mode}` → `{criteria,mode,meta?}`. Fixture `booklet`. Không fallback ngầm. |
| `POST /api/rubric/publish` | BTC `{criteria}` → Rubric. Hợp lệ tổng 100%; phiên bản cũ vẫn dùng cho bài cũ. |
| `GET /api/drafts` | Đội đang chọn → `Draft[]`, mới nhất đầu tiên. |
| `POST /api/drafts` | Đội `{file?,fixtureId?,mode}` → Draft. Fixture `a-draft` và `a-revised`. |
| `GET /api/drafts/:id/file` | PDF raw, chỉ đội sở hữu trong phiên. |
| `GET /api/submission` | Đội → Submission hoặc null. |
| `POST /api/submission` | Đội `{file?,fixtureId?,videoUrl,prototypeUrl,supplementalSources?}` → Submission. Fixture chính thức `a-final`. Yêu cầu trùng dùng lại biên nhận khi tệp, link và văn bản bổ sung trùng nhau. Video và prototype chưa có thông tin đáng tin vẫn được đánh cờ kiểm tra thủ công. |
| `GET /api/submissions/:id/file` | PDF raw, đội sở hữu hoặc vai được xem theo giai đoạn. |
| `GET /api/triage` | BTC → `[{submission,assessment:Assessment|null,status:'pending'|'running'|'done'|'error',error?:string}]`. |
| `POST /api/triage` | BTC `{submissionId,mode}` → Assessment, sau hạn. Dữ liệu mẫu cần đúng file và rubric fixture, với các nguồn gốc của fixture. Trích dẫn văn bản bổ sung ghi rõ nguồn do đội cung cấp. |
| `GET /api/queue` | Giám khảo → `[{submissionId,teamId,reviewed:boolean}]` thứ tự trung lập. |
| `GET /api/review/:id` | Giám khảo → `{submission,rubric,review:Review|null,evidence:[{criterionId,evidence:Citation[],gap}],unlocked:boolean,assessment:Assessment|null,warnings:string[]}`. `assessment` null đến sau ghi nhận định và mở chủ động. Evidence trước đó chỉ chứa trích đoạn và thiếu căn cứ trung tính. |
| `POST /api/review/:id/independent` | Giám khảo `{judgement}` → Review. Không gửi điểm AI. |
| `POST /api/review/:id/reveal` | Giám khảo `{}` → Assessment, sau khi ghi nhận định. |
| `POST /api/review/:id/final` | Giám khảo `{scores:Record<criterionId,number>,rationale}` → Review. Có thể chấm tay khi AI chưa có, phải ghi nhận định trước. |
| `GET /api/results` | BTC → Result. Đội → kết quả đội mình nếu đã công bố, `{publishedAt,row:ResultRow}` hoặc null. Giám khảo không truy cập. |
| `POST /api/results/draft` | BTC `{teamId,mode}` → `{feedback,mode,meta?}` từ điểm người chấm. |
| `POST /api/results/approve` | BTC `{teamId,feedback,acknowledgeFlags:boolean,topN?:number}` → ResultRow. |
| `POST /api/results/publish` | BTC `{topN,selectedTeamIds?:string[],tieReason?:string}` → Result. Chỉ cho chọn sát ngưỡng trong nhóm đồng điểm, ghi lý do. Không công bố khi thiếu điểm người chấm, phê duyệt hoặc xử lý cờ. Idempotent. |
| `GET /api/fixtures/:fixtureId` | Tải PDF mẫu được phép công khai. |
| `GET /api/health` | `{status:'ok'}`. |

### Điều kiện chấm và quyền

Đối với dữ liệu thực, mặc định cần hai giám khảo xác nhận mỗi bài. Chênh lệch ≥15 điểm trên 100 hoặc ≥2 ở bất kỳ tiêu chí nào cần BTC xem lại. Sát ngưỡng là chênh lệch ≤3 điểm quanh ngưỡng chọn. Cờ không loại đội tự động. Phiên 24 giờ và có thể xóa ngay bằng reset. Không gửi email hay ra ngoài. Tất cả dữ liệu upload phải là dữ liệu giả lập.

### Phân chia module

- `server/ai.mjs` xuất `runAi(task, input, {scope,mode,fixtureId})`, nhiệm vụ `rubric`, `draft`, `assessment`, `feedback`, trả `{...payload, mode, meta?}`. Input rubric `{text?,pages?}`, draft `{criteria,pages}`, assessment `{criteria,pages,supplementalSources?}`, feedback `{teamId,total,scores,notes}`. Assessment trả `items/flags`, tổng tính server. Chế độ sample kiểm tra fixture và nội dung tương ứng trước khi dùng. `isAiEnabled()`.
- `server/pdf.mjs` xuất `readPdf(file,{maxPages})` → `{name,base64,pages}`. `loadFixture(fixtureId)` → kết quả cùng kiểu. Lỗi có `status`, `code`, `message`.
- `mock-data.json` cấp `competition:{id,name,deadline}`, `teams:Team[]`, `criteria`, `fixtures:{id:{name,path,pages,kind,videoUrl?,prototypeUrl?,videoSeconds?}}`. Artifact PDF trong `fixtures/`, ngoài thư mục public, tải qua API.
