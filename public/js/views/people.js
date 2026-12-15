import { api, html, raw, render, $, $$, fmt, pill, modal, formData, options, toast, fail, state, can, geoFields, wireGeo, download, readFileText } from '../lib.js';

const ROLES = [['supporter', 'Supporter'], ['volunteer', 'Volunteer'], ['canvasser', 'Canvasser'], ['ward_coordinator', 'Ward coordinator'], ['lga_coordinator', 'LGA coordinator'], ['pu_agent', 'Polling unit agent']];
const AGENT = [['nominated', 'Nominated'], ['trained', 'Trained'], ['accredited', 'Accredited by INEC'], ['deployed', 'Deployed']];
const AGES = ['18-24', '25-34', '35-44', '45-54', '55+'];

export default async function people(main, [tab = 'list']) {
  const mgr = can('field_coord');
  const tabs = [['list', 'Database'], ...(mgr ? [['coverage', 'PU agent coverage']] : [])];
  render(main, html`<div class="topbar"><div><h1>Supporters, volunteers &amp; agents</h1><div class="muted">${state.me.role === 'canvasser' ? 'People you have registered' : 'Ward and polling unit structure across the district'}</div></div>
    <div class="actions">${mgr ? html`<button data-imp>Import CSV</button><button data-exp>Export CSV</button>` : ''}${can('field_coord', 'canvasser') ? html`<button class="primary" data-new>+ Register person</button>` : ''}</div></div>
    ${tabs.length > 1 ? html`<nav class="tabs">${tabs.map(([k, l]) => html`<a href="#/people/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`)}</nav>` : ''}<div id="tab"></div>`);
  const el = $('#tab');
  $('[data-new]', main)?.addEventListener('click', () => edit({}, () => list(el)));
  $('[data-imp]', main)?.addEventListener('click', () => importCsv(() => list(el)));
  $('[data-exp]', main)?.addEventListener('click', () => download('/people/export.csv?' + new URLSearchParams(lastFilter)));
  if (tab === 'coverage' && mgr) return coverage(el);
  return list(el);
}

let lastFilter = {};
async function list(el, offset = 0) {
  if (!$('#pf', el)) {
    render(el, html`<form class="filters" id="pf">
      <div><label>Search</label><input type="search" name="q" placeholder="Name or phone"></div>
      ${geoFields({}, { pu: false })}
      <div><label>Role</label><select name="role">${options(ROLES, '', { blank: 'All roles' })}</select></div>
      <div><label>Can message</label><select name="consent">${options([['sms', 'SMS consent'], ['whatsapp', 'WhatsApp group consent'], ['none', 'No consent / opted out']], '', { blank: 'Anyone' })}</select></div>
    </form><div id="pl"></div>`);
    await wireGeo(el);
    let t; $('#pf', el).oninput = () => { clearTimeout(t); t = setTimeout(() => list(el), 300); };
    $('#pf', el).onchange = () => list(el);
    $('#pf', el).onsubmit = (e) => e.preventDefault();
  }
  lastFilter = Object.fromEntries(Object.entries(formData($('#pf', el))).filter(([, v]) => v));
  const q = new URLSearchParams({ ...lastFilter, offset, limit: 50 });
  let r; try { r = await api('/people?' + q); } catch (e) { return fail(e); }
  render($('#pl', el), html`<div class="card tablewrap"><p class="muted small" style="margin-top:0">${fmt.n(r.total)} people</p>
    ${r.rows.length ? html`<table><thead><tr><th>Name</th><th>Phone</th><th>Role</th><th>LGA / ward</th><th>Polling unit</th><th>Messages</th><th>Added</th></tr></thead><tbody>
    ${r.rows.map((p) => html`<tr class="click" data-id="${p.id}"><td>${p.full_name}${p.tags ? html`<div class="muted small">${p.tags.split(',').join(' · ')}</div>` : ''}</td><td class="num">${fmt.phone(p.phone)}</td>
      <td>${fmt.label(p.role)}${p.role === 'pu_agent' ? html`<div>${pill(p.agent_status)}</div>` : ''}</td><td>${p.lga_name || '—'}<div class="muted small">${p.ward_name || ''}</div></td>
      <td class="small">${p.pu_code ? p.pu_code + ' ' : ''}${p.pu_name || '—'}</td>
      <td class="small">${p.opted_out_at ? html`<span class="pill critical">Opted out</span>` : [p.consent_sms ? 'SMS' : '', p.consent_whatsapp ? 'WA groups' : ''].filter(Boolean).join(' + ') || html`<span class="muted">No consent</span>`}</td>
      <td class="small">${fmt.date(p.created_at)}</td></tr>`)}</tbody></table>` : html`<div class="empty">No one matches.</div>`}
    <div class="actions" style="margin-top:.75rem">${offset > 0 ? html`<button data-pg="${Math.max(0, offset - 50)}">‹ Previous</button>` : ''}${offset + 50 < r.total ? html`<button data-pg="${offset + 50}">Next ›</button>` : ''}</div></div>`);
  $$('[data-pg]', el).forEach((b) => (b.onclick = () => list(el, Number(b.dataset.pg))));
  $$('tr[data-id]', el).forEach((tr) => (tr.onclick = async () => edit(await api(`/people/${tr.dataset.id}`), () => list(el, offset))));
}

