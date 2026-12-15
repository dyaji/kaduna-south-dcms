'use strict';
const express = require('express');
const { HttpError, wrap, bad, now } = require('../util');
const { verifyPassword, hashPassword, checkPasswordStrength, createSession, requireUser, COOKIE, SESSION_HOURS } = require('../auth');
const { audit } = require('../audit');
const { sha256 } = require('../util');

const failures = new Map(); // key -> {n, until}
const LIMIT = 8; const WINDOW_MS = 15 * 60e3;

module.exports = (db) => {
  const r = express.Router();

  r.post('/login', wrap(async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const key = `${req.ip}|${username.toLowerCase()}`;
    const f = failures.get(key);
    if (f && f.n >= LIMIT && f.until > Date.now()) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!u || !u.active || !verifyPassword(password, u.password_hash)) {
      failures.set(key, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + WINDOW_MS });
      audit(db, { actor: 'anonymous' }, 'login_failed', 'user', null, { username });
      throw new HttpError(401, 'Wrong username or password');
    }
    failures.delete(key);
    const s = createSession(db, u.id);
    db.prepare('UPDATE users SET last_login_at=? WHERE id=?').run(now(), u.id);
    audit(db, { actor: `user:${u.id}` }, 'login', 'user', u.id);
    const secure = req.secure || process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(s.token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure}`);
    // token is also returned for non-browser clients (Authorization: Bearer)
    res.json({ user: { id: u.id, username: u.username, full_name: u.full_name, role: u.role, lga_id: u.lga_id }, token: s.token, expires_at: s.expires });
  }));

  r.post('/logout', (req, res) => {
    if (req.sessionToken) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(req.sessionToken));
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
    res.json({ ok: true });
  });

  r.get('/me', requireUser, (req, res) => {
    const lga = req.user.lga_id ? db.prepare('SELECT name FROM lgas WHERE id=?').get(req.user.lga_id)?.name : null;
    res.json({ user: { ...req.user, lga_name: lga }, campaign_name: db.setting('campaign_name') });
  });

  r.post('/change-password', requireUser, (req, res) => {
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user.id);
    if (!verifyPassword(String(req.body?.current_password || ''), u.password_hash)) throw bad('Current password is wrong');
    checkPasswordStrength(req.body?.new_password);
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(req.body.new_password), req.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(req.user.id, sha256(req.sessionToken || ''));
    audit(db, req, 'change_password', 'user', req.user.id);
    res.json({ ok: true });
  });
  return r;
};
