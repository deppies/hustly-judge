import { radarScreen, setupRadar } from './radar.js';
import { badge, button, empty, escape, routes, shell, supplementalSourceLabels, teamName } from './components.js';
import { canOpen, draftsScreen, judgeScreen, resultProgress, resultScreen, roleRequired, rubricScreen, submissionScreen, triageScreen } from './screens.js';
import { apiOrigin, routePath, routeUrl } from './hosting.js';

const root = document.querySelector('#app');
const announcer = document.querySelector('#announce');
const screens = {
  '/radar': radarScreen,
  '/rubric': rubricScreen,
  '/soat-bai': draftsScreen,
  '/nop-bai': submissionScreen,
  '/so-loai': triageScreen,
  '/giam-khao': judgeScreen,
  '/ket-qua': resultScreen,
};
const readRoutes = {
  '/radar': '/api/radar',
  '/soat-bai': '/api/drafts',
  '/nop-bai': '/api/submission',
  '/so-loai': '/api/triage',
  '/ket-qua': '/api/results',
};
const maxFileBytes = 2 * 1024 * 1024;
const sessionStorageKey = `hustly-judge-session:${apiOrigin}`;
const state = { session: null, route: currentRoute(), data: null, ui: {}, files: {}, pending: false, alert: null };
let queuedNavigation;
let queuedPop = false;

function currentRoute() {
  return routes.find(({ path }) => path === routePath(location.pathname)) || routes.find(({ path }) => path === '/soat-bai');
}

function show(message, tone = 'success') {
  state.alert = { text: message, tone };
  announcer.textContent = message;
}

