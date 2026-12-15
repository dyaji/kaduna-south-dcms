import { api, html, raw, render, $, $$, fmt, pill, modal, formData, options, toast, fail, state, readFileText } from '../lib.js';

const ROLES = [['admin', 'Administrator (ICT Directorate)'], ['social', 'Social media team'], ['outreach', 'Outreach (SMS/WhatsApp)'], ['field_coord', 'Field coordinator'], ['canvasser', 'Canvasser'], ['council', 'Campaign Council (view only)']];

export default async function admin(main, [tab = 'golive']) {
  const tabs = [['golive', 'Go-live checklist'], ['users', 'Users'], ['settings', 'Settings'], ['geo', 'Geography'], ['integration', 'EMS & Situation Room'], ['audit', 'Audit log']];
  render(main, html`<div class="topbar"><div><h1>Administration</h1><div class="muted">Directorate of ICT &amp; Digital Campaign</div></div></div>
    <nav class="tabs">${tabs.map(([k, l]) => html`<a href="#/admin/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`)}</nav><div id="tab"></div>`);
  const el = $('#tab');
  return ({ golive, users, settings, geo, integration, audit }[tab] || users)(el);
}

async function golive(el) {
  const r = await api('/admin/readiness');
  const row = (c) => html`<tr><td>${c.ok ? html`<span class="pill good">Done</span>` : c.level === 'blocker' ? html`<span class="pill critical">Must fix</span>` : html`<span class="pill warning">Should fix</span>`}</td>
    <td><strong>${c.title}</strong>${c.fix ? html`<div class="small muted">${c.fix}</div>` : ''}</td></tr>`;
  render(el, html`${r.ready ? html`<div class="banner warn" style="background:var(--accent-soft);border-color:var(--accent);color:inherit">✓ Every launch requirement is met.</div>`
      : html`<div class="banner crit">${r.blockers} item${r.blockers > 1 ? 's' : ''} must be fixed before launch.</div>`}
    <div class="card tablewrap"><table><tbody>${r.checks.filter((c) => !c.ok).concat(r.checks.filter((c) => c.ok)).map(row)}</tbody></table></div>
    <p class="muted small">See docs/GO-LIVE.md for the full launch plan.</p>`);
}

async function users(el) {
  const rows = await api('/admin/users');
  render(el, html`<div class="actions" style="justify-content:flex-end;margin-bottom:.75rem"><button class="primary" data-new>+ Add user</button></div>
    <div class="card tablewrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>LGA limit</th><th>Last sign-in</th><th>Status</th></tr></thead><tbody>
    ${rows.map((u) => html`<tr class="click" data-id="${u.id}"><td>${u.full_name}<div class="muted small">${fmt.phone(u.phone)}</div></td><td>${u.username}</td><td>${ROLES.find((r) => r[0] === u.role)?.[1]}</td><td>${u.lga_name || 'All'}</td><td class="small">${fmt.dt(u.last_login_at)}</td><td>${u.active ? pill('approved') : html`<span class="pill plain">Disabled</span>`}</td></tr>`)}</tbody></table></div>
    <p class="muted small">Setting an LGA limits a coordinator or canvasser to that LGA's people and reports.</p>`);
  const reload = () => users(el);
  $('[data-new]', el).onclick = () => editUser({}, reload);
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = () => editUser(rows.find((u) => String(u.id) === tr.dataset.id), reload)));
}
function editUser(u, done) {
  const d = modal(u.id ? u.full_name : 'Add user', html`<form id="uf">
    <div class="row"><div class="field"><label>Full name *</label><input name="full_name" required value="${u.full_name || ''}"></div>
      <div class="field"><label>Username *</label><input name="username" required value="${u.username || ''}" ${u.id ? raw('disabled') : ''} autocomplete="off"></div></div>
    <div class="row"><div class="field"><label>Role *</label><select name="role">${options(ROLES, u.role || 'canvasser')}</select></div>
      <div class="field"><label>LGA limit</label><select name="lga_id">${options(state.lgas, u.lga_id, { blank: 'All LGAs' })}</select></div>
      <div class="field"><label>Phone</label><input name="phone" inputmode="tel" value="${u.phone ? fmt.phone(u.phone) : ''}"></div></div>
    <div class="field"><label>${u.id ? 'New password (leave empty to keep)' : 'Password *'}</label><input name="password" type="password" minlength="10" ${u.id ? '' : raw('required')} autocomplete="new-password"><div class="hint">At least 10 characters. Share it privately; ask them to change it.</div></div>
    ${u.id ? html`<label class="check"><input type="checkbox" name="active" ${u.active ? raw('checked') : ''}>Account active (untick to lock someone out immediately)</label>` : ''}
    <button class="primary">Save</button></form>`, { onClose: done });
  $('#uf', d).onsubmit = async (e) => {
    e.preventDefault(); const b = formData(e.target); if (!b.password) delete b.password;
    try { await api(u.id ? `/admin/users/${u.id}` : '/admin/users', { method: u.id ? 'PATCH' : 'POST', body: b }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  };
}

async function settings(el) {
  const { settings: s, silence_windows: w, live } = await api('/admin/settings');
  const sla = JSON.parse(s.incident_sla_minutes || '{}');
  render(el, html`<form id="sf" class="card" style="max-width:760px">
    <h2>Campaign</h2>
    <div class="field"><label>Campaign name</label><input name="campaign_name" value="${s.campaign_name}"></div>
    <div class="field"><label>Election date(s)</label><input name="election_date" value="${s.election_date}" placeholder="YYYY-MM-DD"><div class="hint">As fixed by INEC. Separate several polls with commas. Used for the campaign silence period.</div></div>
    <div class="row"><div class="field"><label>Silence starts (hours before election day)</label><input type="number" min="0" name="silence_hours_before" value="${s.silence_hours_before}"></div>
      <div class="field"><label>Silence ends (hour on election day, WAT)</label><input type="number" min="0" max="23" name="poll_close_hour" value="${s.poll_close_hour}"></div>
      <div class="field"><label>Message types allowed in silence</label><input name="silence_allowed_categories" value="${s.silence_allowed_categories}"></div></div>
    ${w.length ? html`<p class="small muted">Silence windows: ${w.map((x) => `${fmt.dt(x.start)} → ${fmt.dt(x.end)}`).join('; ')}</p>` : ''}
    <h2 style="margin-top:1rem">Messaging</h2>
    <div class="row"><div class="field"><label>SMS gateway</label><select name="sms_provider">${options([['none', 'Not connected'], ...(live ? [] : [['console', 'Training mode (no delivery)']]), ['termii', 'Termii'], ['africastalking', "Africa's Talking"]], s.sms_provider)}</select></div></div>
    <p class="hint">There is no bulk WhatsApp: Meta's WhatsApp Business policy does not allow political campaigns on its business platform. Use the campaign's WhatsApp Channel (Social media) and ward WhatsApp groups run by coordinators.</p>
    <div class="row"><div class="field"><label>SMS sender ID</label><input name="sms_sender_id" value="${s.sms_sender_id}" maxlength="11"><div class="hint">Must be registered with the gateway (NCC rules).</div></div>
      <div class="field"><label>Opt-out footer on every SMS</label><input name="sms_opt_out_footer" value="${s.sms_opt_out_footer}"></div>
      <div class="field"><label>Send rate (messages / minute)</label><input type="number" min="1" name="send_rate_per_minute" value="${s.send_rate_per_minute}"></div></div>
    <p class="hint">Gateway API keys are set as server environment variables, never here. See docs/DEPLOYMENT.md.</p>
    <h2 style="margin-top:1rem">Rapid response targets (minutes to first response)</h2>
    <div class="row">${['critical', 'high', 'medium', 'low'].map((k) => html`<div class="field"><label>${fmt.label(k)}</label><input type="number" min="1" data-sla="${k}" value="${sla[k] ?? ''}"></div>`)}</div>
    <button class="primary">Save settings</button></form>`);
  $('#sf', el).onsubmit = async (e) => {
    e.preventDefault(); const b = formData(e.target);
    const out = {}; $$('[data-sla]', el).forEach((i) => { out[i.dataset.sla] = Number(i.value); });
    b.incident_sla_minutes = JSON.stringify(out);
    try { await api('/admin/settings', { method: 'PUT', body: b }); toast('Settings saved'); const s2 = await api('/admin/settings'); state.settings = s2.settings; state.silence = s2.silence_active; settings(el); } catch (err) { fail(err); }
  };
}

async function geo(el) {
  const lgas = await api('/geo/lgas');
  render(el, html`<div class="grid g2"><div class="card"><h2>Kaduna South Senatorial District</h2><table><thead><tr><th>LGA</th><th class="r">Wards</th><th class="r">Polling units</th></tr></thead><tbody>
      ${lgas.map((l) => html`<tr><td>${l.name}</td><td class="r">${l.wards}</td><td class="r">${l.pus}</td></tr>`)}
      <tr><th>Total</th><th class="r">${lgas.reduce((a, l) => a + l.wards, 0)}</th><th class="r">${lgas.reduce((a, l) => a + l.pus, 0)}</th></tr></tbody></table></div>
    <div class="card"><h2>Import wards &amp; polling units</h2>
      <p class="small">Load the INEC register of wards (registration areas) and polling units. CSV columns: <code>lga, ward, ward_code, pu, pu_code, registered_voters</code>. Re-importing updates codes and voter numbers without creating duplicates.</p>
      <form id="gi"><input type="file" accept=".csv,text/csv" name="f" required><button class="primary" style="margin-top:.6rem">Import</button></form><div id="gr"></div></div></div>`);
  $('#gi', el).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/geo/import', { method: 'POST', body: { csv: await readFileText(e.target.f.files[0]) } });
      toast(`${r.wards_created} wards and ${r.pus_created} polling units added`);
      const lg = await api('/geo/lgas'); state.lgas = lg;
      geo(el).then(() => render($('#gr', el), html`<p>${r.rows} rows read. ${r.error_count} problems.</p>${r.errors.length ? html`<ul class="small">${r.errors.map((x) => html`<li>Line ${x.line}: ${x.error}</li>`)}</ul>` : ''}`));
    } catch (err) { fail(err); }
  };
}

