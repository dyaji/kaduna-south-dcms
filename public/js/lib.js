// Shared helpers for the DCMS front end. No framework: views render HTML strings and wire events.

export const state = { me: null, lgas: [], settings: {} };

export class ApiError extends Error { constructor(status, msg, body) { super(msg); this.status = status; this.body = body; } }

export async function api(path, { method = 'GET', body, raw } = {}) {
  const opts = { method, headers: { 'x-dcms': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch('/api' + path, opts);
  if (raw) return res;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login') { state.me = null; location.hash = '#/login'; }
    throw new ApiError(res.status, data?.error || res.statusText, data);
  }
  return data;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => (v == null ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]));
// Tagged template that escapes every interpolation unless wrapped with raw().
const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: true, s: String(s) });
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => {
    if (Array.isArray(v)) out += v.map((x) => (x && x[RAW] ? x.s : esc(x))).join('');
    else out += v && v[RAW] ? v.s : esc(v);
    out += strings[i + 1];
  });
  return raw(out);
}
export const render = (el, tpl) => { el.innerHTML = tpl && tpl[RAW] ? tpl.s : String(tpl ?? ''); return el; };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const fmt = {
  n: (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('en-NG')),
  pct: (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—'),
  date: (v) => (v ? new Date(v.length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'),
  dt: (v) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'),
  ago(v) {
    if (!v) return '—';
    const m = Math.round((Date.now() - Date.parse(v)) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 48) return `${h} h ago`;
    return `${Math.round(h / 24)} days ago`;
  },
  label: (s) => (s ? String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '—'),
  phone: (p) => (p ? p.replace(/^\+234(\d{3})(\d{3})(\d{4})$/, '0$1 $2 $3') : '—'),
};
export const today = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (n) => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

// status pill: colour + dot + text, never colour alone
const TONE = {
  new: 'critical', critical: 'critical', failed: 'critical', flagged: 'critical', cancelled: 'plain', dismissed: 'plain',
  high: 'serious', assessing: 'serious', in_review: 'warning', medium: 'warning', responding: 'warning', queued: 'warning', sending: 'warning', submitted: 'warning', nominated: 'warning',
  low: '', draft: '', skipped: 'plain',
  resolved: 'good', approved: 'good', published: 'good', sent: 'good', delivered: 'good', verified: 'good', accredited: 'good', deployed: 'good', trained: 'warning',
};
export const pill = (s) => html`<span class="pill ${TONE[s] ?? ''}">${fmt.label(s)}</span>`;

let toastTimer;
export function toast(msg, err = false) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); document.body.append(t); }
  t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; t.setAttribute('role', err ? 'alert' : 'status');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), err ? 6000 : 3000);
}
export const fail = (e) => toast(e.message || String(e), true);

// Opens a modal dialog. `body` is an html`` template; returns the <dialog> element.
export function modal(title, body, { onClose } = {}) {
  const d = document.createElement('dialog');
  render(d, html`<div class="dh"><h2>${title}</h2><button class="link" data-close aria-label="Close">✕</button></div><div class="db">${body}</div>`);
  document.body.append(d);
  d.addEventListener('close', () => { d.remove(); onClose?.(); });
  d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); });
  d.showModal();
  return d;
}

// Reads a form into a plain object. Checkboxes -> booleans, multi-selects -> arrays, empty -> ''.
export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); }
      else o[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.multiple) o[el.name] = [...el.selectedOptions].map((x) => x.value);
    else if (el.type !== 'file') o[el.name] = el.value;
  }
  return o;
}

export const options = (list, selected, { blank } = {}) => html`${blank != null ? html`<option value="">${blank}</option>` : ''}${list.map((x) => {
  const [v, l] = Array.isArray(x) ? x : [x.id ?? x, x.name ?? x];
  return html`<option value="${v}" ${String(v) === String(selected ?? '') ? raw('selected') : ''}>${l}</option>`;
})}`;

// LGA -> ward -> PU cascading selects. Call wireGeo(root) after rendering geoFields().
export function geoFields(v = {}, { required = false, pu = true, lockLga = state.me?.role !== 'admin' ? state.me?.lga_id : null } = {}) {
  return html`<div class="row geo">
    <div class="field"><label>LGA${required ? ' *' : ''}</label>
      <select name="lga_id" ${required ? raw('required') : ''} ${lockLga ? raw('disabled') : ''}>${options(state.lgas, v.lga_id ?? lockLga, { blank: 'Choose LGA' })}</select>
      ${lockLga ? html`<input type="hidden" name="lga_id" value="${lockLga}">` : ''}</div>
    <div class="field"><label>Ward</label><select name="ward_id" data-val="${v.ward_id ?? ''}"><option value="">—</option></select></div>
    ${pu ? html`<div class="field"><label>Polling unit</label><select name="pu_id" data-val="${v.pu_id ?? ''}"><option value="">—</option></select></div>` : ''}
  </div>`;
}
const wardCache = new Map(); const puCache = new Map();
export async function wards(lga) { if (!lga) return []; if (!wardCache.has(lga)) wardCache.set(lga, await api(`/geo/wards?lga_id=${lga}`)); return wardCache.get(lga); }
export async function pus(ward) { if (!ward) return []; if (!puCache.has(ward)) puCache.set(ward, await api(`/geo/pus?ward_id=${ward}`)); return puCache.get(ward); }
export function wireGeo(root) {
  const lga = $$('[name=lga_id]', root).find((x) => x.tagName === 'SELECT'); const ward = $('[name=ward_id]', root); const pu = $('[name=pu_id]', root);
  const hiddenLga = $$('[name=lga_id]', root).find((x) => x.type === 'hidden');
  const lgaVal = () => hiddenLga?.value || lga.value;
  async function loadWards(keep) {
    const list = await wards(lgaVal());
    render(ward, options(list, keep ? ward.dataset.val : '', { blank: list.length ? 'Any / not sure' : 'No wards loaded' }));
    await loadPus(keep);
  }
  async function loadPus(keep) {
    if (!pu) return;
    const list = await pus(ward.value);
    render(pu, options(list.map((p) => [p.id, p.code ? `${p.code} — ${p.name}` : p.name]), keep ? pu.dataset.val : '', { blank: list.length ? 'Any / not sure' : '—' }));
  }
  lga.addEventListener('change', () => loadWards(false));
  ward.addEventListener('change', () => loadPus(false));
  return loadWards(true).catch(() => {});
}

export const can = (...roles) => state.me && (state.me.role === 'admin' || roles.includes(state.me.role));
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12));

export function download(path) { const a = document.createElement('a'); a.href = '/api' + path; a.download = ''; document.body.append(a); a.click(); a.remove(); }
export const readFileText = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsText(file); });