async function apiRequest(path, body, accept = 'application/json') {
  const options = { headers: { Accept: accept }, credentials: apiOrigin ? 'omit' : 'same-origin', cache: 'no-store' };
  if (apiOrigin) {
    const session = sessionStorage.getItem(sessionStorageKey);
    if (session) options.headers.Authorization = `Bearer ${session}`;
  }
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${apiOrigin}${path}`, options);
  } catch {
    throw new Error('Không kết nối được máy chủ. Vui lòng thử lại.');
  }
  const session = response.headers.get('X-Judge-Session');
  if (apiOrigin && /^[0-9a-f]{64}$/.test(session ?? '')) sessionStorage.setItem(sessionStorageKey, session);
  return response;
}

async function api(path, body) {
  const response = await apiRequest(path, body);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || !Object.hasOwn(result, 'data')) {
    throw new Error(result?.error?.message || `Không thể hoàn tất thao tác (${response.status}).`);
  }
  return result.data;
}

async function downloadPdf(path) {
  const response = await apiRequest(path, undefined, 'application/pdf');
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error?.message || 'Không tải được PDF. Hãy thử lại.');
  }
  const filename = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('Content-Disposition') || '')?.[1];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename ? decodeURIComponent(filename) : 'memo.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1_000);
}

let enteredRoute = null;
let enterUntil = 0;

function render() {
  const { session, route, data } = state;
  document.title = `${route.title || route.name} · Hustly Judge`;
  let content;
  if (!session) {
    content = `<section class="card stack">${empty('Không tải được phiên demo', 'Thử kết nối lại để mở không gian cuộc thi.')}
      <div class="actions">${button('Tải lại phiên', 'reload', { tone: 'secondary' })}</div></section>`;
  } else if (!canOpen(session.actor, route)) {
    content = roleRequired(route);
  } else if (data?.loadError) {
    content = `<section class="card stack">${empty('Không tải được dữ liệu', data.loadError)}<div class="actions">${button('Thử lại', 'reload', { tone: 'secondary' })}</div></section>`;
  } else {
    content = screens[route.path](state);
  }
  root.innerHTML = shell(session, route, content, state.alert, state.pending);
  if (route !== enteredRoute) {
    enteredRoute = route;
    enterUntil = performance.now() + 450;
  }
  if (performance.now() < enterUntil) root.querySelector('main')?.classList.add('route-enter');
}

function setBusy(active) {
  state.pending = active;
  root.querySelector('main')?.setAttribute('aria-busy', String(active));
  if (active) {
    const status = root.querySelector('#action-status') || document.createElement('div');
    status.className = 'section';
    status.id = 'action-status';
    status.innerHTML = '<div class="notice info" role="status"><p>Đang xử lý…</p></div>';
    const hero = root.querySelector('.hero');
    if (hero && !status.isConnected) hero.after(status);
    root.querySelectorAll('button:not(:disabled), select:not(:disabled)').forEach((control) => { control.disabled = true; });
    const confirmation = root.querySelector('[data-form="publish-results"] input[name="confirmPublish"]');
    if (confirmation) confirmation.disabled = true;
    announcer.textContent = 'Đang xử lý…';
  }
}

async function execute(operation, { moveFocus = false } = {}) {
  if (state.pending) return;
  state.alert = null;
  setBusy(true);
  try {
    await operation();
  } catch (error) {
    show(error.message || 'Có lỗi khi thực hiện. Vui lòng thử lại.', 'error');
  } finally {
    setBusy(false);
    render();
    if (state.focusAfter) {
      const target = document.getElementById(state.focusAfter);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
      delete state.focusAfter;
    } else if (moveFocus) {
      const main = root.querySelector('#main-content');
      main.focus();
      window.scrollTo(0, 0);
    } else if (state.alert) {
      const status = root.querySelector('#action-status');
      status?.setAttribute('tabindex', '-1');
      status?.focus({ preventScroll: true });
      status?.scrollIntoView({ block: 'nearest' });
    }
    if (queuedPop) {
      queuedPop = false;
      queuedNavigation = undefined;
      onPop();
    } else if (queuedNavigation) {
      const destination = queuedNavigation;
      queuedNavigation = undefined;
      requestNavigation(destination);
    }
  }
}

async function readCurrent() {
  state.data = null;
  if (!canOpen(state.session.actor, state.route)) return;
  const path = state.route.path;
  try {
    if (path === '/giam-khao') {
      const queue = await api('/api/queue');
      const requested = new URLSearchParams(location.search).get('bai');
      const id = queue.find((entry) => entry.submissionId === requested)?.submissionId || queue[0]?.submissionId;
      state.data = { queue, detail: id ? await api(`/api/review/${encodeURIComponent(id)}`) : null };
    } else if (readRoutes[path]) {
      state.data = await api(readRoutes[path]);
    }
  } catch (error) {
    state.data = { loadError: error.message };
  }
}

async function reload() {
  state.session = await api('/api/session');
  await readCurrent();
}

function clearInputs() {
  state.ui = {};
  state.files = {};
}

async function navigate(destination, { chooseRole = true, method = 'pushState' } = {}) {
  const url = new URL(destination, location.origin);
  const target = routes.find(({ path }) => path === routePath(url.pathname)) || routes.find(({ path }) => path === '/soat-bai');
  const actor = state.session?.actor;
  if (chooseRole && actor && !canOpen(actor, target)) {
    state.session.actor = await api('/api/actor', { role: target.role });
  }
  if (state.route !== target) clearInputs();
  state.route = target;
  const href = routeUrl(`${target.path}${url.search}`);
  if (`${location.pathname}${location.search}` !== href) {
    history[method](null, '', href);
  }
  await reload();
}

function requestNavigation(destination) {
  if (state.pending) {
    queuedNavigation = destination;
    return;
  }
  void execute(() => navigate(destination), { moveFocus: true });
}

async function changeActor(update) {
  const actor = await api('/api/actor', { role: state.session.actor.role, ...update });
  clearInputs();
  if (!canOpen(actor, state.route)) {
    await navigate(routes.find((route) => route.role === actor.role).path, { chooseRole: false });
  } else {
    await reload();
  }
}

function rubricCriteria() {
  state.ui.criteria ??= structuredClone(state.session.rubric?.criteria || []);
  return state.ui.criteria;
}

async function encodeFile(id) {
  const file = state.files[id];
  if (!file) throw new Error('Hãy chọn file PDF hoặc bài mẫu trước khi tiếp tục.');
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < buffer.length; offset += 8192) {
    binary += String.fromCharCode(...buffer.subarray(offset, offset + 8192));
  }
  return { name: file.name, base64: btoa(binary) };
}

function validateUrl(value, label) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`${label} phải là một liên kết HTTPS hợp lệ.`); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error(`${label} phải là một liên kết HTTPS hợp lệ.`);
  return parsed.href;
}

function handleFile(id, file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf')) {
    show('Chọn đúng định dạng PDF.', 'error');
  } else if (!file.size || file.size > maxFileBytes) {
    show('File PDF phải có nội dung và không vượt quá 2 MiB.', 'error');
  } else {
    state.files[id] = file;
    if (id === 'draft-file') delete state.ui.draftFixture;
    if (id === 'submission-file') delete state.ui.finalFixture;
    if (id === 'rubric-file') state.ui.booklet = false;
    show(`Đã chọn ${file.name}.`);
  }
  render();
  document.querySelector(`#${id}`)?.focus();
}