async function integration(el) {
  const [keys, hooks, meta, deliveries] = await Promise.all([api('/integration/keys'), api('/integration/webhooks'), api('/integration/scopes'), api('/integration/deliveries')]);
  render(el, html`<p class="muted">The DCMS runs on its own. These connections let the Election Management System (EMS) and the Situation Room read from it and receive alerts. See docs/INTEGRATION.md for the API.</p>
    <div class="card"><div class="chart-head"><h2>API keys (systems reading from DCMS)</h2><button class="primary" data-nk>+ New key</button></div>
      ${keys.length ? html`<table><thead><tr><th>System</th><th>Key</th><th>Scopes</th><th>Last used</th><th></th></tr></thead><tbody>${keys.map((k) => html`<tr><td>${k.name}</td><td class="num">${k.key_prefix}…</td><td class="small">${k.scopes.split(',').join(', ')}</td><td class="small">${fmt.dt(k.last_used_at)}</td>
        <td>${k.active ? html`<button class="link" data-rv="${k.id}">Revoke</button>` : html`<span class="pill plain">Revoked</span>`}</td></tr>`)}</tbody></table>` : html`<p class="muted">No keys yet.</p>`}</div>
    <div class="card"><div class="chart-head"><h2>Webhooks (alerts DCMS sends out)</h2><button class="primary" data-nw>+ New webhook</button></div>
      ${hooks.length ? html`<table><thead><tr><th>Receiver</th><th>URL</th><th>Events</th><th class="r">Pending</th><th class="r">Failed</th><th></th></tr></thead><tbody>${hooks.map((w) => html`<tr><td>${w.name}</td><td class="small">${w.url}</td><td class="small">${w.events.split(',').join(', ')}</td><td class="r">${w.pending}</td><td class="r">${w.failed}</td>
        <td><button class="link" data-tw="${w.id}">Send test</button> · <button class="link" data-aw="${w.id}" data-on="${w.active ? 0 : 1}">${w.active ? 'Pause' : 'Resume'}</button></td></tr>`)}</tbody></table>` : html`<p class="muted">No webhooks yet.</p>`}</div>
    <div class="card"><h2>Recent deliveries</h2>${deliveries.length ? html`<div class="tablewrap"><table><thead><tr><th>When</th><th>Receiver</th><th>Event</th><th>Status</th><th class="r">Tries</th><th>Last error</th></tr></thead><tbody>
      ${deliveries.map((x) => html`<tr><td class="small">${fmt.dt(x.created_at)}</td><td>${x.name}</td><td class="small">${x.event}</td><td>${pill(x.status === 'pending' ? 'queued' : x.status)}</td><td class="r">${x.attempts}</td><td class="small muted">${x.last_error || ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">Nothing sent yet.</p>`}</div>`);
  const reload = () => integration(el);
  $('[data-nk]', el).onclick = () => {
    const d = modal('New API key', html`<form id="kf"><div class="field"><label>System *</label><input name="name" required placeholder="EMS production"></div>
      <div class="field"><label>Allowed to</label>${meta.scopes.map((s) => html`<label class="check"><input type="checkbox" name="scopes" data-multi="1" value="${s}">${s}</label>`)}</div>
      <button class="primary">Create key</button></form><div id="kr"></div>`, { onClose: reload });
    $('#kf', d).onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/integration/keys', { method: 'POST', body: formData(e.target) });
        render($('#kr', d), html`<div class="banner warn" style="margin-top:1rem;display:block"><strong>Copy this key now — it will not be shown again:</strong><br><code style="word-break:break-all">${r.key}</code></div>`); e.target.remove();
      } catch (err) { fail(err); }
    };
  };
  $('[data-nw]', el).onclick = () => {
    const d = modal('New webhook', html`<form id="wf"><div class="field"><label>Receiver *</label><input name="name" required placeholder="Situation Room"></div>
      <div class="field"><label>URL *</label><input name="url" type="url" required placeholder="https://"></div>
      <div class="field"><label>Events (none ticked = all)</label>${meta.events.map((ev) => html`<label class="check"><input type="checkbox" name="events" data-multi="1" value="${ev}">${ev}</label>`)}</div>
      <button class="primary">Create webhook</button></form><div id="wr"></div>`, { onClose: reload });
    $('#wf', d).onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/integration/webhooks', { method: 'POST', body: formData(e.target) });
        render($('#wr', d), html`<div class="banner warn" style="margin-top:1rem;display:block"><strong>Signing secret — give it to the receiving system now; it will not be shown again:</strong><br><code style="word-break:break-all">${r.secret}</code></div>`); e.target.remove();
      } catch (err) { fail(err); }
    };
  };
  $$('[data-rv]', el).forEach((b) => (b.onclick = async () => { if (!confirm('Revoke this key? The system using it stops working at once.')) return; try { await api(`/integration/keys/${b.dataset.rv}/revoke`, { method: 'POST' }); reload(); } catch (e) { fail(e); } }));
  $$('[data-tw]', el).forEach((b) => (b.onclick = async () => { try { await api(`/integration/webhooks/${b.dataset.tw}/test`, { method: 'POST' }); toast('Test queued; it goes out within 10 seconds'); } catch (e) { fail(e); } }));
  $$('[data-aw]', el).forEach((b) => (b.onclick = async () => { try { await api(`/integration/webhooks/${b.dataset.aw}`, { method: 'PATCH', body: { active: b.dataset.on === '1' } }); reload(); } catch (e) { fail(e); } }));
}

async function audit(el, before) {
  const rows = await api('/admin/audit?limit=100' + (before ? `&before=${before}` : ''));
  render(el, html`<div class="card tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead><tbody>
    ${rows.map((r) => html`<tr><td class="small">${fmt.dt(r.at)}</td><td class="small">${r.actor}</td><td>${r.action}</td><td class="small">${r.entity || ''} ${r.entity_id || ''}</td><td class="small muted" style="max-width:420px;word-break:break-word">${r.detail || ''}</td></tr>`)}</tbody></table>
    ${rows.length === 100 ? html`<button data-more style="margin-top:.6rem">Older ›</button>` : ''}</div>`);
  $('[data-more]', el)?.addEventListener('click', () => audit(el, rows[rows.length - 1].id));
}
