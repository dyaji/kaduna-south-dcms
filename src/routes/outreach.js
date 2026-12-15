'use strict';
const express = require('express');
const { bad, notFound, forbidden, int, str, oneOf, now } = require('../util');
const { requireRole, lgaScope } = require('../auth');
const { audit } = require('../audit');
const M = require('../messaging');

const CATEGORIES = ['mobilisation', 'reminder', 'agent_logistics', 'general'];

module.exports = (db) => {
  const r = express.Router();
  const team = requireRole('outreach');

  function fields(b, cur = {}) {
    const pick = (k) => (b[k] !== undefined ? b[k] : cur[k]);
    const name = str(pick('name'), 120); if (!name) throw bad('Campaign name is required');
    const channel = oneOf(pick('channel'), ['sms', 'whatsapp'], 'channel'); if (!channel) throw bad('Channel is required');
    const category = oneOf(pick('category') || 'general', CATEGORIES, 'category');
    const body = str(pick('body'), 1600); if (!body) throw bad('Message text is required');
    const tpl = str(pick('wa_template'), 100);
    if (channel === 'whatsapp' && !tpl) throw bad('WhatsApp campaigns need the name of an approved message template');
    if (tpl && !/^[a-z0-9_]+$/.test(tpl)) throw bad('Template names use lower-case letters, digits and underscores');
    const sched = pick('scheduled_at');
    if (sched && Number.isNaN(Date.parse(sched))) throw bad('scheduled_at is not a valid time');
    const audience = JSON.stringify(M.parseAudience(pick('audience')));
    return { name, channel, category, body, wa_template: channel === 'whatsapp' ? tpl : null, wa_language: str(pick('wa_language'), 10) || 'en', audience, scheduled_at: sched ? new Date(sched).toISOString() : null };
  }
  const withStats = (c) => ({
    ...c, audience: JSON.parse(c.audience),
    stats: Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM messages WHERE campaign_id=? GROUP BY status').all(c.id).map((x) => [x.status, x.n])),
  });

  r.get('/campaigns', requireRole('outreach', 'council'), (_req, res) => {
    const rows = db.prepare(`SELECT c.*, u.full_name creator_name, a.full_name approver_name FROM campaigns c
      LEFT JOIN users u ON u.id=c.created_by LEFT JOIN users a ON a.id=c.approved_by ORDER BY c.id DESC LIMIT 200`).all();
    res.json(rows.map(withStats));
  });
  r.get('/campaigns/:id', team, (req, res) => {
    const c = db.prepare('SELECT c.*, u.full_name creator_name, a.full_name approver_name FROM campaigns c LEFT JOIN users u ON u.id=c.created_by LEFT JOIN users a ON a.id=c.approved_by WHERE c.id=?').get(int(req.params.id));
    if (!c) throw notFound(); res.json(withStats(c));
  });

  r.post('/preview', team, (req, res) => {
    const b = req.body || {};
    const channel = b.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const people = M.resolveAudience(db, b.audience, channel, lgaScope(req));
    const sample = people.slice(0, 3).map((p) => ({ to: p.phone, name: p.full_name, body: M.composeBody(db, { channel, body: String(b.body || '') }, p) }));
    const segs = channel === 'sms' && sample[0] ? M.smsSegments(sample[0].body) : (channel === 'sms' ? M.smsSegments(M.composeBody(db, { channel, body: String(b.body || '') }, { full_name: 'Friend' })) : null);
    const gate = M.categoryAllowedNow(db, b.category || 'general', b.scheduled_at ? new Date(b.scheduled_at) : new Date());
    res.json({ recipients: people.length, sample, sms_segments: segs, sms_units: segs ? segs * people.length : null, silence_block: gate.ok ? null : gate.window });
  });

  r.post('/campaigns', team, (req, res) => {
    const f = fields(req.body || {});
    const id = Number(db.prepare('INSERT INTO campaigns (name, channel, category, body, wa_template, wa_language, audience, scheduled_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(f.name, f.channel, f.category, f.body, f.wa_template, f.wa_language, f.audience, f.scheduled_at, req.user.id).lastInsertRowid);
    audit(db, req, 'create', 'campaign', id, { channel: f.channel, category: f.category });
    res.status(201).json({ id });
  });
  r.patch('/campaigns/:id', team, (req, res) => {
    const cur = db.prepare('SELECT * FROM campaigns WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    if (!['draft', 'approved'].includes(cur.status)) throw bad('Only draft or approved campaigns can be edited');
    const f = fields(req.body || {}, { ...cur, audience: JSON.parse(cur.audience) });
    // any edit voids the approval
    db.prepare("UPDATE campaigns SET name=?, channel=?, category=?, body=?, wa_template=?, wa_language=?, audience=?, scheduled_at=?, status='draft', approved_by=NULL, approved_at=NULL WHERE id=?")
      .run(f.name, f.channel, f.category, f.body, f.wa_template, f.wa_language, f.audience, f.scheduled_at, cur.id);
    audit(db, req, 'update', 'campaign', cur.id); res.json({ ok: true });
  });

  r.post('/campaigns/:id/approve', team, (req, res) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(int(req.params.id)); if (!c) throw notFound();
    if (c.status !== 'draft') throw bad(`Campaign is ${c.status}`);
    if (c.created_by === req.user.id && req.user.role !== 'admin') throw forbidden('Bulk messages need a second person to approve them');
    db.prepare("UPDATE campaigns SET status='approved', approved_by=?, approved_at=? WHERE id=?").run(req.user.id, now(), c.id);
    audit(db, req, 'approve', 'campaign', c.id, { self_approved: c.created_by === req.user.id });
    res.json({ ok: true });
  });
  r.post('/campaigns/:id/send', team, (req, res) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(int(req.params.id)); if (!c) throw notFound();
    const n = M.queueCampaign(db, c, { lgaLimit: lgaScope(req) });
    audit(db, req, 'send', 'campaign', c.id, { recipients: n });
    res.json({ ok: true, recipients: n });
  });
  r.post('/campaigns/:id/cancel', team, (req, res) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(int(req.params.id)); if (!c) throw notFound();
    if (['sent', 'cancelled'].includes(c.status)) throw bad(`Campaign is already ${c.status}`);
    db.tx(() => {
      const skipped = db.prepare("UPDATE messages SET status='skipped', error='campaign cancelled' WHERE campaign_id=? AND status='queued'").run(c.id).changes;
      db.prepare("UPDATE campaigns SET status='cancelled', finished_at=? WHERE id=?").run(now(), c.id);
      audit(db, req, 'cancel', 'campaign', c.id, { skipped });
    });
    res.json({ ok: true });
  });
  r.get('/campaigns/:id/messages', team, (req, res) => {
    const st = ['queued', 'sent', 'delivered', 'failed', 'skipped'].includes(req.query.status) ? req.query.status : null;
    res.json(db.prepare(`SELECT m.id, m.to_phone, m.status, m.error, m.sent_at, m.delivered_at, p.full_name FROM messages m LEFT JOIN people p ON p.id=m.person_id
      WHERE m.campaign_id=? ${st ? 'AND m.status=?' : ''} ORDER BY m.id LIMIT 500`).all(int(req.params.id), ...(st ? [st] : [])));
  });

  r.get('/inbound', team, (_req, res) => {
    res.json(db.prepare('SELECT i.*, p.full_name FROM inbound_messages i LEFT JOIN people p ON p.id=i.person_id ORDER BY i.id DESC LIMIT 200').all());
  });
  r.get('/status', requireRole('outreach', 'council'), (_req, res) => {
    res.json({
      sms_provider: db.setting('sms_provider'), whatsapp_provider: db.setting('whatsapp_provider'), sender_id: db.setting('sms_sender_id'),
      silence_windows: M.silenceWindows(db), silence_active: M.activeSilence(db), allowed_in_silence: db.setting('silence_allowed_categories'),
      reachable: db.prepare('SELECT SUM(consent_sms=1 AND opted_out_at IS NULL) sms, SUM(consent_whatsapp=1 AND opted_out_at IS NULL) whatsapp, SUM(opted_out_at IS NOT NULL) opted_out FROM people').get(),
    });
  });
  return r;
};
