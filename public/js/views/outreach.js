import { api, html, raw, render, $, $$, fmt, pill, modal, formData, options, toast, fail, state, can, wards } from '../lib.js';

const CATS = [['mobilisation', 'Mobilisation (rallies, events)'], ['reminder', 'Reminder (PVC collection, voting day)'], ['agent_logistics', 'Agent logistics (PU agents only)'], ['general', 'General update']];
const ROLES = [['supporter', 'Supporters'], ['volunteer', 'Volunteers'], ['canvasser', 'Canvassers'], ['ward_coordinator', 'Ward coordinators'], ['lga_coordinator', 'LGA coordinators'], ['pu_agent', 'PU agents']];

export default async function outreach(main, [tab = 'campaigns']) {
  const st = await api('/outreach/status');
  render(main, html`<div class="topbar"><div><h1>Bulk SMS &amp; WhatsApp</h1><div class="muted">Outreach to consenting supporters by LGA, ward and role</div></div>
    ${can('outreach') ? html`<button class="primary" data-new>+ New message</button>` : ''}</div>
    ${st.silence_active ? html`<div class="banner warn" role="status">⚠ Campaign silence period (Electoral Act 2022, s.94) for the ${fmt.date(st.silence_active.date)} poll until ${fmt.dt(st.silence_active.end)}. Only “${st.allowed_in_silence.replace(/_/g, ' ')}” messages can be sent; anything else waits.</div>` : ''}
    ${st.sms_provider === 'console' || st.whatsapp_provider === 'console' ? html`<div class="banner warn">Training mode: ${[st.sms_provider === 'console' ? 'SMS' : '', st.whatsapp_provider === 'console' ? 'WhatsApp' : ''].filter(Boolean).join(' and ')} messages are recorded but not delivered. An administrator connects a gateway in Administration → Settings.</div>` : ''}
    <div class="tiles">
      <div class="tile"><div class="label">Reachable by SMS</div><div class="value">${fmt.n(st.reachable.sms || 0)}</div><div class="sub">consented, not opted out</div></div>
      <div class="tile"><div class="label">Reachable on WhatsApp</div><div class="value">${fmt.n(st.reachable.whatsapp || 0)}</div><div class="sub">consented, not opted out</div></div>
      <div class="tile"><div class="label">Opted out</div><div class="value">${fmt.n(st.reachable.opted_out || 0)}</div><div class="sub">replied STOP</div></div>
      <div class="tile"><div class="label">Sender ID</div><div class="value" style="font-size:1.2rem">${st.sender_id}</div><div class="sub">SMS via ${st.sms_provider} · WhatsApp via ${st.whatsapp_provider}</div></div>
    </div>
    <nav class="tabs"><a href="#/outreach/campaigns" class="${tab === 'campaigns' ? 'active' : ''}">Campaigns</a>${can('outreach') ? html`<a href="#/outreach/inbound" class="${tab === 'inbound' ? 'active' : ''}">Replies &amp; opt-outs</a>` : ''}</nav><div id="tab"></div>`);
  const el = $('#tab');
  $('[data-new]', main)?.addEventListener('click', () => compose({}, () => campaigns(el)));
  if (tab === 'inbound') return inbound(el);
  return campaigns(el);
}