function edit(p, done) {
  const canEdit = can('field_coord') || (state.me.role === 'canvasser' && (!p.id || p.registered_by === state.me.id));
  const d = modal(p.id ? p.full_name : 'Register a supporter or volunteer', html`<form id="pe">
    <div class="row"><div class="field"><label>Full name *</label><input name="full_name" required value="${p.full_name || ''}" autocomplete="off"></div>
      <div class="field"><label>Phone *</label><input name="phone" required inputmode="tel" value="${p.phone ? fmt.phone(p.phone) : ''}" placeholder="0803 123 4567"></div></div>
    <div class="row"><div class="field"><label>Gender</label><select name="gender">${options([['F', 'Female'], ['M', 'Male']], p.gender, { blank: '—' })}</select></div>
      <div class="field"><label>Age</label><select name="age_band">${options(AGES.map((a) => [a, a]), p.age_band, { blank: '—' })}</select></div>
      <div class="field"><label>Has PVC?</label><select name="has_pvc">${options([['1', 'Yes'], ['0', 'No']], p.has_pvc == null ? '' : String(p.has_pvc), { blank: 'Not asked' })}</select></div></div>
    ${geoFields(p)}
    <div class="row"><div class="field"><label>Role</label><select name="role">${options(state.me.role === 'canvasser' ? ROLES.slice(0, 2) : ROLES, p.role || 'supporter')}</select></div>
      <div class="field" data-agent><label>Agent status</label><select name="agent_status">${options(AGENT, p.agent_status || 'nominated')}</select></div>
      <div class="field"><label>Occupation</label><input name="occupation" value="${p.occupation || ''}"></div></div>
    <div class="field"><label>Tags</label><input name="tags" value="${p.tags || ''}" placeholder="youth, women, farmers"><div class="hint">Comma-separated. Use them to target messages.</div></div>
    <fieldset style="border:1px solid var(--line);border-radius:8px;padding:.6rem .8rem;margin:0 0 .8rem"><legend class="small"><strong>Consent to receive campaign messages</strong></legend>
      <label class="check"><input type="checkbox" name="consent_sms" ${p.consent_sms ? raw('checked') : ''}>Agreed to receive SMS from the SMK 2027 campaign</label>
      <label class="check"><input type="checkbox" name="consent_whatsapp" ${p.consent_whatsapp ? raw('checked') : ''}>Agreed to be added to the campaign's WhatsApp groups</label>
      <div class="hint">Only tick if the person said yes. They can reply STOP at any time.${p.opted_out_at ? html` <strong>Opted out on ${fmt.date(p.opted_out_at)}</strong> — ticking again records fresh consent.` : ''}${p.consent_at ? ` Consent recorded ${fmt.date(p.consent_at)} (${p.consent_source || 'form'}).` : ''}</div></fieldset>
    <div class="field"><label>Notes</label><textarea name="notes" rows="2">${p.notes || ''}</textarea></div>
    ${canEdit ? html`<div class="actions"><button class="primary">${p.id ? 'Save changes' : 'Register'}</button>${p.id && state.me.role === 'admin' ? html`<button type="button" class="danger" data-del>Erase record</button>` : ''}</div>` : ''}
    ${p.messages?.length ? html`<h3 style="margin-top:1rem">Recent messages</h3><ul class="small">${p.messages.map((m) => html`<li>${m.channel.toUpperCase()} · campaign #${m.campaign_id} · ${pill(m.status)} ${fmt.dt(m.sent_at)}</li>`)}</ul>` : ''}
  </form>`, { onClose: done });
  wireGeo(d);
  const role = $('[name=role]', d); const ag = $('[data-agent]', d);
  const sync = () => ag.classList.toggle('hidden', role.value !== 'pu_agent'); role.onchange = sync; sync();
  $('#pe', d).onsubmit = async (e) => {
    e.preventDefault(); const b = formData(e.target);
    try {
      if (p.id) await api(`/people/${p.id}`, { method: 'PATCH', body: b }); else await api('/people', { method: 'POST', body: b });
      toast(p.id ? 'Saved' : 'Registered'); d.close();
    } catch (err) { fail(err); }
  };
  $('[data-del]', d)?.addEventListener('click', async () => {
    const reason = prompt('Erasing removes this person and blanks their number from message logs. Reason (e.g. data-subject request):');
    if (!reason) return;
    try { await api(`/people/${p.id}`, { method: 'DELETE', body: { reason } }); toast('Erased'); d.close(); } catch (err) { fail(err); }
  });
}

