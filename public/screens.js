import {
  aiActions, aiStatus, badge, button, citations, criterionName, documentPages, empty, escape,
  fileInput, fixtureLink, flags, formattedDate, formattedScore, heading, notice, openPdf,
  roles, routeLink, selectOption, source, submit, supplementalSourceLabels, supplementalSourceLimit, supplementalSources, teamName,
} from './components.js';

export function canOpen(actor, route) {
  return route.path === '/radar' || actor.role === route.role || (route.path === '/ket-qua' && actor.role === 'team');
}

export function roleRequired(route) {
  return `<section class="card stack">${heading(`Mở với vai ${roles[route.role]}`)}<p class="muted">Đổi vai trong phiên demo để thực hiện bước này.</p><div class="actions">${button(`Đổi sang ${roles[route.role]}`, 'change-role', { value: route.role })}</div></section>`;
}

const uploadWarning = 'Chỉ tải dữ liệu giả lập. Không tải tài liệu riêng tư hoặc dữ liệu cá nhân.';

function rubricCriterion(criterion, index) {
  return `<article class="criterion">
    <div class="criterion-header">
      <label><span class="label">Tiêu chí ${index + 1}</span><input type="text" data-rubric-index="${index}" data-rubric-field="name" maxlength="100" value="${escape(criterion.name)}" required></label>
      <label><span class="label">Trọng số %</span><input type="number" data-rubric-index="${index}" data-rubric-field="weight" min="1" max="100" step="1" value="${escape(criterion.weight)}" required></label>
      ${button('Xóa', 'rubric-remove', { tone: 'ghost', value: index })}
    </div>
    <details class="section"><summary>Mô tả, các mức điểm và nguồn${criterion.inferred ? ' · Có nội dung suy ra' : ''}</summary>
      <label><span class="label">Mô tả tiêu chí</span><textarea maxlength="2000" data-rubric-index="${index}" data-rubric-field="description">${escape(criterion.description)}</textarea></label>
      <div class="criterion-levels">${[['1', 'Yếu'], ['3', 'Đạt'], ['5', 'Xuất sắc']].map(([level, name]) => `<label><span class="label">Mức ${level} · ${name}</span><textarea maxlength="1000" data-rubric-index="${index}" data-rubric-field="${level}" required>${escape(criterion.levels?.[level])}</textarea></label>`).join('')}</div>
      <div class="section">${criterion.source?.quote ? `<blockquote>${criterion.source.page ? `<strong>Trang ${escape(criterion.source.page)}</strong><br>` : ''}${escape(criterion.source.quote)}</blockquote>` : '<p class="small muted">Chưa có trích đoạn nguồn.</p>'}</div>
    </details>
  </article>`;
}