async function extract(mode) {
  let input = { mode };
  if (mode === 'sample' || state.ui.booklet) {
    input.fixtureId = 'booklet';
  } else if (state.files['rubric-file'] && state.ui.rubricText?.trim()) {
    throw new Error('Mỗi lần trích xuất chỉ dùng một nguồn: văn bản hoặc PDF.');
  } else if (state.files['rubric-file']) {
    input.file = await encodeFile('rubric-file');
  } else if (state.ui.rubricText?.trim()) {
    input.text = state.ui.rubricText.trim();
  } else {
    throw new Error('Dán thể lệ, tải booklet hoặc chọn booklet mẫu trước khi chạy.');
  }
  const extraction = await api('/api/rubric/extract', input);
  state.ui.criteria = extraction.criteria;
  state.ui.rubricSource = extraction;
  show('Đã nạp tiêu chí. Rà soát trọng số và nguồn trước khi công bố.');
}

async function draft(mode) {
  if (mode === 'sample' && state.files['draft-file']) throw new Error('Kết quả mẫu chỉ dùng cho PDF mẫu. Chọn một bản mẫu hoặc chạy AI thật cho file đã tải.');
  const fixtureId = state.ui.draftFixture || (mode === 'sample' ? 'a-draft' : undefined);
  const input = fixtureId ? { mode, fixtureId } : { mode, file: await encodeFile('draft-file') };
  const report = await api('/api/drafts', input);
  await readCurrent();
  state.ui.draftId = report.id;
  if (fixtureId) state.ui.draftFixture = fixtureId;
  if (state.data?.length > 1) state.ui.compare = true;
  state.focusAfter = 'draft-report';
  show('Đã lưu phản hồi soát bài cho đội của bạn.');
}

async function submitOfficial(form) {
  const videoUrl = validateUrl(form.get('videoUrl'), 'Link video');
  const prototypeUrl = validateUrl(form.get('prototypeUrl'), 'Link prototype');
  const source = state.ui.finalFixture ? { fixtureId: 'a-final' } : { file: await encodeFile('submission-file') };
  const supplementalSources = Object.fromEntries(Object.keys(supplementalSourceLabels)
    .map((key) => [key, String(form.get(key) || '').trim()])
    .filter(([, value]) => value));
  const supplemental = Object.keys(supplementalSources).length ? { supplementalSources } : {};
  await api('/api/submission', { ...source, videoUrl, prototypeUrl, ...supplemental });
  await readCurrent();
  state.files = {};
  show('Đã nhận bài chính thức. Biên nhận có trong trang này.');
}

function reviewPath(operation) {
  return `/api/review/${encodeURIComponent(state.data.detail.submission.id)}/${operation}`;
}

function feedbackFor(teamId) {
  state.ui.feedback ??= {};
  return state.ui.feedback[teamId] ??= {};
}

