'use strict';
// Admin management of API keys (inbound, for EMS / Situation Room) and webhooks (outbound).
const express = require('express');
const { bad, notFound, str, int, sha256, randomToken } = require('../util');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const webhooks = require('../webhooks');

const SCOPES = ['geo:read', 'geo:write', 'agents:read', 'people:read', 'field:read', 'incidents:read', 'incidents:write', 'summary:read'];

module.exports = (db) => {
  const r = express.Router();
  r.use(requireRole('admin'));

  r.get('/scopes', (_req, res) => res.json({ scopes: SCOPES, events: webhooks.EVENTS }));
  r.get('/keys', (_req, res) => res.json(db.prepare('SELECT id, name, key_prefix, scopes, active, created_at, last_used_at FROM api_keys ORDER BY id DESC').all()));
  r.post('/keys', (req, res) => {
    const name = str(req.body?.name, 80); if (!name) throw bad('Name the system this key is for');
    const scopes = (Array.isArray(req.body?.scopes) ? req.body.scopes : []).filter((s) => SCOPES.includes(s));
    if (!scopes.length) throw bad('Pick at least one scope');
    const key = `dcms_${randomToken(24)}`;
    const id = Number(db.prepare('INSERT INTO api_keys (name, key_prefix, key_hash, scopes, created_by) VALUES (?,?,?,?,?)').run(name, key.slice(0, 10), sha256(key), scopes.join(','), req.user.id).lastInsertRowid);
    audit(db, req, 'create', 'api_key', id, { name, scopes });
    res.status(201).json({ id, key, note: 'Copy this key now; it is not shown again.' });
  });
  r.post('/keys/:id/revoke', (req, res) => {
    const c = db.prepare('UPDATE api_keys SET active=0 WHERE id=?').run(int(req.params.id)).changes; if (!c) throw notFound();
    audit(db, req, 'revoke', 'api_key', req.params.id); res.json({ ok: true });
  });

  r.get('/webhooks', (_req, res) => res.json(db.prepare(`SELECT w.id, w.name, w.url, w.events, w.active, w.created_at,
      (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id=w.id AND d.status='pending') pending,
      (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id=w.id AND d.status='failed') failed
    FROM webhooks w ORDER BY w.id DESC`).all()));
  r.post('/webhooks', (req, res) => {
    const name = str(req.body?.name, 80); const url = str(req.body?.url, 500);
    if (!name || !url) throw bad('Name and URL are required');
    if (!/^https:\/\//i.test(url) && !(process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)/.test(url))) throw bad('Webhook URLs must use https://');
    const events = Array.isArray(req.body?.events) && req.body.events.length ? req.body.events : ['*'];
    for (const e of events) if (e !== '*' && !webhooks.EVENTS.includes(e)) throw bad(`Unknown event ${e}`);
    const secret = randomToken(24);
    const id = Number(db.prepare('INSERT INTO webhooks (name, url, secret, events) VALUES (?,?,?,?)').run(name, url, secret, events.join(',')).lastInsertRowid);
    audit(db, req, 'create', 'webhook', id, { name, url, events });
    res.status(201).json({ id, secret, note: 'Give this signing secret to the receiving system; it is not shown again.' });
  });
  r.patch('/webhooks/:id', (req, res) => {
    const c = db.prepare('UPDATE webhooks SET active=? WHERE id=?').run(req.body?.active ? 1 : 0, int(req.params.id)).changes; if (!c) throw notFound();
    audit(db, req, 'update', 'webhook', req.params.id, { active: !!req.body?.active }); res.json({ ok: true });
  });
  r.post('/webhooks/:id/test', (req, res) => {
    const w = db.prepare('SELECT * FROM webhooks WHERE id=?').get(int(req.params.id)); if (!w) throw notFound();
    db.prepare('INSERT INTO webhook_deliveries (webhook_id, event, payload) VALUES (?,?,?)').run(w.id, 'ping', JSON.stringify({ event: 'ping', sent_by: 'dcms', at: new Date().toISOString(), data: {} }));
    res.json({ ok: true });
  });
  r.get('/deliveries', (_req, res) => res.json(db.prepare('SELECT d.id, d.webhook_id, w.name, d.event, d.status, d.attempts, d.response_code, d.last_error, d.created_at, d.next_attempt_at FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id ORDER BY d.id DESC LIMIT 200').all()));
  return r;
};
module.exports.SCOPES = SCOPES;
