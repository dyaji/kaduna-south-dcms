import { api, html, render, $, $$, fmt, pill, modal, formData, options, toast, fail, state, can, geoFields, wireGeo, today, daysAgo, uuid } from '../lib.js';
import { enqueue, queued, syncQueue, compressImage } from '../offline.js';
import { updateQueueBadge } from '../app.js';

const TYPES = [['door_to_door', 'Door-to-door canvassing'], ['rally', 'Rally / road show'], ['town_hall', 'Town hall'], ['stakeholder_meeting', 'Meeting with leaders / groups'], ['pvc_drive', 'PVC collection drive'], ['agent_training', 'PU agent training'], ['incident', 'Incident / threat (urgent)'], ['other', 'Other']];
const tname = (t) => (TYPES.find((x) => x[0] === t) || [t, fmt.label(t)])[1];

export default async function field(main, [sub]) {
  if (sub === 'new') return form(main);
  return list(main);
}

// ------------------------------------------------------------------ phone form
async function form(main) {
  const photos = [];
  render(main, html`<div class="phone-form"><div class="topbar"><div><h1>New field report</h1><div class="muted">Works without signal — it sends when you are back online.</div></div>
      ${can('field_coord', 'council') || state.me.role === 'canvasser' ? html`<a class="btn" href="#/field">My reports</a>` : ''}</div>
    <div id="q"></div>
    <form id="fr" class="card">
      <div class="field"><label>What did you do? *</label><select name="type" required>${options(TYPES, 'door_to_door')}</select></div>
      ${geoFields({}, { required: true })}
      <div class="field"><label>Date</label><input type="date" name="activity_date" value="${today()}" max="${today()}"></div>
      <div class="row"><div class="field"><label>Households visited</label><input type="number" min="0" inputmode="numeric" name="households_reached" value="0"></div>
        <div class="field"><label>People reached</label><input type="number" min="0" inputmode="numeric" name="people_reached" value="0"></div>
        <div class="field"><label>New supporters signed up</label><input type="number" min="0" inputmode="numeric" name="new_supporters" value="0"></div></div>
      <div class="field"><label>What happened? *</label><textarea name="summary" required placeholder="Where you went, who you met, how people received the message"></textarea></div>
      <div class="field"><label>Issues raised by people</label><textarea name="issues" rows="2" placeholder="Roads, security, water, jobs…"></textarea></div>
      <label class="check"><input type="checkbox" name="urgent">This is urgent — alert the Situation Room (violence, threats, vote buying, materials missing)</label>
      <div class="field" style="margin-top:.6rem"><label>Photos (up to 5)</label><input type="file" accept="image/*" capture="environment" multiple data-ph><div class="photos" data-thumbs></div></div>
      <div class="field"><button type="button" data-gps>📍 Add my location</button> <span class="small muted" data-gpsv></span></div>
      <input type="hidden" name="lat"><input type="hidden" name="lng">
      <button class="primary" style="width:100%;justify-content:center;min-height:48px">Send report</button>
    </form>
    <p class="small"><button class="link" data-online>Seen an attack or fake news online? Report it to the social media team</button></p></div>`);
  const f = $('#fr', main);
  wireGeo(f);
  await showQueue(main);
  $('[data-ph]', f).onchange = async (e) => {
    for (const file of e.target.files) {
      if (photos.length >= 5) { toast('Five photos at most', true); break; }
      try { photos.push(await compressImage(file)); } catch (err) { fail(err); }
    }
    e.target.value = '';
    render($('[data-thumbs]', f), html`${photos.map((p, i) => html`<img src="${p}" alt="Photo ${i + 1}" data-i="${i}" title="Tap to remove">`)}`);
    $$('[data-thumbs] img', f).forEach((img) => (img.onclick = () => { photos.splice(Number(img.dataset.i), 1); img.remove(); }));
  };
  $('[data-gps]', f).onclick = () => {
    if (!navigator.geolocation) return toast('This phone cannot share location', true);
    $('[data-gpsv]', f).textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition((pos) => {
      f.lat.value = pos.coords.latitude.toFixed(6); f.lng.value = pos.coords.longitude.toFixed(6);
      $('[data-gpsv]', f).textContent = `${f.lat.value}, ${f.lng.value} (±${Math.round(pos.coords.accuracy)} m)`;
    }, () => { $('[data-gpsv]', f).textContent = 'Could not get location'; }, { enableHighAccuracy: true, timeout: 15000 });
  };
  $('[data-online]', main).onclick = onlineIncident;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = formData(f);
    const report = { ...b, client_uuid: uuid(), urgent: !!b.urgent, photos };
    await enqueue(report);
    const { sent } = await syncQueue().catch(() => ({ sent: 0 }));
    const left = (await queued()).find((r) => r.client_uuid === report.client_uuid);
    if (!left) toast('Report sent. Thank you!');
    else if (left.error) toast(`Saved on this phone but the server refused it: ${left.error}`, true);
    else toast('No connection — saved on this phone. It will send automatically.');
    updateQueueBadge();
    if (sent || !left || !left.error) form(main);
  };
}

