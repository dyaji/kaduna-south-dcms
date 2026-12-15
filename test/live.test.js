'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { startServer } = require('./helpers');
const live = require('../src/live');
const { open } = require('../src/db');

const ROOT = path.join(__dirname, '..');
const node = (args, env) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000 });

test('live server refuses demo data and a missing hook token', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcms-live-'));
  const demo = path.join(dir, 'demo.db');
  assert.equal(node(['scripts/seed-demo.js'], { DCMS_DB: demo, NODE_ENV: 'production' }).status, 1, 'seed refuses in production');
  assert.equal(node(['scripts/seed-demo.js'], { DCMS_DB: demo, NODE_ENV: '' }).status, 0);
  const r = node(['server.js'], { DCMS_DB: demo, NODE_ENV: 'production', DCMS_HOOK_TOKEN: 'x'.repeat(30), PORT: '0' });
  assert.equal(r.status, 1); assert.match(r.stderr, /contains demo data/);
  const r2 = node(['server.js'], { DCMS_DB: path.join(dir, 'fresh.db'), NODE_ENV: 'production', DCMS_HOOK_TOKEN: '', PORT: '0' });
  assert.equal(r2.status, 1); assert.match(r2.stderr, /DCMS_HOOK_TOKEN/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a live database starts with no gateway and cannot use training mode', async () => {
  const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
  const S = await startServer();
  try {
    assert.equal(S.db.setting('sms_provider'), 'none');
    S.mk('admin', 'admin'); S.mk('o1', 'outreach'); S.mk('o2', 'outreach');
    const [admin, o1, o2] = await Promise.all(['admin', 'o1', 'o2'].map(S.login));
    assert.equal((await admin.put('/api/admin/settings', { sms_provider: 'console' })).status, 400);
    delete process.env.TERMII_API_KEY;
    const t = await admin.put('/api/admin/settings', { sms_provider: 'termii' });
    assert.equal(t.status, 400); assert.match(t.body.error, /TERMII_API_KEY/);
    const c = await o1.post('/api/outreach/campaigns', { name: 'x', category: 'general', body: 'hi', audience: {} });
    await o2.post(`/api/outreach/campaigns/${c.body.id}/approve`);
    const s = await o2.post(`/api/outreach/campaigns/${c.body.id}/send`);
    assert.equal(s.status, 400); assert.match(s.body.error, /No SMS gateway/);
    const wa = await o1.post('/api/outreach/campaigns', { name: 'w', channel: 'whatsapp', body: 'hi', audience: {} });
    assert.equal(wa.status, 400); assert.match(wa.body.error, /WhatsApp Business policy/);
    const rd = await admin.get('/api/admin/readiness');
    const ids = Object.fromEntries(rd.body.checks.map((x) => [x.id, x.ok]));
    assert.equal(rd.body.ready, false);
    assert.equal(ids.live_mode, true); assert.equal(ids.no_demo, true); assert.equal(ids.two_outreach, true);
    assert.equal(ids.sms_gateway, false); assert.equal(ids.wards, false); assert.equal(ids.https, false);
    assert.equal((await o1.get('/api/admin/readiness')).status, 403);
  } finally { process.env.NODE_ENV = prev; await S.close(); }
});

test('demo detection finds seeded records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcms-demo-'));
  const f = path.join(dir, 'd.db');
  node(['scripts/seed-demo.js'], { DCMS_DB: f, NODE_ENV: '' });
  const found = live.demoDataFound(open(f));
  assert.ok(found.users > 0 && found.people > 0 && found.wards > 0);
  assert.equal(live.demoDataFound(open(':memory:')), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