function updateResultControls() {
  if (state.pending) return;
  const { rows, reviewed, approvedTeamIds, complete } = resultProgress(state.data, state.ui);
  const progress = root.querySelector('#result-progress');
  if (progress) progress.textContent = `${reviewed} / ${rows.length} nhận xét đã duyệt`;
  const publish = root.querySelector('[data-form="publish-results"]');
  if (publish) {
    const confirmation = publish.elements.confirmPublish;
    confirmation.disabled = !complete;
    if (!complete) confirmation.checked = false;
    publish.querySelector('button[type="submit"]').disabled = !complete;
  }
  for (const marker of root.querySelectorAll('[data-feedback-state]')) {
    const row = rows.find(({ teamId }) => teamId === marker.dataset.feedbackState);
    const edit = state.ui.feedback?.[row.teamId];
    const unsaved = edit?.text !== undefined && edit.text.trim() !== row.feedback;
    marker.innerHTML = unsaved ? badge('Có thay đổi chưa duyệt', 'warn') : approvedTeamIds.includes(row.teamId) ? badge('Đã duyệt', 'good') : '';
  }
}

const formActions = {
  'rubric-extract': (_data, mode) => extract(mode),
  'rubric-publish': async () => {
    const criteria = rubricCriteria();
    if (criteria.reduce((sum, criterion) => sum + Number(criterion.weight), 0) !== 100) throw new Error('Tổng trọng số phải bằng 100%.');
    const rubric = await api('/api/rubric/publish', { criteria });
    await reload();
    delete state.ui.criteria;
    delete state.ui.rubricSource;
    show(`Đã công bố rubric v${rubric.version}.`);
  },
  draft: (_data, mode) => draft(mode),
  submission: submitOfficial,
  independent: async (form) => {
    await api(reviewPath('independent'), { judgement: form.get('judgement').trim() });
    await readCurrent();
    show('Đã lưu nhận định độc lập. Bạn có thể mở gợi ý AI khi sẵn sàng.');
  },
  'final-review': async (form) => {
    const entries = [...form.entries()].filter(([key]) => key.startsWith('score-'));
    const scores = Object.fromEntries(entries.map(([key, value]) => [key.slice(6), Number(value)]));
    await api(reviewPath('final'), { scores, rationale: form.get('rationale').trim() });
    await readCurrent();
    delete state.ui.scores;
    delete state.ui.rationale;
    show('Đã lưu điểm cuối và giải trình.');
  },
  feedback: async (form, _mode, teamId) => {
    const acknowledgeFlags = form.has('acknowledgeFlags');
    const topN = Number(state.ui.topN ?? state.data.topN);
    await api('/api/results/approve', { teamId, feedback: form.get('feedback').trim(), acknowledgeFlags, topN });
    feedbackFor(teamId).ackApproved = acknowledgeFlags;
    await readCurrent();
    show(`Đã duyệt nhận xét cho ${teamName(state.session, teamId)}.`);
  },
  'publish-results': async (form) => {
    if (!resultProgress(state.data, state.ui).complete) throw new Error('Hãy duyệt các thay đổi và cờ cảnh báo trước khi công bố.');
    const selectedTeamIds = form.getAll('selectedTeamIds');
    await api('/api/results/publish', {
      topN: Number(form.get('topN')),
      ...(selectedTeamIds.length ? { selectedTeamIds, tieReason: String(form.get('tieReason') || '').trim() } : {}),
    });
    await readCurrent();
    show('Đã công bố vào hộp kết quả riêng của các đội.');
  },
};

function setDraftFixture(id) {
  state.ui.draftFixture = id;
  delete state.files['draft-file'];
  state.alert = null;
  render();
  root.querySelector(`[data-action="draft-fixture"][data-value="${id}"]`)?.focus();
}