async function showQueue(main) {
  const q = await queued().catch(() => []);
  const box = $('#q', main);
  if (!q.length) return render(box, '');
  render(box, html`<div class="queue-note"><strong>${q.length} report${q.length > 1 ? 's' : ''} waiting on this phone.</strong>
    ${q.some((r) => r.error) ? html`<ul class="small">${q.filter((r) => r.error).map((r) => html`<li>${tname(r.type)} (${r.activity_date}): ${r.error}</li>`)}</ul>` : ''}
    <div><button data-sync>Try sending now</button></div></div>`);
  $('[data-sync]', box).onclick = async () => { const { sent } = await syncQueue(); toast(sent ? `${sent} sent` : 'Still no connection'); updateQueueBadge(); showQueue(main); };
}

function onlineIncident() {
  const d = modal('Report something seen online', html`<form id="oi">
    <div class="field"><label>Where did you see it?</label><select name="platform">${options([['whatsapp_channel', 'WhatsApp'], ['facebook', 'Facebook'], ['x', 'X (Twitter)'], ['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['other', 'Elsewhere']], 'whatsapp_channel')}</select></div>
    <div class="field"><label>Link (if any)</label><input name="url" type="url" placeholder="https://"></div>
    <div class="field"><label>What does it say? *</label><textarea name="summary" required></textarea></div>
    <div class="field"><label>LGA</label><select name="lga_id">${options(state.lgas, state.me.lga_id, { blank: '—' })}</select></div>
    <button class="primary">Send to social media team</button></form>`);
  $('#oi', d).onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/social/incidents', { method: 'POST', body: { ...formData(e.target), category: 'misinformation', severity: 'medium' } }); toast('Sent. Thank you.'); d.close(); } catch (err) { fail(err); }
  };
}

