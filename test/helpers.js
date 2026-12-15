'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { open } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');

async function startServer() {
  const db = open(':memory:');
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcms-test-'));
  const app = createApp(db, { uploadDir });
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const pw = hashPassword('test-password-1');
  const mk = (username, role, lga = null) => db.prepare('INSERT INTO users (username, full_name, role, lga_id, password_hash) VALUES (?,?,?,?,?)').run(username, `Test ${username}`, role, lga, pw).lastInsertRowid;
  async function login(username) {
    const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dcms': '1' }, body: JSON.stringify({ username, password: 'test-password-1' }) });
    if (!res.ok) throw new Error('login failed ' + res.status);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    return { ...client(base, { cookie, 'x-dcms': '1' }), cookie };
  }
  return { db, base, server, uploadDir, mk, login, close: () => new Promise((ok) => server.close(() => { fs.rmSync(uploadDir, { recursive: true, force: true }); ok(); })) };
}

function client(base, headers) {
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b), del: (p, b) => call('DELETE', p, b), raw: call };
}

const GEO_CSV = `lga,ward,ward_code,pu,pu_code,registered_voters
Jaba,Test Ward A,01,Test PU 1,19/01/01/001,500
Jaba,Test Ward A,01,Test PU 2,19/01/01/002,650
Kaura,Test Ward B,02,Test PU 3,19/02/02/001,400
Zangon Kataf,Test Ward C,03,,,
Nowhere,Bad Ward,,,,
`;

module.exports = { startServer, client, GEO_CSV };
