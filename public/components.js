import { apiOrigin, routeUrl } from './hosting.js';

export const roles = {
  organizer: 'Ban tổ chức',
  team: 'Thí sinh',
  judge: 'Giám khảo',
};

export const routes = [
  { path: '/radar', name: 'Radar cơ hội', role: 'team', icon: '◉', description: 'Khám phá các cuộc thi và lưu cơ hội bạn quan tâm.' },
  { path: '/rubric', name: 'Thiết lập rubric', role: 'organizer', icon: '▤', description: 'Đọc thể lệ, rà soát tiêu chí và công bố một phiên bản rubric dùng chung.' },
  { path: '/soat-bai', name: 'Soát bài', title: 'Soát bài trước khi nộp', role: 'team', icon: '✓', description: 'Đối chiếu memo nháp với rubric. Chỉ đội của bạn xem được bản nháp và phản hồi.' },
  { path: '/nop-bai', name: 'Nộp bài', title: 'Nộp bài chính thức', role: 'team', icon: '⇧', description: 'Chốt memo cuối, video và prototype trong một lần nộp có biên nhận.' },
  { path: '/so-loai', name: 'Bảng sơ loại', role: 'organizer', icon: '▥', description: 'Kiểm tra bài chính thức, chấm gợi ý theo rubric và rà soát các cờ cảnh báo.' },
  { path: '/giam-khao', name: 'Duyệt bài', title: 'Giám khảo duyệt bài', role: 'judge', icon: '◇', description: 'Đọc bằng chứng và lưu nhận định độc lập trước khi mở gợi ý AI.' },
  { path: '/ket-qua', name: 'Kết quả', title: 'Duyệt và công bố kết quả', role: 'organizer', icon: '⊙', description: 'Dùng điểm do giám khảo chốt để chọn đội và gửi phản hồi riêng trong demo.' },
];

export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const date = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short',
});
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
export const formattedDate = (value) => value && Number.isFinite(Date.parse(value)) ? `${date.format(new Date(value))} (GMT+7)` : '—';
export const formattedScore = (value) => Number.isFinite(value) ? number.format(value) : '—';

export function button(label, action, { tone = 'primary', disabled = false, value = '', compact = false } = {}) {
  return `<button type="button" class="btn ${tone}${compact ? ' compact' : ''}" data-action="${escape(action)}" data-value="${escape(value)}"${disabled ? ' disabled' : ''}>${escape(label)}</button>`;
}

export function submit(label, { tone = 'primary', value = '', disabled = false } = {}) {
  return `<button type="submit" class="btn ${tone}" name="mode" value="${escape(value)}"${disabled ? ' disabled' : ''}>${escape(label)}</button>`;
}

export function badge(content, tone = '') {
  return `<span class="badge ${tone}">${escape(content)}</span>`;
}

export function notice(content, tone = 'info') {
  return `<div class="notice ${tone}"${tone === 'error' ? ' role="alert"' : ''}><p>${escape(content)}</p></div>`;
}

export function empty(title, detail) {
  return `<div class="empty"><b>${escape(title)}</b>${escape(detail)}</div>`;
}

export function heading(title, detail = '', aside = '') {
  return `<div class="card-heading"><div><h2>${escape(title)}</h2>${detail ? `<p class="muted">${escape(detail)}</p>` : ''}</div>${aside}</div>`;
}

export function selectOption(value, text, current) {
  return `<option value="${escape(value)}"${value === current ? ' selected' : ''}>${escape(text)}</option>`;
}

export function fileInput(id, name, file) {
  return `<label class="dropzone" for="${id}" data-drop="${id}">
    <span class="file-icon" aria-hidden="true">+</span>
    <strong data-file-name="${id}">${escape(file?.name || name)}</strong>
    <span class="small muted">Chọn hoặc kéo thả PDF · tối đa 2 MiB</span>
    <input class="visually-hidden" type="file" id="${id}" name="file" accept="application/pdf,.pdf">
  </label>`;
}