function jumpToCitation(value) {
  const { target, key, quote } = JSON.parse(value);
  const article = document.getElementById(`${target}-${key}`);
  if (!article) return;
  article.closest('details')?.setAttribute('open', '');
  const previous = root.querySelector('.memo-page.highlight');
  if (previous) {
    previous.classList.remove('highlight');
    const previousBody = previous.querySelector('[data-memo-body]');
    previousBody.textContent = previousBody.textContent;
  }
  const body = article.querySelector('[data-memo-body]');
  let text = body.textContent;
  let index = text.indexOf(quote);
  let excerpt = quote;
  if (index < 0 && quote.trim()) {
    text = text.normalize('NFC');
    const pattern = quote.normalize('NFC').trim().split(/\s+/)
      .map((word) => word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')).join('\\s+');
    const match = new RegExp(pattern).exec(text);
    index = match?.index ?? -1;
    excerpt = match?.[0];
  }
  let mark;
  if (index >= 0 && excerpt) {
    mark = document.createElement('mark');
    mark.textContent = excerpt;
    body.replaceChildren(text.slice(0, index), mark, text.slice(index + excerpt.length));
  }
  article.classList.add('highlight');
  article.focus({ preventScroll: true });
  (mark || article).scrollIntoView({ block: 'center' });
}

function previewFeedback(teamId) {
  const row = state.data.rows.find((entry) => entry.teamId === teamId);
  const feedback = state.ui.feedback?.[teamId]?.text ?? row.feedback;
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.setAttribute('aria-label', 'Xem trước nhận xét');
  dialog.innerHTML = `<form method="dialog" class="stack"><h2>Xem trước · ${escape(teamName(state.session, teamId))}</h2>${badge('Chưa gửi')}<blockquote>${escape(feedback || 'Chưa có nhận xét.')}</blockquote><div class="actions end"><button class="btn secondary" value="close">Đóng</button></div></form>`;
  root.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

const localActions = {
  'reset-dialog': () => document.querySelector('#reset-dialog').showModal(),
  'rubric-add': () => {
    rubricCriteria().push({ id: `criterion-${crypto.randomUUID()}`, name: '', weight: 0, description: '', levels: { 1: '', 3: '', 5: '' }, inferred: false });
    render();
    [...root.querySelectorAll('[data-rubric-field="name"]')].at(-1)?.focus();
  },
  'rubric-remove': (index) => {
    rubricCriteria().splice(Number(index), 1);
    render();
    root.querySelector('[data-action="rubric-add"]')?.focus();
  },
  'draft-fixture': setDraftFixture,
  'submission-fixture': () => {
    state.ui.finalFixture = true;
    state.ui.videoUrl = 'https://example.com/demo/a/video';
    state.ui.prototypeUrl = 'https://example.com/demo/a/prototype';
    delete state.files['submission-file'];
    render();
    root.querySelector('[data-action="submission-fixture"]')?.focus();
  },
  citation: jumpToCitation,
  'preview-feedback': previewFeedback,
};

const remoteActions = {
  'download-pdf': downloadPdf,
  reload,
  'change-role': (role) => changeActor({ role }),
  reset: async (preset) => {
    state.session = await api('/api/reset', { preset });
    clearInputs();
    await navigate(preset === 'fresh' ? '/rubric' : '/soat-bai');
    show('Đã đặt lại phiên demo.');
  },
  'close-round': async () => {
    await api('/api/phase', { phase: 'closed' });
    await reload();
    show('Đã đóng vòng nộp mô phỏng.');
  },
  triage: async (value) => {
    const [submissionId, mode] = value.split('|');
    try { await api('/api/triage', { submissionId, mode }); } finally { await readCurrent(); }
    show('Đã lưu gợi ý sơ loại.');
  },
  reveal: async () => {
    await api(reviewPath('reveal'), {});
    await readCurrent();
    show('Đã mở điểm và lý do gợi ý của AI.');
  },
  'feedback-ai': async (value) => {
    const [teamId, mode] = value.split('|');
    const draft = await api('/api/results/draft', { teamId, mode });
    Object.assign(feedbackFor(teamId), { text: draft.feedback, mode: draft.mode, meta: draft.meta });
    show('Đã soạn nhận xét. Kiểm tra nội dung trước khi duyệt.');
  },
};

root.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-route]');
  if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
    event.preventDefault();
    requestNavigation(link.href);
    return;
  }
  const trigger = event.target.closest('button[data-action]');
  if (!trigger) return;
  const { action, value } = trigger.dataset;
  if (localActions[action]) localActions[action](value);
  if (remoteActions[action]) execute(() => remoteActions[action](value), { moveFocus: action === 'reset' || action === 'change-role' });
});

root.addEventListener('submit', (event) => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  const data = new FormData(form);
  const mode = event.submitter?.value || 'live';
  execute(() => formActions[form.dataset.form](data, mode, form.dataset.team));
});

root.addEventListener('invalid', (event) => {
  event.target.closest('details')?.setAttribute('open', '');
}, true);

root.addEventListener('toggle', (event) => {
  if (event.target.id === 'submission-sources') state.ui.submissionSourcesOpen = event.target.open;
}, true);

