'use strict';
const crypto = require('node:crypto');

const now = () => new Date().toISOString();

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
const bad = (msg, details) => new HttpError(400, msg, details);
const notFound = (what = 'Not found') => new HttpError(404, what);
const forbidden = (msg = 'You do not have permission to do that') => new HttpError(403, msg);

// Nigerian phone numbers to E.164 (+234XXXXXXXXXX). Returns null when the number is not a valid NG mobile.
function normalizePhone(input) {
  if (input == null) return null;
  let d = String(input).replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('234')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  if (!/^[789][01]\d{8}$/.test(d)) return null;
  return '+234' + d;
}

const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);
const int = (v) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : null; };
const nonNeg = (v) => Math.max(0, int(v) ?? 0);
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' || v === 'yes' || v === 'on' ? 1 : 0);
function oneOf(v, allowed, field) {
  if (v == null || v === '') return null;
  if (!allowed.includes(v)) throw bad(`${field} must be one of: ${allowed.join(', ')}`);
  return v;
}
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// ---- tiny CSV (RFC 4180-ish) -------------------------------------------------
function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let q = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows.shift().map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
function toCsv(rows, columns) {
  const esc = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=@\t\r]/.test(s) || /^[+\-](?![\d\s]*$)/.test(s)) s = "'" + s; // block spreadsheet formula injection; plain numbers like +234... pass
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { wrap, now, HttpError, bad, notFound, forbidden, normalizePhone, str, int, nonNeg, bool, oneOf, isDate, sha256, randomToken, parseCsv, toCsv };
