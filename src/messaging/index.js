'use strict';
const { bad, now } = require('../util');
const webhooks = require('../webhooks');

const PROVIDERS = {
  console: require('./providers/console'),
  termii: require('./providers/termii'),
  africastalking: require('./providers/africastalking'),
};
const live = require('../live');
const MAX_ATTEMPTS = 3;
const OPT_OUT = /^\s*(stop|unsubscribe|end|cancel|quit|opt\s*out|stop\s*smk)\s*[.!]*\s*$/i;
const OPT_IN = /^\s*(start|join|subscribe|smk|yes)\s*[.!]*\s*$/i;

// ---------------------------------------------------------------- campaign silence window
// Electoral Act 2022, s.94(1): campaigning ends 24 hours before the day fixed for the election.
// Times are West Africa Time (UTC+1, no daylight saving).
function silenceWindows(db) {
  const dates = (db.setting('election_date') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const hours = Number(db.setting('silence_hours_before') || 24);
  const close = Number(db.setting('poll_close_hour') || 18);
  return dates.map((d) => {
    const dayStart = Date.parse(`${d}T00:00:00+01:00`);
    return { date: d, start: new Date(dayStart - hours * 3600e3).toISOString(), end: new Date(dayStart + close * 3600e3).toISOString() };
  }).filter((w) => !Number.isNaN(Date.parse(w.start)));
}
function activeSilence(db, at = new Date()) {
  const t = at.toISOString();
  return silenceWindows(db).find((w) => t >= w.start && t < w.end) || null;
}
function categoryAllowedNow(db, category, at) {
  const w = activeSilence(db, at);
  if (!w) return { ok: true };
  const allowed = (db.setting('silence_allowed_categories') || '').split(',').map((s) => s.trim());
  return allowed.includes(category) ? { ok: true, window: w } : { ok: false, window: w };
}

// ---------------------------------------------------------------- audience
function parseAudience(a) {
  const o = typeof a === 'string' ? JSON.parse(a || '{}') : (a || {});
  const ids = (v) => (Array.isArray(v) ? v.map(Number).filter(Number.isInteger) : []);
  const strs = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim().toLowerCase()).filter(Boolean) : []);
  return { lga_ids: ids(o.lga_ids), ward_ids: ids(o.ward_ids), pu_ids: ids(o.pu_ids), roles: strs(o.roles), tags: strs(o.tags), agent_status: strs(o.agent_status) };
}
function audienceQuery(audience, channel, lgaLimit) {
  const a = parseAudience(audience);
  const where = ['p.opted_out_at IS NULL', channel === 'whatsapp' ? 'p.consent_whatsapp = 1' : 'p.consent_sms = 1'];
  const args = [];
  const inList = (col, list) => { where.push(`${col} IN (${list.map(() => '?').join(',')})`); args.push(...list); };
  if (a.lga_ids.length) inList('p.lga_id', a.lga_ids);
  if (a.ward_ids.length) inList('p.ward_id', a.ward_ids);
  if (a.pu_ids.length) inList('p.pu_id', a.pu_ids);
  if (a.roles.length) inList('p.role', a.roles);
  if (a.agent_status.length) inList('p.agent_status', a.agent_status);
  if (a.tags.length) { where.push('(' + a.tags.map(() => "(',' || p.tags || ',') LIKE ?").join(' OR ') + ')'); args.push(...a.tags.map((t) => `%,${t},%`)); }
  if (lgaLimit) { where.push('p.lga_id = ?'); args.push(lgaLimit); }
  return {
    sql: `SELECT p.id, p.full_name, p.phone, l.name AS lga, w.name AS ward, pu.name AS pu
          FROM people p LEFT JOIN lgas l ON l.id = p.lga_id LEFT JOIN wards w ON w.id = p.ward_id LEFT JOIN polling_units pu ON pu.id = p.pu_id
          WHERE ${where.join(' AND ')}`,
    args,
  };
}
function resolveAudience(db, audience, channel, lgaLimit) {
  const q = audienceQuery(audience, channel, lgaLimit);
  return db.prepare(q.sql).all(...q.args);
}