async function campaigns(el) {
  const rows = await api('/outreach/campaigns');
  render(el, html`<div class="card tablewrap">${rows.length ? html`<table><thead><tr><th>Campaign</th><th>Channel</th><th>Type</th><th>Status</th><th class="r">Recipients</th><th class="r">Sent</th><th class="r">Delivered</th><th class="r">Failed</th><th>When</th></tr></thead><tbody>
    ${rows.map((c) => html`<tr class="click" data-id="${c.id}"><td>${c.name}<div class="muted small">by ${c.creator_name || '—'}${c.approver_name ? ' · approved by ' + c.approver_name : ''}</div></td><td>${c.channel === 'sms' ? 'SMS' : 'WhatsApp'}</td><td>${fmt.label(c.category)}</td><td>${pill(c.status)}</td>
      <td class="r">${fmt.n(c.recipient_count)}</td><td class="r">${fmt.n((c.stats.sent || 0) + (c.stats.delivered || 0))}</td><td class="r">${fmt.n(c.stats.delivered || 0)}</td><td class="r">${fmt.n(c.stats.failed || 0)}</td>
      <td class="small">${fmt.dt(c.finished_at || c.scheduled_at || c.created_at)}</td></tr>`)}</tbody></table>` : html`<div class="empty">No messages yet.</div>`}</div>`);
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = () => detail(rows.find((c) => String(c.id) === tr.dataset.id), () => campaigns(el))));
}

function compose(c, done) {
  const a = c.audience || {};
  const has = (list, v) => (list || []).map(String).includes(String(v));
  const local = c.scheduled_at ? new Date(new Date(c.scheduled_at).getTime() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : '';
  const d = modal(c.id ? 'Edit message' : 'New bulk message', html`<form id="cf">
    <div class="field"><label>Campaign name *</label><input name="name" required value="${c.name || ''}" placeholder="e.g. Kafanchan rally reminder"></div>
    <div class="row"><div class="field"><label>Channel</label><select name="channel">${options([['sms', 'SMS'], ['whatsapp', 'WhatsApp']], c.channel || 'sms')}</select></div>
      <div class="field"><label>Type</label><select name="category">${options(CATS, c.category || 'mobilisation')}</select></div></div>
    <div data-wa class="row"><div class="field"><label>WhatsApp template name *</label><input name="wa_template" value="${c.wa_template || ''}" placeholder="rally_reminder"><div class="hint">Must already be approved in WhatsApp Manager.</div></div>
      <div class="field"><label>Template language</label><select name="wa_language">${options([['en', 'English'], ['ha', 'Hausa']], c.wa_language || 'en')}</select></div></div>
    <div class="field"><label data-bl>Message *</label><textarea name="body" required rows="4">${c.body || ''}</textarea>
      <div class="hint">Personalise with {first_name}, {ward}, {lga} or {pu}. <span data-bh></span></div></div>
    <h3>Who gets it</h3>
    <div class="field"><label>LGAs</label><div class="row">${state.lgas.map((l) => html`<label class="check"><input type="checkbox" name="lga_ids" data-multi="1" value="${l.id}" ${has(a.lga_ids, l.id) ? raw('checked') : ''}>${l.name}</label>`)}</div><div class="hint">None ticked = all eight LGAs.</div></div>
    <div class="field"><label>Wards</label><select name="ward_ids" multiple size="5" data-sel="${(a.ward_ids || []).join(',')}"></select><div class="hint">Optional. Pick LGAs first; hold Ctrl/⌘ to pick several.</div></div>
    <div class="field"><label>Roles</label><div class="row">${ROLES.map(([v, l]) => html`<label class="check"><input type="checkbox" name="roles" data-multi="1" value="${v}" ${has(a.roles, v) ? raw('checked') : ''}>${l}</label>`)}</div><div class="hint">None ticked = everyone.</div></div>
    <div class="row"><div class="field"><label>Tags</label><input name="tags" value="${(a.tags || []).join(', ')}" placeholder="youth, women"></div>
      <div class="field"><label>Send at</label><input type="datetime-local" name="scheduled_at" value="${local}"><div class="hint">Empty = as soon as it is sent.</div></div></div>
    <div class="card" style="background:var(--surface-2)" id="pv"><span class="muted">Preview loads here…</span></div>
    <button class="primary">${c.id ? 'Save (needs approval again)' : 'Save draft'}</button></form>`, { onClose: done });
  const f = $('#cf', d);
  const wardSel = $('[name=ward_ids]', d);
  async function loadWards() {
    const keep = new Set([...[...wardSel.selectedOptions].map((o) => o.value), ...(wardSel.dataset.sel || '').split(',').filter(Boolean)]);
    wardSel.dataset.sel = '';
    const ids = $$('[name=lga_ids]:checked', d).map((x) => x.value);
    const lists = await Promise.all(ids.map(async (id) => (await wards(id)).map((w) => [w.id, `${state.lgas.find((l) => String(l.id) === id)?.name} — ${w.name}`])));
    render(wardSel, html`${lists.flat().map(([v, l]) => html`<option value="${v}" ${keep.has(String(v)) ? raw('selected') : ''}>${l}</option>`)}`);
  }
  const payload = () => {
    const b = formData(f);
    b.audience = { lga_ids: b.lga_ids, ward_ids: b.ward_ids, roles: b.roles, tags: String(b.tags || '').split(',').map((s) => s.trim()).filter(Boolean) };
    delete b.lga_ids; delete b.ward_ids; delete b.roles; delete b.tags;
    b.scheduled_at = b.scheduled_at ? new Date(b.scheduled_at).toISOString() : null;
    return b;
  };
  let t;
  async function preview() {
    const b = payload(); const wa = b.channel === 'whatsapp';
    $('[data-wa]', d).classList.toggle('hidden', !wa);
    $('[data-bl]', d).textContent = wa ? 'Template values * ({{1}}|{{2}}|…)' : 'Message *';
    $('[data-bh]', d).textContent = wa ? 'Separate the template’s values with |, e.g. {first_name}|Kafanchan|Saturday 10am' : '';
    try {
      const r = await api('/outreach/preview', { method: 'POST', body: b });
      render($('#pv', d), html`<div class="bigcount">${fmt.n(r.recipients)} recipients</div>
        ${r.sms_segments ? html`<div class="muted small">${r.sms_segments} SMS page${r.sms_segments > 1 ? 's' : ''} each · about ${fmt.n(r.sms_units)} SMS units in total</div>` : ''}
        ${r.silence_block ? html`<div class="overdue small">This type of message is blocked during the silence period (until ${fmt.dt(r.silence_block.end)}).</div>` : ''}
        ${r.sample.length ? html`<div class="small muted" style="margin-top:.5rem">Example — to ${r.sample[0].name}:</div><div class="preview-sms">${r.sample[0].body}</div>` : html`<div class="muted small">No consenting supporters match these filters.</div>`}`);
    } catch (e) { render($('#pv', d), html`<span class="muted">${e.message}</span>`); }
  }
  f.addEventListener('input', () => { clearTimeout(t); t = setTimeout(preview, 400); });
  f.addEventListener('change', (e) => { if (e.target.name === 'lga_ids') loadWards().then(preview); });
  loadWards().then(preview);
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api(c.id ? `/outreach/campaigns/${c.id}` : '/outreach/campaigns', { method: c.id ? 'PATCH' : 'POST', body: payload() }); toast('Saved — a second team member must approve it before sending'); d.close(); }
    catch (err) { fail(err); }
  };
}