export function rubricScreen({ session, ui, files }) {
  const criteria = ui.criteria || session.rubric?.criteria || [];
  const total = criteria.reduce((sum, criterion) => sum + Number(criterion.weight || 0), 0);
  return `<div class="columns">
    <section class="card stack">
      ${heading('Tiêu chí và trọng số', session.rubric ? `Đã công bố phiên bản ${session.rubric.version} · ${formattedDate(session.rubric.publishedAt)}` : 'Chưa có phiên bản công khai.', '<span id="rubric-total" class="badge ' + (total === 100 ? 'good' : 'warn') + `">${total}% / 100%</span>`)}
      ${ui.rubricSource ? `<div class="actions">${source(ui.rubricSource.mode, ui.rubricSource.meta)}</div>` : ''}
      <form class="stack" data-form="rubric-publish">
        ${criteria.length ? criteria.map(rubricCriterion).join('') : empty('Chưa có tiêu chí', 'Dùng booklet mẫu, trích xuất AI thật hoặc thêm từng tiêu chí.')}
        <div class="actions between">${button('Thêm tiêu chí', 'rubric-add', { tone: 'secondary' })}${submit('Công bố rubric', { disabled: total !== 100 })}</div>
        <p class="small muted">Khi công bố, đội thi sẽ thấy thông báo. Bài đã nộp giữ phiên bản rubric lúc chốt.</p>
      </form>
    </section>
    <div class="stack"><section class="card stack">
      ${heading('Nguồn rubric', 'Dán thể lệ hoặc tải booklet PDF để AI đọc.')}
      <form class="stack" data-form="rubric-extract">
        <label><span class="label">Văn bản thể lệ</span><textarea id="rubric-text" name="text" maxlength="20000" placeholder="Dán tiêu chí, trọng số và mô tả mức điểm…">${escape(ui.rubricText)}</textarea></label>
        ${fileInput('rubric-file', 'Tải booklet PDF', files['rubric-file'])}
        <p class="small muted">${uploadWarning}</p>
        <label class="choice"><input type="checkbox" id="use-booklet"${ui.booklet ? ' checked' : ''}> Dùng booklet mẫu làm nguồn cho AI thật</label>
        <div>${fixtureLink('booklet', 'Tải booklet mẫu')}</div>
        ${aiActions('Dùng rubric mẫu', { liveAvailable: session.aiEnabled })}
      </form>
      ${aiStatus(session)}
    </section>
    <section class="card stack">${heading('Cách tính điểm')}
      <p>Giám khảo chấm từng tiêu chí theo thang 1–5. Điểm quy đổi bằng điểm tiêu chí nhân trọng số rồi chia 5.</p>
      <p class="small muted">Điểm cuối của đội là trung bình cộng điểm của hai giám khảo.</p>
    </section></div>
  </div>`;
}

const draftFixtures = [
  { id: 'a-draft', title: 'Bản đầu · thiếu số đo' },
  { id: 'a-revised', title: 'Bản sửa · bổ sung bảng đo' },
];

function draftSummary(draft, criteria, label, index) {
  const target = `draft-${index}`;
  return `<section class="stack"><div class="card-heading"><div><h3>${escape(label)}</h3><p class="small muted">${escape(draft.name)} · ${formattedDate(draft.at)}</p></div>${source(draft.mode, draft.meta)}</div>
    ${draft.issues?.length ? `<div class="stack"><h4>Lưu ý quy định</h4>${draft.issues.map((issue) => notice(issue, 'warn')).join('')}</div>` : ''}
    ${draft.items?.map((item) => `<article class="review-item stack"><h4>${escape(criterionName(criteria, item.criterionId))}</h4>
      ${citations(item.evidence, target)}
      ${item.gap ? `<p><strong>Thiếu căn cứ</strong> · ${escape(item.gap)}</p>` : ''}
      ${item.question ? `<p><strong>Câu hỏi phản biện</strong> · ${escape(item.question)}</p>` : ''}
      ${item.suggestion ? `<p><strong>Đề xuất cải thiện</strong> · ${escape(item.suggestion)}</p>` : ''}</article>`).join('') || ''}
    <details data-memo-panel><summary>Xem memo và số trang</summary><div class="stack">${documentPages(draft.pages, target)}<div class="actions">${openPdf(`/api/drafts/${encodeURIComponent(draft.id)}/file`, 'Mở PDF nháp')}</div></div></details>
  </section>`;
}

export function draftsScreen({ session, ui, files, data }) {
  const criteria = session.rubric?.criteria || [];
  const drafts = data || [];
  const selected = drafts.find((draft) => draft.id === ui.draftId) || drafts[0];
  const previous = drafts.find((draft) => draft.id === ui.compareId) || drafts.find((draft) => draft.id !== selected?.id);
  const showCompare = Boolean((ui.compare ?? session.phase === 'closed') && selected && previous && selected.id !== previous.id);
  return `<div class="columns">
    <div class="stack">
      <section class="card stack">
        ${heading('Chọn memo nháp', 'Tải lên bài giả lập hoặc thử hai phiên bản của cùng một memo.', badge(`Rubric ${session.rubric ? `v${session.rubric.version}` : 'chưa công bố'}`))}
        ${session.phase === 'closed' ? `<div class="notice info"><div><p>Vòng nộp mẫu đã kết thúc. Bạn vẫn có thể đọc phản hồi đã lưu.</p><div class="actions section">${button('Đi hết luồng từ đầu', 'reset', { value: 'guided' })}</div></div></div>` : ''}
        ${!criteria.length ? notice('BTC cần công bố rubric trước khi đội soát bài.', 'warn') : ''}
        ${session.phase === 'open' ? `<form class="stack" data-form="draft">
          ${fileInput('draft-file', 'Tải memo PDF', files['draft-file'])}
          <p class="small muted">Tối đa 1 trang. ${uploadWarning}</p>
          ${session.actor.teamId === 'a' ? `<div class="samples">${draftFixtures.map(({ id, title }) => `<div class="actions between"><button type="button" class="sample" data-action="draft-fixture" data-value="${id}" aria-pressed="${ui.draftFixture === id}"><span>${title}</span>${badge('PDF mẫu')}</button>${fixtureLink(id, 'Tải PDF')}</div>`).join('')}</div>` : ''}
          ${aiActions('Chạy soát bài mẫu', { sample: session.actor.teamId === 'a', liveAvailable: session.aiEnabled })}
        </form>
        ${aiStatus(session)}` : ''}
      </section>
      ${selected ? `<section class="card stack" id="draft-report" tabindex="-1">
        ${heading('Phản hồi soát bài', 'Bằng chứng, khoảng trống và câu hỏi theo từng tiêu chí.')}
        <div class="field-group"><label><span class="label">Phiên bản xem</span><select data-select="draftId">${drafts.map((draft) => selectOption(draft.id, `${draft.name} · ${formattedDate(draft.at)}`, selected.id)).join('')}</select></label>
        ${previous ? `<label class="choice"><input type="checkbox" id="compare-toggle"${showCompare ? ' checked' : ''}> So sánh hai bản</label>` : ''}</div>
        ${showCompare ? `<label><span class="label">So sánh với</span><select data-select="compareId">${drafts.filter((draft) => draft.id !== selected.id).map((draft) => selectOption(draft.id, `${draft.name} · ${formattedDate(draft.at)}`, previous.id)).join('')}</select></label>
          <div class="compare">${draftSummary(previous, criteria, 'Bản đối chiếu', 1)}${draftSummary(selected, criteria, 'Bản đang xem', 2)}</div>` : draftSummary(selected, criteria, 'Bản đang xem', 2)}
      </section>` : ''}
    </div>
    <div class="stack">
      <section class="card stack">${heading('Rubric cuộc thi', 'Rubric BTC công bố cho kỳ thi này.')}
        ${criteria.length ? `<ul class="list-clean">${criteria.map((criterion) => `<li><span>${escape(criterion.name)}</span>${badge(`${criterion.weight}%`)}</li>`).join('')}</ul>` : empty('Đang chờ rubric', 'Tiêu chí sẽ xuất hiện tại đây sau khi BTC công bố.')}
      </section>
      <section class="card stack">${heading('Quyền riêng tư của đội')}
        <p>Bản nháp và phản hồi chỉ hiện trong đội của bạn. Khi nộp chính thức, hãy chọn lại file cuối.</p>
        <div class="actions">${routeLink('/nop-bai', 'Đến bước nộp bài')}</div>
      </section>
    </div>
  </div>`;
}

function submissionSummary(submission) {
  return `<div class="stack">
    <div class="actions">${badge('Đã nhận bài', 'good')}${badge(`Rubric v${submission.rubricVersion}`)}</div>
    <div><span class="label">Mã biên nhận</span><strong class="mono">${escape(submission.receipt)}</strong><p class="muted small">Máy chủ nhận lúc ${formattedDate(submission.submittedAt)}</p></div>
    <p>${escape(submission.name)}</p>
    ${submission.flags?.length ? `<div class="stack"><h3>Cờ kiểm tra</h3>${flags(submission.flags)}</div>` : ''}
    <div class="actions">${openPdf(`/api/submissions/${encodeURIComponent(submission.id)}/file`, 'Mở memo đã nộp')}</div>
    ${supplementalSources(submission.supplementalSources, 'own-official')}
  </div>`;
}

export function submissionScreen({ session, ui, files, data }) {
  return `<div class="columns"><section class="card stack">
    ${heading('Bài nộp của đội', teamName(session, session.actor.teamId))}
    ${data ? submissionSummary(data) : empty('Chưa có bài nộp', 'Biên nhận xuất hiện sau khi xác nhận nộp.')}
    ${session.phase === 'closed' ? notice('Đã hết hạn nộp trong phiên này. Dùng Chế độ demo để mở một vòng mới.', 'warn') : ''}
    ${!session.rubric ? notice('BTC cần công bố rubric trước khi nhận bài.', 'warn') : ''}
    ${session.phase === 'open' && !data ? `<form class="stack" data-form="submission">
      ${fileInput('submission-file', 'Tải memo cuối', files['submission-file'])}
      <p class="small muted">Tối đa 1 trang. ${uploadWarning}</p>
      ${session.actor.teamId === 'a' ? `<div class="actions">${button(ui.finalFixture ? 'Đã chọn memo cuối mẫu' : 'Dùng bài nộp mẫu', 'submission-fixture', { tone: 'secondary' })}${fixtureLink('a-final')}</div>` : ''}
      <label><span class="label">Link video</span><input type="url" name="videoUrl" id="video-url" value="${escape(ui.videoUrl)}" placeholder="https://…" required></label>
      <label><span class="label">Link prototype</span><input type="url" name="prototypeUrl" id="prototype-url" value="${escape(ui.prototypeUrl)}" placeholder="https://…" required></label>
      <p class="small muted">Nhập link HTTPS. Thời lượng video tối đa 180 giây.</p>
      <details id="submission-sources"${ui.submissionSourcesOpen ? ' open' : ''}>
        <summary>Thêm văn bản minh họa (không bắt buộc)</summary>
        <div class="stack">
          <p class="small muted">Chỉ dán dữ liệu giả lập, tối đa 4.000 ký tự mỗi ô. Giám khảo có thể đọc phần này. Link video và prototype vẫn cần kiểm tra thủ công.</p>
          ${Object.entries(supplementalSourceLabels).map(([key, title]) => `<label><span class="label">${escape(title)}</span><textarea name="${key}" maxlength="${supplementalSourceLimit}" data-supplemental-source>\n${escape(ui[key])}</textarea></label>`).join('')}
        </div>
      </details>
      <div class="actions">${submit('Nộp bài chính thức')}</div>
    </form>` : ''}
  </section><section class="card stack">
    ${heading('Thông tin vòng nộp')}
    <ul class="list-clean"><li><span>Hạn nộp mô phỏng</span><strong>${formattedDate(session.deadline)}</strong></li><li><span>Phiên bản rubric</span>${badge(session.rubric ? `v${session.rubric.version}` : 'Chưa công bố')}</li></ul>
    <p>Memo cuối, video và prototype được lưu cùng biên nhận. Các mục chưa xác minh được sẽ chuyển sang kiểm tra thủ công.</p>
    ${data ? `<div class="actions">${routeLink('/so-loai', 'Đến bảng sơ loại', 'primary')}</div>` : ''}
  </section></div>`;
}

const triageStatus = { pending: 'Chưa chấm', running: 'Đang chấm', done: 'Đã có gợi ý', error: 'Lỗi xử lý' };

export function triageScreen({ session, ui, data }) {
  const submitted = data || [];
  const rows = session.teams.map((team) => ({ team, record: submitted.find(({ submission }) => submission?.teamId === team.id) }));
  const displayed = rows.filter(({ record }) => {
    if (ui.triageFilter === 'flagged') return Boolean(record?.submission.flags?.length || record?.assessment?.flags?.length);
    if (ui.triageFilter === 'pending') return Boolean(record && record.status !== 'done');
    if (ui.triageFilter === 'submitted') return Boolean(record);
    return true;
  });
  if (ui.triageSort === 'score') displayed.sort((a, b) => (b.record?.assessment?.total ?? -1) - (a.record?.assessment?.total ?? -1));
  const criteria = session.rubric?.criteria || [];
  return `<section class="card stack">
    ${heading('Bài chính thức', `${submitted.length} / ${session.teams.length} đội đã nộp`)}
    ${session.phase === 'open' ? `<div class="notice"><div><p>Để bắt đầu sơ loại, hãy đóng vòng nộp mô phỏng.</p><div class="section">${button('Đóng vòng nộp demo', 'close-round')}</div></div></div>` : ''}
    ${aiStatus(session)}
    <div class="actions between"><div class="actions">
      <label><span class="label">Lọc bài</span><select data-select="triageFilter">${[['all', 'Tất cả đội'], ['submitted', 'Đã nộp'], ['pending', 'Chưa có gợi ý'], ['flagged', 'Có cờ cảnh báo']].map(([key, text]) => selectOption(key, text, ui.triageFilter || 'all')).join('')}</select></label>
      <label><span class="label">Sắp xếp</span><select data-select="triageSort">${selectOption('team', 'Theo đội', ui.triageSort || 'team')}${selectOption('score', 'Điểm gợi ý cao trước', ui.triageSort)}</select></label></div>
      ${routeLink('/giam-khao', 'Hàng đợi giám khảo')}</div>
    ${displayed.length ? `<div class="table-wrap triage-table" tabindex="0" aria-label="Bảng bài chính thức"><table>
      <thead><tr><th scope="col">Đội</th><th scope="col">Trạng thái</th><th class="number" scope="col">Gợi ý / 100</th><th scope="col">Cờ và bài nộp</th><th scope="col">Tác vụ</th></tr></thead>
      <tbody>${displayed.map(({ team, record }) => {
        const assessment = record?.assessment;
        const submission = record?.submission;
        const id = submission?.id;
        return `<tr><th scope="row">${escape(team.name)}<span class="small muted"><br>${escape(team.project)}</span></th>
          <td data-label="Trạng thái">${badge(record ? triageStatus[record.status] || 'Chưa chấm' : 'Chưa nộp', record?.status === 'error' ? 'error' : '')}${assessment ? `<br>${source(assessment.mode, assessment.meta)}` : ''}${record?.error ? `<p class="small">${escape(record.error)}</p>` : ''}</td>
          <td class="number" data-label="Gợi ý / 100"><strong class="score">${formattedScore(assessment?.total)}</strong></td>
          <td data-label="Cờ và bài nộp">${flags([...new Set([...(submission?.flags || []), ...(assessment?.flags || [])])])}${submission ? `<p class="small muted">Rubric v${submission.rubricVersion}</p>${openPdf(`/api/submissions/${encodeURIComponent(id)}/file`)}` : ''}
          ${assessment?.items?.length ? `<details class="section"><summary>Điểm từng tiêu chí</summary><ul class="list-clean">${assessment.items.map((item) => `<li><span>${escape(criterionName(criteria, item.criterionId))}</span><strong>${formattedScore(item.score)} / 5</strong></li>`).join('')}</ul></details>` : ''}</td>
          <td data-label="Tác vụ">${id ? `<div class="stack">${button(record?.status === 'error' ? 'Thử lại AI thật' : 'Chạy AI thật', 'triage', { compact: true, value: `${id}|live`, disabled: session.phase !== 'closed' || record?.status === 'running' })}
            ${button('Chạy chấm mẫu', 'triage', { tone: 'secondary', compact: true, value: `${id}|sample`, disabled: session.phase !== 'closed' || record?.status === 'running' })}${session.phase === 'closed' ? routeLink(`/giam-khao?bai=${encodeURIComponent(id)}`, 'Mở ở vai giám khảo', 'ghost') : ''}</div>` : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>` : empty('Không có đội phù hợp', 'Đổi bộ lọc để xem các đội khác.')}
  </section>`;
}

export function judgeScreen({ session, ui, data }) {
  const queue = data?.queue || [];
  const detail = data?.detail;
  if (!detail) return `<section class="card stack">${heading('Hàng đợi giám khảo')}${empty('Chưa có bài để duyệt', 'Bài chính thức sẽ xuất hiện tại đây sau khi vòng nộp đóng.')}</section>`;
  const { submission, rubric, review, assessment, warnings } = detail;
  const id = submission.id;
  const target = 'official-page';
  const criteria = rubric.criteria;
  const evidence = detail.evidence || [];
  const scores = ui.scores || review?.scores || {};
  const history = review?.history || [];
  return `<div class="stack">
    <section class="card actions between"><div><h2>Hàng đợi giám khảo</h2><p class="small muted">Theo thứ tự trung lập</p></div>
      <label><span class="label">Bài cần duyệt</span><select data-select="reviewId">${queue.map((entry) => selectOption(entry.submissionId, `${teamName(session, entry.teamId)}${entry.reviewed ? ' · Đã nhận định' : ''}`, id)).join('')}</select></label></section>
    ${warnings?.length ? notice(warnings.join(' · '), 'warn') : ''}
    <div class="columns equal">
      <section class="card stack">${heading(teamName(session, submission.teamId), `Bản chốt · ${submission.name}`, badge(`Rubric v${submission.rubricVersion}`))}
        <div class="actions">${openPdf(`/api/submissions/${encodeURIComponent(id)}/file#page=1`, 'Mở memo PDF')}</div>
        ${documentPages(submission.pages, target)}
        ${supplementalSources(submission.supplementalSources, target)}
        ${submission.flags?.length ? `<div><h3>Kiểm tra bài nộp</h3>${flags(submission.flags)}</div>` : ''}
      </section>
      <div class="stack">
        <section class="card stack">${heading('Bằng chứng theo tiêu chí')}
          ${criteria.map((criterion) => {
            const row = evidence.find((item) => item.criterionId === criterion.id);
            return `<article class="review-item stack"><div class="actions between"><h3>${escape(criterion.name)}</h3>${badge(`${criterion.weight}%`)}</div>${citations(row?.evidence, target)}${row?.gap ? `<p><strong>Thiếu căn cứ</strong> · ${escape(row.gap)}</p>` : !row?.evidence?.length ? '<p class="muted small">Chưa có trích đoạn để đối chiếu.</p>' : ''}</article>`;
          }).join('')}
        </section>
        <section class="card stack">${heading('Nhận định độc lập', 'Lưu nhận định của bạn để có thể mở gợi ý AI.')}
          ${review?.judgement ? `${review.simulated ? badge('Nhận định mẫu', 'warn') : ''}<blockquote>${escape(review.judgement)}</blockquote><p class="small muted">Đã lưu ${formattedDate(review.savedAt)}</p>` : ''}
          ${!review?.judgement || review.simulated ? `<form class="stack" data-form="independent"><label><span class="label">Nhận định của giám khảo</span><textarea name="judgement" id="judgement" required maxlength="4000" placeholder="Ghi căn cứ và quan sát của bạn…">${escape(ui.judgement)}</textarea></label><div class="actions">${submit('Lưu nhận định độc lập')}</div></form>` : ''}
          ${review?.judgement && !review.simulated && !assessment ? `<div class="actions">${button('Mở gợi ý AI', 'reveal', { value: id, tone: 'secondary' })}</div>` : ''}
        </section>
        ${assessment ? `<section class="card stack">${heading('Điểm gợi ý của AI', `Tổng quy đổi ${formattedScore(assessment.total)} / 100`, source(assessment.mode, assessment.meta))}
          ${assessment.items.map((item) => `<div class="review-item"><div class="actions between"><strong>${escape(criterionName(criteria, item.criterionId))}</strong>${badge(`${formattedScore(item.score)} / 5`, 'good')}</div><p>${escape(item.reason)}</p></div>`).join('')}
        </section>` : ''}
        ${review?.judgement && !review.simulated ? `<section class="card stack">${heading('Điểm cuối của bạn', 'Chọn điểm 1–5 cho tất cả tiêu chí và lưu lý do.')}
          <form class="stack" data-form="final-review">
            ${criteria.map((criterion) => `<label class="actions between"><span>${escape(criterion.name)} · ${criterion.weight}%</span><select style="max-width: 120px" name="score-${escape(criterion.id)}" data-score="${escape(criterion.id)}" aria-label="Điểm ${escape(criterion.name)}" required>${selectOption('', 'Chọn điểm', String(scores[criterion.id] || ''))}${[1, 2, 3, 4, 5].map((rating) => selectOption(String(rating), `${rating} / 5`, String(scores[criterion.id] || ''))).join('')}</select></label>`).join('')}
            <label><span class="label">Giải trình điểm</span><textarea name="rationale" id="rationale" maxlength="4000" required>${escape(ui.rationale ?? review.rationale)}</textarea></label>
            <div class="actions">${submit('Lưu điểm cuối')}${review.scores ? badge('Đã xác nhận', 'good') : ''}</div>
          </form>
          ${history.length ? `<details><summary>Lịch sử thay đổi (${history.length})</summary><ul class="list-clean">${history.map((entry) => `<li><div><strong>${formattedDate(entry.savedAt)}</strong><p>${escape(entry.rationale)}</p><p class="small muted">${Object.entries(entry.scores || {}).map(([key, value]) => `${escape(criterionName(criteria, key))} ${value}/5`).join(' · ')}</p></div></li>`).join('')}</ul></details>` : ''}
        </section>` : ''}
      </div>
    </div>
  </div>`;
}

function tieGroup(rows, top) {
  const rated = rows.filter((row) => Number.isFinite(row.total)).sort((a, b) => b.total - a.total);
  const threshold = rated[top - 1]?.total;
  if (!Number.isFinite(threshold) || rated[top]?.total !== threshold) return null;
  return { fixed: rated.filter((row) => row.total > threshold), tied: rated.filter((row) => row.total === threshold) };
}

function cutoffRows(rows, top) {
  const ranked = rows.filter((row) => Number.isFinite(row.total)).sort((a, b) => b.total - a.total);
  const above = ranked[top - 1]?.total;
  const below = ranked[top]?.total;
  const closeCutoff = Number.isFinite(above) && Number.isFinite(below) && above - below <= 3;
  return rows.map((row) => {
    const nearCutoff = closeCutoff && Number.isFinite(row.total) && row.total >= below && row.total <= above;
    const hadCutoff = row.flags?.includes('Sát ngưỡng chọn đội');
    const otherFlags = row.flags?.filter((flag) => flag !== 'Sát ngưỡng chọn đội') || [];
    return { ...row, newCutoff: nearCutoff && !hadCutoff, flags: nearCutoff ? [...otherFlags, 'Sát ngưỡng chọn đội'] : otherFlags };
  });
}

function isApproved(row, edit) {
  return Number.isFinite(row.total) && row.approved &&
    (edit?.text === undefined || edit.text.trim() === row.feedback) &&
    (!row.flags?.length || (edit?.ack !== false && (edit?.ackApproved || !row.newCutoff)));
}

export function resultProgress(data, ui) {
  const top = Number(ui.topN ?? data?.topN ?? 1);
  const rows = data?.publishedAt ? (data.rows || []) : cutoffRows(data?.rows || [], top);
  const approvedTeamIds = rows.filter((row) => isApproved(row, ui.feedback?.[row.teamId])).map((row) => row.teamId);
  const reviewed = approvedTeamIds.length;
  return { top, rows, reviewed, approvedTeamIds, complete: rows.length > 0 && reviewed === rows.length };
}

function teamResults(session, data) {
  return `<section class="card stack">${heading(teamName(session, session.actor.teamId), 'Hộp kết quả riêng của đội')}
    ${data?.row ? `<div class="actions">${badge(data.row.selected ? 'Được chọn vào vòng tiếp theo' : 'Đã nhận kết quả', 'good')}${badge(`${formattedScore(data.row.total)} / 100`)}</div><blockquote>${escape(data.row.feedback)}</blockquote><p class="small muted">Công bố ${formattedDate(data.publishedAt)}</p>` : empty('Chưa có kết quả công bố', 'Nhận xét riêng của đội sẽ xuất hiện sau khi BTC duyệt và công bố.')}
  </section>`;
}

export function resultScreen({ session, ui, data, pending }) {
  if (session.actor.role === 'team') return teamResults(session, data);
  const published = data?.publishedAt;
  const { top, rows, reviewed, complete } = resultProgress(data, ui);
  const publishDisabled = pending || !complete;
  const tie = tieGroup(rows, top);
  return `<div class="columns">
    <section class="card stack">${heading('Duyệt nhận xét theo đội', 'Điểm hiển thị do giám khảo xác nhận.')}
      ${rows.length ? rows.map((row) => {
        const teamId = row.teamId;
        const edit = ui.feedback?.[teamId];
        const locked = !Number.isFinite(row.total) || published;
        return `<article class="review-item stack"><div class="actions between"><div><h3>${escape(teamName(session, teamId))}</h3><p class="small muted">${row.reviewCount} / 2 giám khảo xác nhận</p></div>${badge(`${formattedScore(row.total)} / 100`, Number.isFinite(row.total) ? 'good' : '')}</div>
          ${row.flags?.length ? flags(row.flags) : ''}
          ${published ? `<div class="actions">${badge(row.selected ? 'Được chọn' : 'Đã gửi phản hồi', 'good')}</div>` : ''}
          ${locked ? row.feedback ? `<blockquote>${escape(row.feedback)}</blockquote>` : '<p class="small muted">Chờ đủ điểm do giám khảo xác nhận.</p>' : `<div class="stack">
            <div class="actions">${button('Soạn bằng AI thật', 'feedback-ai', { value: `${teamId}|live`, tone: 'secondary', compact: true })}${button('Dùng nhận xét mẫu', 'feedback-ai', { value: `${teamId}|sample`, tone: 'secondary', compact: true })}${source(edit?.mode, edit?.meta)}</div>
            <form class="stack" data-form="feedback" data-team="${escape(teamId)}">
              <label><span class="label">Nhận xét gửi đội</span><textarea name="feedback" data-feedback="${escape(teamId)}" required maxlength="4000" placeholder="Nhận xét sẽ xuất hiện riêng cho đội…">${escape(edit?.text ?? row.feedback)}</textarea></label>
              ${row.flags?.length ? `<label class="choice"><input type="checkbox" name="acknowledgeFlags" data-ack="${escape(teamId)}"${(edit?.ack ?? (row.approved && !row.newCutoff)) ? ' checked' : ''}> Đã rà soát các cờ cảnh báo</label>` : ''}
              <div class="actions">${button('Xem trước', 'preview-feedback', { value: teamId, tone: 'secondary', compact: true })}${submit('Duyệt nhận xét')}<span data-feedback-state="${escape(teamId)}">${isApproved(row, edit) ? badge('Đã duyệt', 'good') : ''}</span></div>
            </form>
          </div>`}
        </article>`;
      }).join('') : empty('Chưa có bài đủ điểm', 'Giám khảo có thể duyệt bài sau khi vòng nộp đóng.')}
      ${aiStatus(session)}
    </section>
    <section class="card stack">${heading('Chọn đội và công bố')}<p class="muted" id="result-progress">${reviewed} / ${rows.length} nhận xét đã duyệt</p>
      ${published ? notice(`Kết quả được công bố ${formattedDate(published)}.`, 'success') : `<form class="stack" data-form="publish-results">
        <label><span class="label">Số đội được chọn (top N)</span><select id="top-n" name="topN" required>${Array.from({ length: rows.length }, (_, index) => selectOption(String(index + 1), String(index + 1), String(top))).join('') || selectOption('', 'Chưa có đội', '')}</select></label>
        ${tie ? `<div class="stack">${notice('Có đội đồng điểm tại ngưỡng. Chọn đội trong nhóm đồng điểm và ghi lý do.', 'warn')}
          ${tie.fixed.map((row) => `<input type="hidden" name="selectedTeamIds" value="${escape(row.teamId)}">`).join('')}
          ${tie.tied.map((row) => `<label class="choice"><input type="checkbox" name="selectedTeamIds" value="${escape(row.teamId)}"${ui.tiedIds?.includes(row.teamId) ? ' checked' : ''}>${escape(teamName(session, row.teamId))} · ${formattedScore(row.total)}</label>`).join('')}
          <label><span class="label">Lý do phân định đồng điểm</span><textarea id="tie-reason" name="tieReason" required maxlength="1500">${escape(ui.tieReason)}</textarea></label></div>` : ''}
        <p class="muted">Mỗi đội chỉ nhận kết quả và nhận xét của mình trong hộp kết quả.</p>
        <label class="choice"><input type="checkbox" name="confirmPublish" required${publishDisabled ? ' disabled' : ''}> Tôi xác nhận công bố kết quả</label>
        <div class="actions">${submit('Công bố kết quả', { disabled: publishDisabled })}</div>
      </form>`}
      <div class="actions">${button('Xem hộp kết quả đội', 'change-role', { value: 'team', tone: 'secondary' })}</div>
    </section>
  </div>`;
}