export function aiActions(sampleLabel, { sample = true, liveAvailable = true } = {}) {
  return `<div class="actions">${submit('Chạy AI thật', { value: 'live', tone: liveAvailable ? 'primary' : 'secondary' })}${sample ? submit(sampleLabel, { tone: liveAvailable ? 'secondary' : 'primary', value: 'sample' }) : ''}</div>`;
}

export function aiStatus(session) {
  return session.aiEnabled ? '' : notice('AI thật chưa được cấu hình. Bạn có thể dùng kết quả mẫu ở những bài mẫu được hỗ trợ.', 'warn');
}

export function source(mode, meta) {
  if (!mode) return '';
  if (mode === 'sample') return badge('Dữ liệu mẫu', 'warn');
  const caption = [meta?.model, meta?.cached ? 'Đã lưu đệm' : '', Number.isFinite(meta?.durationMs) ? `${meta.durationMs} ms` : ''].filter(Boolean).join(' · ');
  return `<span class="badge good" title="${escape(caption)}">${meta?.cached ? 'AI thật · đã lưu đệm' : 'AI thật'}</span>`;
}

export function fixtureLink(id, label = 'Tải PDF mẫu') {
  return `<a href="${escape(apiOrigin)}/api/fixtures/${encodeURIComponent(id)}" class="small" download>${escape(label)}</a>`;
}

export function openPdf(href, label = 'Mở PDF') {
  if (apiOrigin) return button(label, 'download-pdf', { value: href, tone: 'secondary', compact: true });
  return `<a class="btn secondary compact" href="${escape(href)}" target="_blank" rel="noopener">${escape(label)}</a>`;
}

export const supplementalSourceLabels = {
  videoTranscript: 'Bản chép lời video',
  prototypeText: 'Mô tả prototype',
};

export const supplementalSourceLimit = 4000;

export function citations(values = [], target = '') {
  return values.map(({ page, source, quote }) => {
    const label = source ? supplementalSourceLabels[source] : `Trang ${page}`;
    const actionLabel = source ? `Xem nguồn ${label}` : `Đến đoạn trích trang ${page}`;
    const value = JSON.stringify({ target, key: source ?? page, quote });
    return `<div class="stack"><blockquote>${escape(quote)}</blockquote>${target ? button(actionLabel, 'citation', { tone: 'ghost', compact: true, value }) : badge(label)}</div>`;
  }).join('');
}

export function flags(values = []) {
  return values.length ? `<div class="actions">${values.map((flag) => badge(flag, 'warn')).join('')}</div>` : '<span class="muted">—</span>';
}

export function teamName(session, id) {
  return session.teams.find((team) => team.id === id)?.name || id || 'Đội';
}

export function criterionName(criteria, id) {
  return criteria.find((criterion) => criterion.id === id)?.name || id;
}

export function routeLink(path, label, tone = 'secondary') {
  return `<a class="btn ${tone}" href="${escape(routeUrl(path))}" data-route>${escape(label)}</a>`;
}

export function hero(session, route, title = route.title || route.name, description = route.description) {
  return `<header class="hero"><div><div class="hero-kicker">${escape(session.competitionName || 'HACK@HUSTLY 2026')}</div><h1>${escape(title)}</h1><p>${escape(description)}</p></div>
    <div class="hero-side"><span class="badge"><i class="phase-dot" aria-hidden="true"></i>${session.phase === 'closed' ? 'Đã đóng vòng nộp' : 'Đang nhận bài'}</span></div></header>`;
}