async function detail(c, done) {
  const team = can('outreach'); const mine = c.created_by === state.me.id;
  const msgs = team && !['draft', 'approved'].includes(c.status) ? await api(`/outreach/campaigns/${c.id}/messages`) : [];
  const d = modal(c.name, html`<div class="actions" style="margin-bottom:.6rem">${pill(c.status)} <span class="pill plain">${c.channel === 'sms' ? 'SMS' : 'WhatsApp'}</span> <span class="pill plain">${fmt.label(c.category)}</span></div>
    ${c.wa_template ? html`<p class="small">Template <code>${c.wa_template}</code> (${c.wa_language})</p>` : ''}
    <div class="preview-sms">${c.body}</div>
    <dl class="kv" style="margin-top:.8rem"><dt>Audience</dt><dd>${describeAudience(c.audience)}</dd><dt>Send at</dt><dd>${c.scheduled_at ? fmt.dt(c.scheduled_at) : 'When sent'}</dd>
      <dt>Written by</dt><dd>${c.creator_name || '—'}</dd><dt>Approved by</dt><dd>${c.approver_name || '—'}</dd>
      ${c.recipient_count != null ? html`<dt>Progress</dt><dd>${['queued', 'sent', 'delivered', 'failed', 'skipped'].map((s) => `${fmt.label(s)} ${fmt.n(c.stats[s] || 0)}`).join(' · ')}</dd>` : ''}</dl>
    ${team ? html`<div class="actions" style="margin-top:1rem">
      ${['draft', 'approved'].includes(c.status) ? html`<button data-edit>Edit</button>` : ''}
      ${c.status === 'draft' ? (mine && state.me.role !== 'admin' ? html`<span class="muted small">Another team member must approve this before it can go out.</span>` : html`<button class="primary" data-a="approve">Approve</button>`) : ''}
      ${c.status === 'approved' ? html`<button class="primary" data-a="send">Send now${c.scheduled_at ? ' (at scheduled time)' : ''}</button>` : ''}
      ${['draft', 'approved', 'queued', 'sending'].includes(c.status) ? html`<button class="danger" data-a="cancel">Cancel</button>` : ''}</div>` : ''}
    ${msgs.length ? html`<h3 style="margin-top:1rem">Messages</h3><div class="tablewrap"><table><thead><tr><th>To</th><th>Status</th><th>Sent</th><th>Note</th></tr></thead><tbody>
      ${msgs.map((m) => html`<tr><td>${m.full_name || ''}<div class="muted small num">${fmt.phone(m.to_phone)}</div></td><td>${pill(m.status)}</td><td class="small">${fmt.dt(m.sent_at)}</td><td class="small muted">${m.error || ''}</td></tr>`)}</tbody></table></div>` : ''}`, { onClose: done });
  $('[data-edit]', d)?.addEventListener('click', () => { d.close(); compose(c, done); });
  $$('[data-a]', d).forEach((b) => (b.onclick = async () => {
    if (b.dataset.a === 'send' && !confirm(`Send “${c.name}” to everyone in the audience now?`)) return;
    try { const r = await api(`/outreach/campaigns/${c.id}/${b.dataset.a}`, { method: 'POST', body: {} }); toast(r.recipients != null ? `Queued for ${fmt.n(r.recipients)} people` : 'Done'); d.close(); } catch (e) { fail(e); }
  }));
}