root.addEventListener('input', (event) => {
  const input = event.target;
  const { rubricIndex, rubricField, score, feedback } = input.dataset;
  if (rubricField) {
    const criterion = rubricCriteria()[Number(rubricIndex)];
    if (rubricField in criterion.levels) criterion.levels[rubricField] = input.value;
    else criterion[rubricField] = rubricField === 'weight' ? Number(input.value) : input.value;
    if (rubricField === 'weight') {
      const total = rubricCriteria().reduce((sum, row) => sum + Number(row.weight), 0);
      const badge = document.querySelector('#rubric-total');
      badge.textContent = `${total}% / 100%`;
      badge.className = `badge ${total === 100 ? 'good' : 'warn'}`;
      root.querySelector('[data-form="rubric-publish"] button[type="submit"]').disabled = total !== 100;
    }
  }
  if (score) (state.ui.scores ??= { ...state.data.detail.review?.scores })[score] = input.value;
  if (feedback) {
    feedbackFor(feedback).text = input.value;
    updateResultControls();
  }
  const inputKeys = { 'rubric-text': 'rubricText', 'video-url': 'videoUrl', 'prototype-url': 'prototypeUrl', judgement: 'judgement', rationale: 'rationale', 'tie-reason': 'tieReason' };
  if (inputKeys[input.id]) state.ui[inputKeys[input.id]] = input.value;
  if (Object.hasOwn(input.dataset, 'supplementalSource')) state.ui[input.name] = input.value;
  if (input.id === 'tie-reason') input.form.elements.confirmPublish.checked = false;
});

root.addEventListener('change', (event) => {
  const input = event.target;
  if (input.type === 'file') return handleFile(input.id, input.files[0]);
  if (input.id === 'use-booklet') state.ui.booklet = input.checked;
  if (input.dataset.ack) {
    feedbackFor(input.dataset.ack).ack = input.checked;
    updateResultControls();
  }
  if (input.type === 'checkbox' && input.name === 'selectedTeamIds') {
    state.ui.tiedIds = [...root.querySelectorAll('input[type="checkbox"][name="selectedTeamIds"]:checked')].map((item) => item.value);
    input.form.elements.confirmPublish.checked = false;
  }
  if (input.id === 'top-n' && input.checkValidity()) {
    state.ui.topN = Number(input.value);
    render();
    root.querySelector('#top-n')?.focus();
  }
  if (input.id === 'compare-toggle') {
    state.ui.compare = input.checked;
    render();
    root.querySelector('#compare-toggle')?.focus();
  }
  const key = input.dataset.select;
  if (!key) return;
  if (key === 'route') return requestNavigation(input.value);
  if (['role', 'teamId', 'judgeId'].includes(key)) return execute(() => changeActor({ [key]: input.value }), { moveFocus: true });
  if (key === 'reviewId') {
    return execute(async () => {
      clearInputs();
      await navigate(`/giam-khao?bai=${encodeURIComponent(input.value)}`, { chooseRole: false });
    });
  }
  state.ui[key] = input.value;
  if (key === 'draftId' && state.ui.compareId === input.value) delete state.ui.compareId;
  render();
  root.querySelector(`[data-select="${key}"]`)?.focus();
});

for (const type of ['dragover', 'dragleave', 'drop']) {
  root.addEventListener(type, (event) => {
    const zone = event.target.closest('[data-drop]');
    if (!zone) return;
    event.preventDefault();
    zone.classList.toggle('dragging', type === 'dragover');
    if (type === 'drop' && !state.pending) handleFile(zone.dataset.drop, event.dataTransfer.files[0]);
  });
}

function onPop() {
  if (state.pending) { queuedPop = true; return; }
  if (state.route.path === '/giam-khao') clearInputs();
  execute(() => navigate(location.href, { chooseRole: false, method: 'replaceState' }), { moveFocus: true });
}
window.addEventListener('popstate', onPop);

if (routePath(location.pathname) === '/') history.replaceState(null, '', routeUrl(routes.find(({ path }) => path === '/soat-bai').path));
setupRadar(api, (data) => { state.data = data; });
execute(reload);
