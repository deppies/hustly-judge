import { routeUrl } from './hosting.js';
import { escape as e, empty } from './components.js';

const key = 'hustly-radar-preferences';
let prefs; try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch { prefs = {}; }
prefs.saved ||= [];
let view = 'discover', selected = '', query = '', type = 'BEFORE', limit = 24;
let snapshot = null, organizer = false;
const save = () => { try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* storage unavailable */ } };
const id = x => String(x.id ?? x.url ?? x.title);
const profileFields = [['major','Ngành học'],['year','Năm học'],['skills','Kỹ năng'],['topic','Lĩnh vực quan tâm'],['projects','Dự án'],['place','Địa điểm'],['time','Thời gian có thể tham gia']];
const matches = x => ['topic', 'skills'].flatMap(k => String(prefs[k] || '').split(',').map(v => v.trim()).filter(v => v.length >= 2 && x.title.toLocaleLowerCase('vi').includes(v.toLocaleLowerCase('vi'))).map(v => `${k === 'topic' ? 'Lĩnh vực' : 'Kỹ năng'} “${v}” xuất hiện trong tên cuộc thi`));
const card = x => `<article class="card stack"><div class="actions">${e(x.status || 'Cơ hội')} · ${e(x.topic || '')}</div><h3>${e(x.title)}</h3><p>${e(x.org || x.organization || x.source || '')}</p><p class="muted">Bắt đầu: ${e(x.date || 'Chưa rõ')} · ${e(x.status || '')}</p>${matches(x).length ? `<p>${e(matches(x).join(' · '))}</p>` : ''}<div class="actions"><button class="btn secondary" data-radar="detail" data-id="${e(id(x))}">Chi tiết</button><button class="btn ghost" data-radar="save" data-id="${e(id(x))}">${prefs.saved.includes(id(x)) ? 'Bỏ lưu' : 'Lưu'}</button></div></article>`;
function content() {
 const items = snapshot?.items || [];
 const nav = `<div class="actions">${[['discover','Khám phá'],['saved','Đã lưu'],['profile','Hồ sơ'],['admin','Quản trị']].map(([v,l]) => `<button class="btn ${view === v ? 'primary' : 'secondary'}" data-radar="view" data-id="${v}">${l}</button>`).join('')}</div>`;
 let body = '';
 if (view === 'detail') {
  const x = items.find(i => id(i) === selected);
  let url; try { const u = new URL(x?.url || x?.source); if (u.protocol === 'https:' || u.protocol === 'http:') url = u.href; } catch { /* no valid source */ }
  body = x ? `<section class="card stack"><button class="btn secondary" data-radar="view" data-id="discover">← Khám phá</button><h2>${e(x.title)}</h2><p>${e(x.source || 'Nguồn chưa rõ')}</p><p>Thông tin bổ sung: ${e(x.enrichment?.status || 'chưa có')}</p><p>${e(x.desc || x.description)}</p><p>Bắt đầu: ${e(x.date || 'Chưa rõ')} · Trạng thái: ${e(x.status || 'Chưa rõ')}</p><p>Điều kiện tham gia, hạn đăng ký, địa điểm và yêu cầu bài nộp: chưa rõ trong dữ liệu Radar. Vui lòng kiểm tra nguồn trước khi tham gia.</p><p>Đây là cuộc thi ngoài HACK@HUSTLY. Công cụ soát bài dùng rubric của HACK@HUSTLY và không xác nhận sự phù hợp với cuộc thi ngoài.</p><a class="btn secondary" data-route href="${e(routeUrl('/soat-bai'))}">Mở Soát bài</a>${url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">Mở nguồn công bố</a>` : ''}<button class="btn secondary" data-radar="save" data-id="${e(id(x))}">${prefs.saved.includes(id(x)) ? 'Bỏ lưu' : 'Lưu cơ hội'}</button></section>` : empty('Không tìm thấy cơ hội', 'Quay lại danh sách để chọn cơ hội khác.');
 } else if (view === 'profile') { const recommended = items.filter(x => matches(x).length).slice(0, 6); body = `<form class="card stack" data-radar-form="profile"><h2>Hồ sơ của tôi</h2><p class="muted">Lưu trên trình duyệt này. Phân cách kỹ năng và lĩnh vực bằng dấu phẩy.</p>${profileFields.map(([name,label]) => `<label>${label}<input name="${name}" value="${e(prefs[name] || '')}"></label>`).join('')}<button class="btn primary">Lưu hồ sơ</button></form><section class="section"><h2>Gợi ý theo tên cuộc thi</h2><p>Chỉ đối chiếu từ khóa lĩnh vực và kỹ năng với tên do Codeforces cung cấp. Các thông tin khác chưa có dữ liệu để đối chiếu. Điều kiện tham gia chưa rõ; gợi ý không xác nhận bạn đủ điều kiện.</p><div class="columns">${recommended.map(card).join('') || empty('Chưa có gợi ý từ tên cuộc thi', 'Thêm lĩnh vực hoặc kỹ năng để đối chiếu.')}</div></section>`; }
 else if (view === 'admin') body = `<section class="card stack"><h2>Quản trị nguồn</h2><p>Quét nguồn để cập nhật danh sách cơ hội.</p>${organizer ? '<button class="btn primary" data-radar="scan">Quét nguồn</button>' : '<p>Đổi sang vai Ban tổ chức để quét nguồn.</p>'}<p>Trạng thái: ${e(snapshot?.scan?.status || "idle")} · Lần hoàn tất: ${e(snapshot?.scan?.finishedAt || "chưa có")}</p>${snapshot?.scan?.error ? `<p role="alert">${e(snapshot.scan.error)}</p>` : ""}</section>`;
 else { const types = [...new Set(items.map(x => x.status).filter(Boolean))]; const list = items.filter(x => (view !== 'saved' || prefs.saved.includes(id(x))) && (!type || (x.status) === type) && JSON.stringify(x).toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi'))); body = `<form class="card actions" data-radar-form="search"><label>Tìm kiếm<input name="q" type="search" value="${e(query)}" placeholder="Tên, tổ chức, lĩnh vực"></label><label>Trạng thái<select name="type"><option value="">Tất cả</option>${types.map(t => `<option${t === type ? ' selected' : ''}>${e(t)}</option>`).join('')}</select></label><button class="btn primary">Tìm kiếm</button></form><p>${list.length} cơ hội · hiển thị tối đa ${limit}</p><div class="columns">${list.slice(0, limit).map(card).join('') || empty('Chưa có cơ hội phù hợp', 'Thử tìm kiếm khác hoặc quay lại sau.')}</div>${list.length > limit ? '<button class="btn secondary" data-radar="more">Xem thêm</button>' : ''}`; }
 return `${nav}<div class="section">${body}</div>`;
}
export function radarScreen({ data, session }) { snapshot = data; organizer = session.actor.role === 'organizer'; return `<div id="radar-content">${content()}</div>`; }
function refresh() { const el = document.querySelector('#radar-content'); if (el) el.innerHTML = content(); }
export function setupRadar(api, updateData) {
 document.addEventListener('click', async event => { const el = event.target.closest('[data-radar]'); if (!el) return; const action = el.dataset.radar, value = el.dataset.id;
  if (action === 'view') view = value;
  if (action === 'more') limit += 24;
  if (action === 'detail') { selected = value; view = 'detail'; }
  if (action === 'save') { prefs.saved = prefs.saved.includes(value) ? prefs.saved.filter(x => x !== value) : [...prefs.saved, value]; save(); }
  if (action === 'scan') { el.disabled = true; try { snapshot = await api('/api/radar/scan', {}); updateData(snapshot); } catch (error) { alert(error.message); } }
  refresh();
 });
 document.addEventListener('submit', event => { const form = event.target; if (!form.matches('[data-radar-form]')) return; event.preventDefault(); const data = new FormData(form); if (form.dataset.radarForm === 'search') { query = String(data.get('q')); type = String(data.get('type')); limit = 24; } else { for (const [name] of profileFields) prefs[name] = String(data.get(name) || '').trim(); save(); } refresh(); });
}
