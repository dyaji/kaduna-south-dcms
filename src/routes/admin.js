'use strict';
const express = require('express');
const { wrap, bad, notFound, str, int, oneOf, bool, normalizePhone } = require('../util');
const { ROLES, hashPassword, checkPasswordStrength, requireRole, requireUser } = require('../auth');
const { audit } = require('../audit');
const { DEFAULT_SETTINGS } = require('../db');
const { silenceWindows, activeSilence } = require('../messaging');
const live = require('../live');

const PUBLIC_SETTINGS = ['campaign_name', 'election_date', 'sms_sender_id', 'sms_opt_out_footer', 'incident_sla_minutes'];

module.exports = (db) => {
  const r = express.Router();
  const admin = requireRole('admin');

  r.get('/users', admin, (_req, res) => {
    res.json(db.prepare(`SELECT u.id, u.username, u.full_name, u.phone, u.role, u.lga_id, l.name AS lga_name, u.active, u.created_at, u.last_login_at
      FROM users u LEFT JOIN lgas l ON l.id = u.lga_id ORDER BY u.role, u.full_name`).all());
  });
  // light list for assignment drop-downs
  r.get('/users/brief', requireUser, (_req, res) => {
    res.json(db.prepare("SELECT id, full_name, role FROM users WHERE active = 1 ORDER BY full_name").all());
  });

  r.post('/users', admin, wrap(async (req, res) => {
    const b = req.body || {};
    const username = str(b.username, 40);
    if (!username || !/^[a-z0-9._-]{3,40}$/i.test(username)) throw bad('Username: 3-40 letters, digits, dot, dash or underscore');
    const full = str(b.full_name, 120); if (!full) throw bad('Full name is required');
    const role = oneOf(b.role, ROLES, 'role'); if (!role) throw bad('Role is required');
    checkPasswordStrength(b.password);
    const phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) throw bad('Phone must be a Nigerian mobile number');
    const info = db.prepare('INSERT INTO users (username, full_name, phone, role, lga_id, password_hash) VALUES (?,?,?,?,?,?)')
      .run(username, full, phone, role, int(b.lga_id), hashPassword(b.password));
    audit(db, req, 'create', 'user', info.lastInsertRowid, { username, role });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }));

  r.patch('/users/:id', admin, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id); if (!u) throw notFound();
    const b = req.body || {};
    const role = b.role !== undefined ? oneOf(b.role, ROLES, 'role') : u.role;
    const active = b.active !== undefined ? bool(b.active) : u.active;
    if (u.id === req.user.id && (role !== 'admin' || !active)) throw bad('You cannot remove your own admin access');
    const phone = b.phone !== undefined ? (b.phone ? normalizePhone(b.phone) : null) : u.phone;
    db.prepare('UPDATE users SET full_name=?, phone=?, role=?, lga_id=?, active=? WHERE id=?')
      .run(str(b.full_name, 120) ?? u.full_name, phone, role, b.lga_id !== undefined ? int(b.lga_id) : u.lga_id, active, u.id);
    if (b.password) { checkPasswordStrength(b.password); db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(b.password), u.id); }
    if (!active || b.password) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    audit(db, req, 'update', 'user', u.id, { role, active, password_reset: !!b.password });
    res.json({ ok: true });
  });

  r.get('/settings', requireUser, (req, res) => {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    const all = Object.fromEntries(rows.map((x) => [x.key, x.value]));
    const out = req.user.role === 'admin' ? all : Object.fromEntries(PUBLIC_SETTINGS.map((k) => [k, all[k]]));
    res.json({ settings: out, silence_windows: silenceWindows(db), silence_active: activeSilence(db), live: live.isLive() });
  });

  r.put('/settings', admin, (req, res) => {
    const b = req.body || {};
    for (const [k, v] of Object.entries(b)) {
      if (!(k in DEFAULT_SETTINGS)) throw bad(`Unknown setting ${k}`);
      if (k === 'election_date' && v && !String(v).split(',').every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.trim()))) throw bad('election_date: YYYY-MM-DD, comma-separated for several polls');
      if (k === 'sms_sender_id' && v && !/^[A-Za-z0-9 ]{3,11}$/.test(v)) throw bad('SMS sender ID: 3-11 letters or digits');
      if (k === 'sms_provider') {
        const allowed = ['none', ...Object.keys(live.SMS_GATEWAYS), ...(live.isLive() ? [] : ['console'])];
        if (!allowed.includes(v)) throw bad(live.isLive() && v === 'console' ? 'Training mode cannot be used on the live system' : `sms_provider must be one of ${allowed.join(', ')}`);
        const miss = live.missingKeys(v);
        if (miss.length) throw bad(`Set ${miss.join(', ')} in the server environment (/etc/dcms.env) and restart before choosing this gateway`);
      }
      if (k === 'incident_sla_minutes') { try { JSON.parse(v); } catch { throw bad('incident_sla_minutes must be JSON'); } }
      db.setSetting(k, v ?? '');
    }
    audit(db, req, 'update', 'settings', null, b);
    res.json({ ok: true });
  });

  r.get('/readiness', admin, (req, res) => res.json(live.readiness(db, { https: req.secure })));

  r.get('/audit', admin, (req, res) => {
    const limit = Math.min(500, int(req.query.limit) || 100);
    const before = int(req.query.before);
    res.json(db.prepare(`SELECT * FROM audit_log ${before ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT ?`).all(...(before ? [before, limit] : [limit])));
  });
  return r;
};