function describeAudience(a) {
  const parts = [];
  parts.push(a.lga_ids?.length ? a.lga_ids.map((id) => state.lgas.find((l) => l.id === id)?.name).join(', ') : 'All LGAs');
  if (a.ward_ids?.length) parts.push(`${a.ward_ids.length} ward(s)`);
  parts.push(a.roles?.length ? a.roles.map((r) => fmt.label(r)).join(', ') : 'everyone');
  if (a.tags?.length) parts.push('tags: ' + a.tags.join(', '));
  return parts.join(' · ') + ' — consenting, not opted out';
}

async function inbound(el) {
  const rows = await api('/outreach/inbound');
  render(el, html`<div class="card tablewrap">${rows.length ? html`<table><thead><tr><th>When</th><th>From</th><th>Channel</th><th>Message</th><th>Action</th></tr></thead><tbody>
    ${rows.map((r) => html`<tr><td class="small">${fmt.dt(r.at)}</td><td>${r.full_name || ''}<div class="muted small num">${fmt.phone(r.from_phone)}</div></td><td>${r.channel}</td><td>${r.body}</td><td>${r.action ? html`<span class="pill ${r.action === 'opt_out' ? 'critical' : 'good'}">${r.action === 'opt_out' ? 'Opted out' : 'Opted in'}</span>` : ''}</td></tr>`)}</tbody></table>`
    : html`<div class="empty">No replies yet. People who reply STOP are opted out automatically; START or JOIN opts them back in.</div>`}</div>`);
}