function importCsv(done) {
  const d = modal('Import supporters', html`<p class="small">CSV with a header row. Columns: <code>full_name, phone, lga, ward, pu_code</code> (or <code>pu</code>), <code>role, gender, age_band, tags, has_pvc, occupation, agent_status, consent_sms, consent_whatsapp</code>.</p>
    <p class="small"><strong>Consent:</strong> put <code>yes</code> in the consent columns only for people who agreed to receive messages from the campaign. Without it they stay on the database but are never messaged.</p>
    <form id="ic"><input type="file" name="f" accept=".csv,text/csv" required>
      <label class="check" style="margin-top:.6rem"><input type="checkbox" name="update">Update people already on the database (matched by phone)</label>
      <button class="primary" style="margin-top:.6rem">Import</button></form><div id="ir"></div>`, { onClose: done });
  $('#ic', d).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/people/import', { method: 'POST', body: { csv: await readFileText(e.target.f.files[0]), on_duplicate: e.target.update.checked ? 'update' : 'skip' } });
      render($('#ir', d), html`<p><strong>${r.created}</strong> added, <strong>${r.updated}</strong> updated, ${r.skipped} already on file, ${r.error_count} with problems.</p>
        ${r.errors.length ? html`<ul class="small">${r.errors.map((x) => html`<li>Line ${x.line}: ${x.error}</li>`)}</ul>` : ''}`);
    } catch (err) { fail(err); }
  };
}

async function coverage(el) {
  const rows = await api('/people/agent-coverage');
  const byLga = {};
  rows.forEach((r) => { const l = (byLga[r.lga] ||= { pus: 0, covered: 0, accredited: 0, wards: [] }); l.pus += r.pus; l.covered += r.covered; l.accredited += r.accredited; l.wards.push(r); });
  if (!rows.length) return render(el, html`<div class="empty">No wards or polling units loaded yet. An administrator can import the INEC polling unit list under Administration → Geography.</div>`);
  render(el, html`${Object.entries(byLga).map(([lga, l]) => html`<div class="card"><div class="chart-head"><h3>${lga}</h3><span class="muted small num">${l.covered} of ${l.pus} PUs have an agent (${fmt.pct(l.covered, l.pus)}) · ${l.accredited} accredited</span></div>
    <div class="tablewrap"><table><thead><tr><th>Ward</th><th class="r">PUs</th><th class="r">With agent</th><th class="r">Accredited</th><th class="r">Gap</th></tr></thead><tbody>
    ${l.wards.map((w) => html`<tr><td>${w.ward}</td><td class="r">${w.pus}</td><td class="r">${w.covered}</td><td class="r">${w.accredited}</td><td class="r">${w.pus - w.covered ? html`<span class="overdue">${w.pus - w.covered}</span>` : '✓'}</td></tr>`)}</tbody></table></div></div>`)}`);
}
