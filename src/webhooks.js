'use strict';
// Outgoing events for the EMS and the Situation Room. Each delivery is signed:
//   X-DCMS-Event: <event>
//   X-DCMS-Signature: sha256=<hex HMAC of "<timestamp>.<body>" with the webhook secret>
//   X-DCMS-Timestamp: <unix seconds>
const crypto = require('node:crypto');

const EVENTS = [
  'field_report.created', 'field_report.urgent', 'field_report.reviewed',
  'incident.created', 'incident.updated',
  'person.agent_updated',
  'campaign.sent',
];
const BACKOFF_MIN = [1, 5, 15, 60, 180, 720]; // then give up

function emit(db, event, data) {
  const hooks = db.prepare('SELECT id, events FROM webhooks WHERE active = 1').all()
    .filter((h) => h.events === '*' || h.events.split(',').map((s) => s.trim()).includes(event));
  if (!hooks.length) return 0;
  const payload = JSON.stringify({ event, sent_by: 'dcms', at: new Date().toISOString(), data });
  const ins = db.prepare('INSERT INTO webhook_deliveries (webhook_id, event, payload) VALUES (?,?,?)');
  for (const h of hooks) ins.run(h.id, event, payload);
  return hooks.length;
}

function sign(secret, ts, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

async function deliverDue(db, { fetchImpl = fetch, limit = 20 } = {}) {
  const due = db.prepare(`SELECT d.*, w.url, w.secret FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
    WHERE d.status = 'pending' AND d.next_attempt_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') AND w.active = 1
    ORDER BY d.id LIMIT ?`).all(limit);
  for (const d of due) {
    const ts = Math.floor(Date.now() / 1000);
    let code = null; let err = null;
    try {
      const res = await fetchImpl(d.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dcms-event': d.event, 'x-dcms-timestamp': String(ts), 'x-dcms-signature': sign(d.secret, ts, d.payload), 'x-dcms-delivery': String(d.id) },
        body: d.payload,
        signal: AbortSignal.timeout(10000),
      });
      code = res.status;
      if (!res.ok) err = `HTTP ${res.status}`;
    } catch (e) { err = e.message; }
    const attempts = d.attempts + 1;
    if (!err) {
      db.prepare("UPDATE webhook_deliveries SET status='delivered', attempts=?, response_code=?, last_error=NULL WHERE id=?").run(attempts, code, d.id);
    } else if (attempts > BACKOFF_MIN.length) {
      db.prepare("UPDATE webhook_deliveries SET status='failed', attempts=?, response_code=?, last_error=? WHERE id=?").run(attempts, code, err, d.id);
    } else {
      const next = new Date(Date.now() + BACKOFF_MIN[attempts - 1] * 60e3).toISOString();
      db.prepare('UPDATE webhook_deliveries SET attempts=?, response_code=?, last_error=?, next_attempt_at=? WHERE id=?').run(attempts, code, err, next, d.id);
    }
  }
  return due.length;
}

module.exports = { EVENTS, emit, sign, deliverDue };