// ------------------------------------------------------------------ list & review
async function list(main) {
  render(main, html`<div class="topbar"><div><h1>Field reports</h1><div class="muted">${state.me.role === 'canvasser' ? 'Reports you have sent' : 'Canvasser reports from across the district'}</div></div>
      ${can('field_coord', 'canvasser') ? html`<a class="btn primary" href="#/field/new">+ New report</a>` : ''}</div>
    <form class="filters" id="ff">
      <div><label>From</label><input type="date" name="from" value="${daysAgo(13)}"></div><div><label>To</label><input type="date" name="to" value="${today()}"></div>
      ${state.me.role !== 'canvasser' ? geoFields({}, { pu: false }) : ''}
      <div><label>Type</label><select name="type">${options(TYPES, '', { blank: 'All' })}</select></div>
      <div><label>Review</label><select name="status">${options([['submitted', 'Not reviewed'], ['verified', 'Verified'], ['flagged', 'Flagged']], '', { blank: 'All' })}</select></div>
      <div><label class="check" style="margin-top:1.6rem"><input type="checkbox" name="urgent" value="1">Urgent only</label></div>
    </form><div id="rl"></div>`);
  const f = $('#ff', main);
  if (state.me.role !== 'canvasser') await wireGeo(f);
  const load = async () => {
    const b = formData(f); if (b.urgent) b.urgent = '1'; else delete b.urgent;
    let r; try { r = await api('/field/reports?' + new URLSearchParams(Object.entries(b).filter(([, v]) => v))); } catch (e) { return fail(e); }
    const tot = r.rows.reduce((a, x) => ({ p: a.p + x.people_reached, h: a.h + x.households_reached }), { p: 0, h: 0 });
    render($('#rl', main), html`<div class="card tablewrap"><p class="muted small" style="margin-top:0">${fmt.n(r.total)} reports${r.rows.length < r.total ? ` (showing latest ${r.rows.length})` : ''} · ${fmt.n(tot.p)} people · ${fmt.n(tot.h)} households</p>
      ${r.rows.length ? html`<table><thead><tr><th>Date</th><th>Activity</th><th>Where</th><th>Canvasser</th><th class="r">People</th><th class="r">Photos</th><th>Review</th></tr></thead><tbody>
      ${r.rows.map((x) => html`<tr class="click" data-id="${x.id}"><td class="small">${fmt.date(x.activity_date)}</td><td>${x.urgent ? html`<span class="pill critical">Urgent</span> ` : ''}${tname(x.type)}<div class="muted small">${x.summary.slice(0, 90)}${x.summary.length > 90 ? '…' : ''}</div></td>
        <td>${x.lga_name}<div class="muted small">${[x.ward_name, x.pu_name].filter(Boolean).join(' · ')}</div></td><td>${x.reporter_name}</td><td class="r">${fmt.n(x.people_reached)}</td><td class="r">${x.photo_count || ''}</td><td>${pill(x.status)}</td></tr>`)}</tbody></table>`
      : html`<div class="empty">No reports for these filters.</div>`}</div>`);
    $$('tr[data-id]', main).forEach((tr) => (tr.onclick = () => detail(tr.dataset.id, load)));
  };
  f.onchange = load; await load();
}

async function detail(id, done) {
  const r = await api(`/field/reports/${id}`);
  const d = modal(`${tname(r.type)} — ${fmt.date(r.activity_date)}`, html`<div class="actions" style="margin-bottom:.5rem">${r.urgent ? html`<span class="pill critical">Urgent</span>` : ''}${pill(r.status)}</div>
    <dl class="kv"><dt>Canvasser</dt><dd>${r.reporter_name}</dd><dt>Where</dt><dd>${[r.lga_name, r.ward_name, r.pu_name].filter(Boolean).join(' · ')}</dd>
      <dt>Reached</dt><dd>${fmt.n(r.people_reached)} people · ${fmt.n(r.households_reached)} households · ${fmt.n(r.new_supporters)} new supporters</dd>
      ${r.lat ? html`<dt>Location</dt><dd><a href="https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=16/${r.lat}/${r.lng}" target="_blank" rel="noopener noreferrer">${r.lat}, ${r.lng}</a></dd>` : ''}
      <dt>Sent</dt><dd>${fmt.dt(r.submitted_at)}</dd></dl>
    <h3 style="margin-top:1rem">Summary</h3><p style="white-space:pre-wrap">${r.summary}</p>
    ${r.issues ? html`<h3>Issues raised</h3><p style="white-space:pre-wrap">${r.issues}</p>` : ''}
    ${r.photos.length ? html`<div class="photos">${r.photos.map((p) => html`<a href="/api/field/photos/${p.id}" target="_blank"><img src="/api/field/photos/${p.id}" alt="Report photo" loading="lazy"></a>`)}</div>` : ''}
    ${r.review_note ? html`<p class="small muted">Review note: ${r.review_note}</p>` : ''}
    ${can('field_coord') ? html`<form id="rv" style="margin-top:1rem"><div class="field"><label>Review note</label><input name="note" value="${r.review_note || ''}"></div>
      <div class="actions"><button class="primary" name="status" value="verified">Verify</button><button class="danger" name="status" value="flagged">Flag</button></div></form>` : ''}`, { onClose: done });
  $('#rv', d)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/field/reports/${r.id}/review`, { method: 'POST', body: { status: e.submitter.value, note: e.target.note.value } }); toast('Saved'); d.close(); } catch (err) { fail(err); }
  });
}