export function shell(session, route, content, alert, pending) {
  const steps = routes.map((step) => `<a class="nav-link" href="${routeUrl(step.path)}" data-route${step === route ? ' aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${step.icon}</span>${escape(step.name)}</a>`).join('');
  const controls = session ? `<div class="top-controls">
    <label class="visually-hidden" for="role-select">Vai demo</label><select id="role-select" data-select="role"${pending ? ' disabled' : ''}>${Object.entries(roles).map(([id, name]) => selectOption(id, name, session.actor.role)).join('')}</select>
    ${session.actor.role === 'team' ? `<label class="visually-hidden" for="team-select">Đội demo</label><select id="team-select" data-select="teamId"${pending ? ' disabled' : ''}>${session.teams.map(({ id, name }) => selectOption(id, name, session.actor.teamId)).join('')}</select>` : ''}
    ${session.actor.role === 'judge' ? `<label class="visually-hidden" for="judge-select">Giám khảo demo</label><select id="judge-select" data-select="judgeId"${pending ? ' disabled' : ''}>${selectOption('j1', 'Giám khảo 1', session.actor.judgeId)}${selectOption('j2', 'Giám khảo 2', session.actor.judgeId)}</select>` : ''}
    ${button('Chế độ demo', 'reset-dialog', { tone: 'secondary', compact: true, disabled: pending })}
  </div>` : '';
  const index = routes.indexOf(route);
  const back = index > 0 ? routeLink(routes[index - 1].path, `‹ ${routes[index - 1].name}`) : '<span></span>';
  const next = index < routes.length - 1 ? routeLink(routes[index + 1].path, `${routes[index + 1].name} ›`) : '';
  return `<div class="shell">
    <header class="site-header"><div class="header-inner"><a class="brand" data-route href="${routeUrl('/soat-bai')}"><span class="brand-mark" aria-hidden="true">H.</span><span>Hustly <em>Judge</em></span></a>${controls}</div>
      <nav class="side-nav" aria-label="Các bước cuộc thi">${steps}</nav></header>
    <div class="workspace"><div class="topbar"><div class="crumb"><span>HACK@HUSTLY 2026</span><span aria-hidden="true">/</span><strong>${escape(route.name)}</strong></div>
      <label class="mobile-nav"><span class="visually-hidden">Các bước cuộc thi</span><select data-select="route">${routes.map(({ path, name }) => selectOption(path, name, route.path)).join('')}</select></label></div>
    <main class="main" id="main-content" tabindex="-1" aria-busy="${Boolean(pending)}">
      ${session ? hero(session, route, route.path === '/ket-qua' && session.actor.role === 'team' ? 'Kết quả của đội' : undefined) : ''}
      ${alert ? `<div class="section" id="action-status">${notice(alert.text, alert.tone)}</div>` : ''}
      ${session?.notice && session.actor.role === 'team' ? `<div class="section">${notice(session.notice)}</div>` : ''}
      <div class="section">${content}</div>
      ${session ? `<footer class="workflow-footer" aria-label="Chuyển bước">${back}${next}</footer>` : ''}
    </main></div></div>
    <dialog class="dialog" id="reset-dialog" aria-labelledby="reset-title"><form method="dialog" class="stack">
      <div class="actions between"><h2 id="reset-title">Chế độ demo</h2><button class="btn ghost compact" value="cancel">Đóng</button></div>
      <p class="muted">Chọn chế độ sẽ đặt lại dữ liệu của phiên hiện tại.</p>
      ${button('Đi hết luồng từ đầu', 'reset', { value: 'guided' })}<p class="small muted">Vòng nộp mở, đội A sẵn sàng soát và nộp bài mới.</p>
      ${button('Xem dữ liệu sẵn sàng', 'reset', { value: 'ready', tone: 'secondary' })}<p class="small muted">Xem bốn đội và dữ liệu chấm mẫu sau hạn nộp.</p>
      ${button('Bắt đầu với dữ liệu trống', 'reset', { value: 'fresh', tone: 'secondary' })}<p class="small muted">Tự tạo rubric và tải tất cả bài thi.</p>
    </form></dialog>`;
}

function evidenceExcerpt(title, text, target, key) {
  return `<article class="memo-page" id="${escape(`${target}-${key}`)}" tabindex="-1"><h3>${escape(title)}</h3><div data-memo-body>${escape(text)}</div></article>`;
}

export function documentPages(pages = [], target) {
  return pages.map(({ page, text }) => evidenceExcerpt(`Trang ${page}`, text, target, page)).join('');
}

export function supplementalSources(sources, target) {
  const excerpts = Object.entries(supplementalSourceLabels).map(([key, title]) =>
    sources?.[key] ? evidenceExcerpt(title, sources[key], target, key) : '').join('');
  return excerpts ? `<details><summary>Văn bản bổ sung do đội cung cấp</summary><div class="stack"><p class="small muted">Link video và prototype vẫn cần kiểm tra thủ công.</p>${excerpts}</div></details>` : '';
}