function render(tpl, p) {
  const first = String(p.full_name || '').trim().split(/\s+/)[0] || 'friend';
  const vals = { first_name: first, name: p.full_name || '', lga: p.lga || '', ward: p.ward || '', pu: p.pu || '' };
  return String(tpl).replace(/\{(first_name|name|lga|ward|pu)\}/g, (_, k) => vals[k]);
}
function smsSegments(text) {
  const gsm = /^[\n\r @£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/.test(text);
  const len = [...text].length;
  if (gsm) return len <= 160 ? 1 : Math.ceil(len / 153);
  return len <= 70 ? 1 : Math.ceil(len / 67);
}
function composeBody(db, campaign, person) {
  if (campaign.channel === 'whatsapp') return campaign.body.split('|').map((s) => render(s.trim(), person)).join('|');
  const footer = db.setting('sms_opt_out_footer') ?? '';
  return render(campaign.body, person) + (footer ? ' ' + footer : '');
}

// ---------------------------------------------------------------- queueing
function queueCampaign(db, campaign, { lgaLimit } = {}) {
  if (campaign.status !== 'approved') throw bad('Only an approved campaign can be sent');
  if (campaign.channel !== 'sms') throw bad(WHATSAPP_OFF);
  try { providerFor(db, 'sms'); } catch (e) { throw bad(e.message + '. An administrator connects one in Settings.'); }
  const gate = categoryAllowedNow(db, campaign.category, campaign.scheduled_at ? new Date(campaign.scheduled_at) : new Date());
  if (!gate.ok) throw bad(`Campaign silence period (election of ${gate.window.date}) — only ${db.setting('silence_allowed_categories')} messages may go out until ${gate.window.end}`);
  return db.tx(() => {
    const people = resolveAudience(db, campaign.audience, campaign.channel, lgaLimit);
    const ins = db.prepare('INSERT OR IGNORE INTO messages (campaign_id, person_id, channel, to_phone, body) VALUES (?,?,?,?,?)');
    for (const p of people) ins.run(campaign.id, p.id, campaign.channel, p.phone, composeBody(db, campaign, p));
    db.prepare("UPDATE campaigns SET status='queued', recipient_count=?, scheduled_at=COALESCE(scheduled_at, ?) WHERE id=?")
      .run(people.length, now(), campaign.id);
    return people.length;
  });
}

// Meta's WhatsApp Business Messaging Policy bars political campaigns from the WhatsApp Business
// Platform, so the DCMS sends bulk messages by SMS only.
const WHATSAPP_OFF = "Bulk WhatsApp is switched off: Meta's WhatsApp Business policy does not allow political campaigns to use the WhatsApp Business Platform. Use SMS.";
function providerFor(db, channel) {
  if (channel !== 'sms') throw new Error(WHATSAPP_OFF);
  const name = db.setting('sms_provider') || 'none';
  if (name === 'console' && live.isLive()) throw new Error('Training-mode sending is not allowed on the live system');
  const p = PROVIDERS[name];
  if (!p) throw new Error('No SMS gateway is connected');
  return p;
}

// One pass of the send loop. Called on a timer by the server; tests call it directly.
async function tick(db, { budget } = {}) {
  const t = now();
  db.prepare("UPDATE campaigns SET status='sending', started_at=COALESCE(started_at, ?) WHERE status='queued' AND scheduled_at <= ?").run(t, t);
  const perMin = Number(db.setting('send_rate_per_minute') || 600);
  const limit = budget ?? Math.max(1, Math.ceil(perMin / 30)); // timer runs every 2 s
  const rows = db.prepare(`SELECT m.*, c.category, c.wa_template, c.wa_language FROM messages m JOIN campaigns c ON c.id = m.campaign_id
    WHERE m.status = 'queued' AND c.status = 'sending' ORDER BY m.id LIMIT ?`).all(limit);
  let sent = 0;
  const senderId = db.setting('sms_sender_id') || 'SMK2027';
  for (const m of rows) {
    if (!categoryAllowedNow(db, m.category).ok) continue; // hold until the silence window ends
    try {
      const provider = providerFor(db, m.channel);
      const r = await provider.send({ to: m.to_phone, body: m.body, senderId, params: m.channel === 'whatsapp' ? m.body.split('|') : [], template: m.wa_template, language: m.wa_language });
      db.prepare("UPDATE messages SET status='sent', provider=?, provider_id=?, sent_at=?, attempts=attempts+1, error=NULL WHERE id=?").run(provider.name, r.providerId, now(), m.id);
      sent++;
    } catch (e) {
      const failed = m.attempts + 1 >= MAX_ATTEMPTS;
      db.prepare('UPDATE messages SET status=?, attempts=attempts+1, error=? WHERE id=?').run(failed ? 'failed' : 'queued', String(e.message).slice(0, 300), m.id);
    }
  }
  // close out campaigns with nothing left in the queue
  for (const c of db.prepare("SELECT id, name, channel, recipient_count FROM campaigns WHERE status='sending'").all()) {
    const left = db.prepare("SELECT COUNT(*) n FROM messages WHERE campaign_id=? AND status='queued'").get(c.id).n;
    if (!left) {
      db.prepare("UPDATE campaigns SET status='sent', finished_at=? WHERE id=?").run(now(), c.id);
      webhooks.emit(db, 'campaign.sent', { id: c.id, name: c.name, channel: c.channel, recipients: c.recipient_count });
    }
  }
  return sent;
}

// ---------------------------------------------------------------- delivery receipts & inbound
const DLR_MAP = { delivered: 'delivered', success: 'delivered', read: 'delivered', sent: 'sent', failed: 'failed', rejected: 'failed', undelivered: 'failed', expired: 'failed', dnd_active: 'failed' };
function applyReceipt(db, providerId, rawStatus, error) {
  const s = DLR_MAP[String(rawStatus || '').toLowerCase().replace(/\s+/g, '_')];
  if (!providerId || !s) return false;
  const r = s === 'delivered'
    ? db.prepare("UPDATE messages SET status='delivered', delivered_at=? WHERE provider_id=? AND status IN ('sent','delivered')").run(now(), String(providerId))
    : db.prepare("UPDATE messages SET status=?, error=COALESCE(?, error) WHERE provider_id=? AND status='sent'").run(s, error || null, String(providerId));
  return r.changes > 0;
}

const { normalizePhone } = require('../util');
function handleInbound(db, channel, from, text) {
  const phone = normalizePhone(from);
  if (!phone) return { action: null };
  const person = db.prepare('SELECT id FROM people WHERE phone = ?').get(phone);
  let action = null;
  if (OPT_OUT.test(text || '')) {
    action = 'opt_out';
    if (person) db.prepare("UPDATE people SET opted_out_at=?, consent_sms=0, consent_whatsapp=0, updated_at=? WHERE id=?").run(now(), now(), person.id);
  } else if (OPT_IN.test(text || '')) {
    action = 'opt_in';
    const col = channel === 'whatsapp' ? 'consent_whatsapp' : 'consent_sms';
    if (person) db.prepare(`UPDATE people SET opted_out_at=NULL, ${col}=1, consent_at=?, consent_source='sms-keyword', updated_at=? WHERE id=?`).run(now(), now(), person.id);
    else db.prepare(`INSERT INTO people (full_name, phone, ${col}, consent_at, consent_source, source) VALUES ('Unnamed (keyword opt-in)', ?, 1, ?, 'sms-keyword', 'inbound')`).run(phone, now());
  }
  const pid = person?.id ?? db.prepare('SELECT id FROM people WHERE phone = ?').get(phone)?.id ?? null;
  db.prepare('INSERT INTO inbound_messages (channel, from_phone, body, person_id, action) VALUES (?,?,?,?,?)').run(channel, phone, String(text || '').slice(0, 1000), pid, action);
  return { action, person_id: pid };
}

module.exports = { WHATSAPP_OFF, PROVIDERS, silenceWindows, activeSilence, categoryAllowedNow, parseAudience, resolveAudience, audienceQuery, render, smsSegments, composeBody, queueCampaign, tick, applyReceipt, handleInbound };
