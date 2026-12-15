'use strict';
const crypto = require('node:crypto');
const { HttpError, forbidden, sha256, randomToken } = require('./util');

const SESSION_HOURS = 12;
const COOKIE = 'dcms_session';

// Roles and what they are for:
//  admin        Directorate of ICT & Digital Campaign: everything, users, integration keys
//  social       Social media command centre: content, pages, rapid response
//  outreach     Bulk SMS / WhatsApp
//  field_coord  Field operations: supporter database, field report review
//  canvasser    Phone-only: submits field reports, registers supporters they meet
//  council      Campaign Council: read-only dashboard
const ROLES = ['admin', 'social', 'outreach', 'field_coord', 'canvasser', 'council'];

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, s, k] = String(stored).split('$');
  if (alg !== 'scrypt' || !s || !k) return false;
  const want = Buffer.from(k, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Password must be at least 10 characters');
}

function createSession(db, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_HOURS * 3600e3).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha256(token), userId, expires);
  db.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
  return { token, expires };
}

function readCookie(req, name) {
  const h = req.headers.cookie; if (!h) return null;
  for (const part of h.split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Loads req.user from the session cookie (or Bearer token) and req.apiKey from X-API-Key.
function authenticate(db) {
  return (req, _res, next) => {
    const bearer = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
    const token = bearer || readCookie(req, COOKIE);
    if (token) {
      const row = db.prepare(`SELECT u.id, u.username, u.full_name, u.role, u.lga_id, u.active
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')`).get(sha256(token));
      if (row && row.active) { req.user = row; req.sessionToken = token; req.actor = `user:${row.id}`; }
    }
    const key = req.headers['x-api-key'];
    if (!req.user && key) {
      const k = db.prepare('SELECT id, name, scopes FROM api_keys WHERE key_hash = ? AND active = 1').get(sha256(String(key)));
      if (k) {
        req.apiKey = { ...k, scopes: k.scopes.split(',').map((s) => s.trim()) };
        req.actor = `apikey:${k.id}`;
        db.prepare("UPDATE api_keys SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(k.id);
      }
    }
    next();
  };
}

// Cookie-authenticated writes must carry this header. Browsers will not add it cross-site
// without a CORS preflight we never answer, so it doubles as CSRF protection with SameSite=Strict.
function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.apiKey || /^Bearer /i.test(req.headers.authorization || '')) return next();
  if (req.headers['x-dcms'] !== '1') return next(new HttpError(403, 'Missing X-DCMS header'));
  next();
}

const requireUser = (req, _res, next) => (req.user ? next() : next(new HttpError(401, 'Please sign in')));
const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  if (req.user.role !== 'admin' && !roles.includes(req.user.role)) return next(forbidden());
  next();
};
const requireScope = (scope) => (req, _res, next) => {
  if (req.user?.role === 'admin') return next();
  if (!req.apiKey) return next(new HttpError(401, 'API key required'));
  if (!req.apiKey.scopes.includes(scope) && !req.apiKey.scopes.includes('*')) return next(forbidden(`API key lacks scope ${scope}`));
  next();
};

// Limits a user tied to one LGA. Returns the LGA id the query must be restricted to, or null.
const lgaScope = (req) => (req.user && req.user.role !== 'admin' && req.user.lga_id ? req.user.lga_id : null);

module.exports = { ROLES, COOKIE, SESSION_HOURS, hashPassword, verifyPassword, checkPasswordStrength, createSession, authenticate, csrfGuard, requireUser, requireRole, requireScope, lgaScope };
