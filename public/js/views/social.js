import { api, html, raw, render, $, $$, fmt, pill, modal, formData, options, toast, fail, state, can, today, readFileText } from '../lib.js';

const PLATFORMS = [['facebook', 'Facebook'], ['x', 'X (Twitter)'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['whatsapp_channel', 'WhatsApp Channel'], ['threads', 'Threads'], ['other', 'Other']];
const CATS = [['misinformation', 'Misinformation / fake news'], ['attack', 'Attack on the candidate'], ['fake_account', 'Fake account'], ['impersonation', 'Impersonation'], ['hate_speech', 'Hate speech / incitement'], ['other', 'Other']];
const SEV = [['critical', 'Critical — going viral or dangerous'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
const pname = (p) => (PLATFORMS.find((x) => x[0] === p) || [p, p])[1];
let users = null; let accounts = null;

export default async function social(main, [tab = 'rapid']) {
  const tabs = [['rapid', 'Rapid response'], ['calendar', 'Content calendar'], ['pages', 'Pages & metrics']];
  render(main, html`<div class="topbar"><div><h1>Social media command centre</h1><div class="muted">Daily content, page management and rapid response</div></div></div>
    <nav class="tabs">${tabs.map(([k, l]) => html`<a href="#/social/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`)}</nav><div id="tab"></div>`);
  users ||= await api('/admin/users/brief').catch(() => []);
  accounts = await api('/social/accounts').catch(() => []);
  const el = $('#tab');
  if (tab === 'calendar') return calendar(el);
  if (tab === 'pages') return pages(el);
  return rapid(el);
}

// ------------------------------------------------------------------ rapid response
async function rapid(el, filter = 'open') {
  const rows = await api(`/social/incidents${filter === 'open' ? '?status=open' : ''}`);
  const sla = JSON.parse(state.settings.incident_sla_minutes || '{}');
  render(el, html`<div class="actions" style="justify-content:space-between;margin-bottom:.75rem">
      <div class="actions"><button class="${filter === 'open' ? 'primary' : ''}" data-f="open">Open</button><button class="${filter === 'all' ? 'primary' : ''}" data-f="all">All</button></div>
      <button class="primary" data-new>+ Log attack or misinformation</button></div>
    <p class="muted small">First-response targets: critical ${sla.critical ?? 30} min · high ${sla.high ?? 120} min · medium ${sla.medium ?? 360} min · low ${sla.low ?? 1440} min.</p>
    <div class="card tablewrap">${rows.length ? html`<table><thead><tr><th>Severity</th><th>What was posted</th><th>Platform</th><th>Status</th><th>Assigned</th><th>Response due</th><th>Detected</th></tr></thead><tbody>
      ${rows.map((i) => html`<tr class="click" data-id="${i.id}"><td>${pill(i.severity)}</td><td>${i.summary.slice(0, 120)}${i.summary.length > 120 ? '…' : ''}<div class="muted small">${fmt.label(i.category)}${i.lga_name ? ' · ' + i.lga_name : ''}</div></td>
        <td>${pname(i.platform)}</td><td>${pill(i.status)}</td><td>${i.assignee_name || html`<span class="muted">Unassigned</span>`}</td>
        <td>${i.first_response_at ? html`<span class="muted">Responded</span>` : i.overdue ? html`<span class="overdue">⚠ Overdue</span>` : ['resolved', 'dismissed'].includes(i.status) ? '—' : fmt.dt(i.response_due_at)}</td>
        <td class="small">${fmt.ago(i.detected_at)}</td></tr>`)}</tbody></table>` : html`<div class="empty">Nothing ${filter === 'open' ? 'open' : 'logged'} right now.</div>`}</div>`);
  $$('[data-f]', el).forEach((b) => (b.onclick = () => rapid(el, b.dataset.f)));
  $('[data-new]', el).onclick = () => newIncident(() => rapid(el, filter));
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = () => incident(tr.dataset.id, () => rapid(el, filter))));
}

function newIncident(done) {
  const d = modal('Log attack or misinformation', html`<form id="ni">
    <div class="row"><div class="field"><label>Platform *</label><select name="platform" required>${options(PLATFORMS, 'facebook')}</select></div>
      <div class="field"><label>Type *</label><select name="category">${options(CATS, 'misinformation')}</select></div>
      <div class="field"><label>Severity *</label><select name="severity">${options(SEV, 'medium')}</select></div></div>
    <div class="field"><label>Link to the post</label><input name="url" type="url" placeholder="https://"></div>
    <div class="field"><label>What does it say? *</label><textarea name="summary" required placeholder="Quote or summarise the claim, who posted it and how far it has spread"></textarea></div>
    <div class="row"><div class="field"><label>LGA concerned</label><select name="lga_id">${options(state.lgas, '', { blank: 'District-wide' })}</select></div>
      <div class="field"><label>Assign to</label><select name="assigned_to">${options(users.filter((u) => ['social', 'admin'].includes(u.role)).map((u) => [u.id, u.full_name]), '', { blank: 'Unassigned' })}</select></div></div>
    <div class="field"><label>When was it spotted?</label><input type="datetime-local" name="detected_at"></div>
    <button class="primary">Log incident</button></form>`);
  $('#ni', d).onsubmit = async (e) => {
    e.preventDefault(); const b = formData(e.target);
    if (b.detected_at) b.detected_at = new Date(b.detected_at).toISOString(); else delete b.detected_at;
    try { await api('/social/incidents', { method: 'POST', body: b }); toast('Incident logged'); d.close(); done(); } catch (err) { fail(err); }
  };
}

async function incident(id, done) {
  const i = await api(`/social/incidents/${id}`);
  const team = can('social');
  const d = modal(`Incident #${i.id}`, html`
    <div class="actions" style="margin-bottom:.6rem">${pill(i.severity)} ${pill(i.status)} ${i.overdue ? html`<span class="overdue">⚠ First response overdue</span>` : ''}</div>
    <p style="white-space:pre-wrap">${i.summary}</p>
    <dl class="kv"><dt>Platform</dt><dd>${pname(i.platform)}</dd><dt>Type</dt><dd>${fmt.label(i.category)}</dd>
      <dt>Link</dt><dd>${i.url ? html`<a href="${i.url}" target="_blank" rel="noopener noreferrer">${i.url}</a>` : '—'}</dd>
      <dt>Detected</dt><dd>${fmt.dt(i.detected_at)} (${i.source.replace('_', ' ')})</dd><dt>Response due</dt><dd>${fmt.dt(i.response_due_at)}</dd>
      <dt>First response</dt><dd>${fmt.dt(i.first_response_at)}</dd><dt>LGA</dt><dd>${i.lga_name || 'District-wide'}</dd></dl>
    ${i.rebuttals.length ? html`<h3 style="margin-top:1rem">Rebuttal posts</h3><ul>${i.rebuttals.map((p) => html`<li>${p.title} — ${pill(p.status)}</li>`)}</ul>` : ''}
    ${team ? html`<form id="ui" style="margin-top:1rem">
      <div class="row"><div class="field"><label>Status</label><select name="status">${options([['new', 'New'], ['assessing', 'Assessing'], ['responding', 'Responding'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed (no action needed)']], i.status)}</select></div>
        <div class="field"><label>Severity</label><select name="severity">${options(SEV.map(([v]) => [v, fmt.label(v)]), i.severity)}</select></div>
        <div class="field"><label>Assigned to</label><select name="assigned_to">${options(users.filter((u) => ['social', 'admin'].includes(u.role)).map((u) => [u.id, u.full_name]), i.assigned_to, { blank: 'Unassigned' })}</select></div></div>
      <div class="field"><label>Our response (text)</label><textarea name="response_text">${i.response_text || ''}</textarea></div>
      <div class="field"><label>Link to our response</label><input name="response_url" type="url" value="${i.response_url || ''}" placeholder="https://"><div class="hint">Adding a link records the first response time.</div></div>
      <div class="field"><label>Add a note</label><input name="note" placeholder="e.g. Reported to Facebook; fact-check sent to LGA coordinators"></div>
      <div class="actions"><button class="primary">Save</button><button type="button" data-reb>Draft rebuttal post</button></div></form>` : ''}
    <h3 style="margin-top:1rem">Timeline</h3>
    ${i.notes.length ? html`<ul class="small">${i.notes.map((n) => html`<li><span class="muted">${fmt.dt(n.at)} · ${n.full_name || 'system'}:</span> ${n.note}</li>`)}</ul>` : html`<p class="muted small">No notes yet.</p>`}`, { onClose: done });
  if (!team) return;
  $('#ui', d).onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/social/incidents/${i.id}`, { method: 'PATCH', body: formData(e.target) }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  };
  $('[data-reb]', d).onclick = () => { d.close(); editPost({ title: `Rebuttal: ${i.summary.slice(0, 60)}`, body: i.response_text || '', is_rebuttal_for: i.id, theme: 'rebuttal' }, done); };
}

// ------------------------------------------------------------------ content calendar
async function calendar(el, month = today().slice(0, 7)) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)); const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const posts = await api(`/social/posts?from=${month}-01&to=${month}-${String(days).padStart(2, '0')}`);
  const unscheduled = posts.filter((p) => !p.scheduled_at && !['published', 'cancelled'].includes(p.status));
  const byDay = {};
  posts.filter((p) => p.scheduled_at).forEach((p) => { const k = new Date(p.scheduled_at).getDate(); (byDay[k] ||= []).push(p); });
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const t = new Date();
  render(el, html`<div class="actions" style="justify-content:space-between;margin-bottom:.75rem">
      <div class="actions"><button data-m="${prev}">‹</button><strong style="align-self:center;min-width:9rem;text-align:center">${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</strong><button data-m="${next}">›</button></div>
      ${can('social') ? html`<button class="primary" data-new>+ New post</button>` : ''}</div>
    <div class="card"><div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => html`<div class="hd">${d}</div>`)}
      ${Array.from({ length: lead }, () => raw('<div></div>'))}
      ${Array.from({ length: days }, (_, i) => i + 1).map((d) => html`<div class="d ${t.getFullYear() === y && t.getMonth() + 1 === m && t.getDate() === d ? 'today' : ''}"><div class="n">${d}</div>
        ${(byDay[d] || []).map((p) => html`<span class="it" data-p="${p.id}" title="${p.title}">${new Date(p.scheduled_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} ${p.status === 'published' ? '✓ ' : p.status === 'approved' ? '● ' : '○ '}${p.title}</span>`)}</div>`)}
    </div><p class="muted small">○ draft / in review · ● approved · ✓ published</p></div>
    <div class="card"><h3>Drafts with no date</h3>${unscheduled.length ? html`<table><tbody>${unscheduled.map((p) => html`<tr class="click" data-p="${p.id}"><td>${p.title}</td><td>${pill(p.status)}</td><td class="muted small">${p.creator_name || ''}</td></tr>`)}</tbody></table>` : html`<p class="muted">None.</p>`}</div>`);
  $$('[data-m]', el).forEach((b) => (b.onclick = () => calendar(el, b.dataset.m)));
  $('[data-new]', el)?.addEventListener('click', () => editPost({}, () => calendar(el, month)));
  $$('[data-p]', el).forEach((n) => (n.onclick = () => postDetail(posts.find((p) => String(p.id) === n.dataset.p), () => calendar(el, month))));
}

function editPost(p, done) {
  const sel = new Set(String(p.account_ids || '').split(',').filter(Boolean));
  const local = p.scheduled_at ? new Date(new Date(p.scheduled_at).getTime() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : '';
  const d = modal(p.id ? 'Edit post' : 'New post', html`<form id="ep">
    <div class="field"><label>Title (internal) *</label><input name="title" required value="${p.title || ''}"></div>
    <div class="field"><label>Post text *</label><textarea name="body" required rows="6">${p.body || ''}</textarea><div class="hint" data-cc></div></div>
    <div class="row"><div class="field"><label>Publish at</label><input type="datetime-local" name="scheduled_at" value="${local}"></div>
      <div class="field"><label>Theme</label><input name="theme" value="${p.theme || ''}" placeholder="e.g. Security, Youth, Agriculture" list="themes"></div></div>
    <datalist id="themes"><option>Achievements</option><option>Security</option><option>Youth</option><option>Women</option><option>Agriculture</option><option>Infrastructure</option><option>Rebuttal</option><option>Mobilisation</option></datalist>
    <div class="field"><label>Image or video link</label><input name="media_url" type="url" value="${p.media_url || ''}" placeholder="https://"></div>
    <div class="field"><label>Pages to publish on</label>${accounts.filter((a) => a.active).map((a) => html`<label class="check"><input type="checkbox" name="account_ids" data-multi="1" value="${a.id}" ${sel.has(String(a.id)) ? raw('checked') : ''}>${pname(a.platform)} — ${a.handle}</label>`)}
      ${accounts.length ? '' : html`<p class="muted small">Add pages under “Pages &amp; metrics” first.</p>`}</div>
    <input type="hidden" name="is_rebuttal_for" value="${p.is_rebuttal_for || ''}">
    <button class="primary">${p.id ? 'Save (returns to review)' : 'Save draft'}</button></form>`, { onClose: done });
  const body = $('[name=body]', d); const cc = $('[data-cc]', d);
  const count = () => { const n = [...body.value].length; cc.textContent = `${n} characters${n > 280 ? ' — too long for one X post (280)' : ''}`; };
  body.oninput = count; count();
  $('#ep', d).onsubmit = async (e) => {
    e.preventDefault(); const b = formData(e.target);
    b.scheduled_at = b.scheduled_at ? new Date(b.scheduled_at).toISOString() : null;
    try { await api(p.id ? `/social/posts/${p.id}` : '/social/posts', { method: p.id ? 'PATCH' : 'POST', body: b }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  };
}

function postDetail(p, done) {
  const team = can('social'); const mine = p.created_by === state.me.id;
  const acc = String(p.account_ids || '').split(',').filter(Boolean).map((id) => accounts.find((a) => String(a.id) === id)).filter(Boolean);
  const d = modal(p.title, html`<div class="actions" style="margin-bottom:.5rem">${pill(p.status)} ${p.theme ? html`<span class="pill plain">${p.theme}</span>` : ''}</div>
    <div class="preview-sms">${p.body}</div>
    <dl class="kv" style="margin-top:.8rem"><dt>Publish at</dt><dd>${fmt.dt(p.scheduled_at)}</dd><dt>Pages</dt><dd>${acc.map((a) => `${pname(a.platform)} ${a.handle}`).join(', ') || '—'}</dd>
      <dt>Media</dt><dd>${p.media_url ? html`<a href="${p.media_url}" target="_blank" rel="noopener noreferrer">open</a>` : '—'}</dd>
      <dt>Written by</dt><dd>${p.creator_name || '—'}</dd><dt>Approved by</dt><dd>${p.approver_name || '—'}</dd>
      ${p.published_urls ? html`<dt>Live links</dt><dd>${p.published_urls.split(' ').map((u) => html`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a><br>`)}</dd>` : ''}</dl>
    ${team ? html`<div class="actions" style="margin-top:1rem">
      ${['draft', 'in_review', 'approved'].includes(p.status) ? html`<button data-edit>Edit</button>` : ''}
      ${p.status === 'draft' ? html`<button class="primary" data-a="submit">Send for review</button>` : ''}
      ${p.status === 'in_review' ? (mine && state.me.role !== 'admin' ? html`<span class="muted small">Another team member must approve this.</span>` : html`<button class="primary" data-a="approve">Approve</button><button data-a="reject">Send back</button>`) : ''}
      ${p.status === 'approved' ? html`<button class="primary" data-pub>Mark as published</button>` : ''}
      ${['draft', 'in_review', 'approved'].includes(p.status) ? html`<button class="danger" data-a="cancel">Cancel post</button>` : ''}</div>` : ''}`, { onClose: done });
  $$('[data-a]', d).forEach((b) => (b.onclick = async () => {
    try { await api(`/social/posts/${p.id}/${b.dataset.a}`, { method: 'POST', body: {} }); toast('Done'); d.close(); } catch (e) { fail(e); }
  }));
  $('[data-edit]', d)?.addEventListener('click', () => { d.close(); editPost(p, done); });
  $('[data-pub]', d)?.addEventListener('click', async () => {
    const urls = prompt('Paste the links to the live post(s), separated by spaces:') ?? null;
    if (urls === null) return;
    try { await api(`/social/posts/${p.id}/publish`, { method: 'POST', body: { urls } }); toast('Marked as published'); d.close(); } catch (e) { fail(e); }
  });
}

// ------------------------------------------------------------------ pages & metrics
async function pages(el) {
  const team = can('social');
  render(el, html`<div class="actions" style="justify-content:flex-end;margin-bottom:.75rem">${team ? html`<button data-imp>Import metrics CSV</button><button class="primary" data-new>+ Add page</button>` : ''}</div>
    <div class="card tablewrap">${accounts.length ? html`<table><thead><tr><th>Platform</th><th>Page / handle</th><th>Type</th><th>LGA</th><th>Managed by</th><th class="r">Followers</th><th>Last figures</th><th></th></tr></thead><tbody>
      ${accounts.map((a) => html`<tr><td>${pname(a.platform)}</td><td>${a.url ? html`<a href="${a.url}" target="_blank" rel="noopener noreferrer">${a.handle}</a>` : a.handle}${a.active ? '' : html` <span class="pill plain">inactive</span>`}</td>
        <td>${fmt.label(a.kind)}</td><td>${a.lga_name || '—'}</td><td>${a.manager_name || '—'}</td><td class="r">${fmt.n(a.followers)}</td><td>${fmt.date(a.last_metric_date)}</td>
        <td>${team ? html`<button class="link" data-met="${a.id}">Record figures</button> · <button class="link" data-ed="${a.id}">Edit</button>` : ''}</td></tr>`)}</tbody></table>` : html`<div class="empty">No pages yet. Add the official pages, LGA pages and support groups the team manages.</div>`}</div>
    <p class="muted small">Record each page's daily figures from the platform's insights (Meta Business Suite, X Analytics, TikTok Studio, YouTube Studio), or import them in bulk. They feed the Council dashboard.</p>`);
  if (!team) return;
  const reload = async () => { accounts = await api('/social/accounts'); pages(el); };
  $('[data-new]', el).onclick = () => editAccount({}, reload);
  $$('[data-ed]', el).forEach((b) => (b.onclick = () => editAccount(accounts.find((a) => String(a.id) === b.dataset.ed), reload)));
  $$('[data-met]', el).forEach((b) => (b.onclick = () => recordMetrics(accounts.find((a) => String(a.id) === b.dataset.met), reload)));
  $('[data-imp]', el).onclick = () => {
    const d = modal('Import metrics', html`<p class="small">CSV columns: <code>platform, handle, date, followers, reach, impressions, engagements, video_views</code>. Dates as YYYY-MM-DD. Platform is one of ${PLATFORMS.map((p) => p[0]).join(', ')}.</p>
      <form id="im"><input type="file" accept=".csv,text/csv" name="f" required><div style="margin-top:.8rem"><button class="primary">Import</button></div></form><div id="ir"></div>`, { onClose: reload });
    $('#im', d).onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/social/metrics/import', { method: 'POST', body: { csv: await readFileText(e.target.f.files[0]) } });
        render($('#ir', d), html`<p>${r.imported} of ${r.rows} rows imported.</p>${r.errors.length ? html`<ul class="small">${r.errors.map((x) => html`<li>Line ${x.line}: ${x.error}</li>`)}</ul>` : ''}`);
      } catch (err) { fail(err); }
    };
  };
}
function editAccount(a, done) {
  const d = modal(a.id ? 'Edit page' : 'Add page', html`<form id="ea">
    <div class="row"><div class="field"><label>Platform *</label><select name="platform">${options(PLATFORMS, a.platform || 'facebook')}</select></div>
      <div class="field"><label>Handle / page name *</label><input name="handle" required value="${a.handle || ''}" placeholder="@SenKatung"></div></div>
    <div class="field"><label>Link</label><input name="url" type="url" value="${a.url || ''}" placeholder="https://"></div>
    <div class="row"><div class="field"><label>Type</label><select name="kind">${options([['official', 'Official campaign page'], ['lga_page', 'LGA page'], ['support_group', 'Support group'], ['influencer', 'Allied influencer']], a.kind || 'official')}</select></div>
      <div class="field"><label>LGA</label><select name="lga_id">${options(state.lgas, a.lga_id, { blank: 'District-wide' })}</select></div>
      <div class="field"><label>Managed by</label><select name="managed_by">${options(users.map((u) => [u.id, u.full_name]), a.managed_by, { blank: '—' })}</select></div></div>
    <label class="check"><input type="checkbox" name="active" ${a.active === 0 ? '' : raw('checked')}>Active</label>
    <div class="field"><label>Notes</label><input name="notes" value="${a.notes || ''}" placeholder="Who holds admin access, recovery email owner, etc."></div>
    <button class="primary">Save</button></form>`, { onClose: done });
  $('#ea', d).onsubmit = async (e) => {
    e.preventDefault();
    try { await api(a.id ? `/social/accounts/${a.id}` : '/social/accounts', { method: a.id ? 'PATCH' : 'POST', body: formData(e.target) }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  };
}
function recordMetrics(a, done) {
  const d = modal(`Figures — ${pname(a.platform)} ${a.handle}`, html`<form id="rm">
    <div class="field"><label>Date *</label><input type="date" name="date" value="${today()}" max="${today()}" required></div>
    <div class="row">${['followers', 'reach', 'impressions', 'engagements', 'video_views'].map((k) => html`<div class="field"><label>${fmt.label(k)}</label><input type="number" min="0" name="${k}" inputmode="numeric"></div>`)}</div>
    <p class="hint">Leave a box empty if the platform does not give that figure. Saving the same date again updates it.</p>
    <button class="primary">Save</button></form>`, { onClose: done });
  $('#rm', d).onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/social/metrics', { method: 'POST', body: { ...formData(e.target), account_id: a.id } }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  };
}
