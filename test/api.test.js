'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client, GEO_CSV } = require('./helpers');
const M = require('../src/messaging');
const webhooks = require('../src/webhooks');

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

let S; let admin; let social1; let social2; let out1; let out2; let coord; let canv; let council; let jaba; let kaura;
test.before(async () => {
  S = await startServer();
  jaba = S.db.prepare("SELECT id FROM lgas WHERE name='Jaba'").get().id;
  kaura = S.db.prepare("SELECT id FROM lgas WHERE name='Kaura'").get().id;
  S.mk('admin', 'admin'); S.mk('social1', 'social'); S.mk('social2', 'social'); S.mk('out1', 'outreach'); S.mk('out2', 'outreach');
  S.mk('coord', 'field_coord'); S.mk('canv', 'canvasser', jaba); S.mk('council', 'council');
  [admin, social1, social2, out1, out2, coord, canv, council] = await Promise.all(['admin', 'social1', 'social2', 'out1', 'out2', 'coord', 'canv', 'council'].map(S.login));
});
test.after(() => S.close());

test('auth: bad password, CSRF header, session, logout', async () => {
  const anon = client(S.base, { 'x-dcms': '1' });
  assert.equal((await anon.post('/api/auth/login', { username: 'admin', password: 'nope' })).status, 401);
  assert.equal((await anon.get('/api/auth/me')).status, 401);
  const r = await fetch(S.base + '/api/admin/settings', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: admin.cookie }, body: '{}' });
  assert.equal(r.status, 403); // signed in, but no X-DCMS header
  const me = await admin.get('/api/auth/me');
  assert.equal(me.body.user.role, 'admin');
  const tmp = await S.login('council');
  assert.equal((await tmp.post('/api/auth/logout')).status, 200);
  assert.equal((await tmp.get('/api/auth/me')).status, 401);
});

test('roles: council cannot write, canvasser cannot see admin', async () => {
  assert.equal((await council.post('/api/social/accounts', { platform: 'x', handle: '@a' })).status, 403);
  assert.equal((await canv.get('/api/admin/users')).status, 403);
  assert.equal((await canv.get('/api/dashboard')).status, 403);
  assert.equal((await council.get('/api/dashboard')).status, 200);
});

test('geography import: creates wards/PUs, rejects unknown LGA, idempotent', async () => {
  const r = await admin.post('/api/geo/import', { csv: GEO_CSV });
  assert.equal(r.status, 200);
  assert.equal(r.body.wards_created, 3); assert.equal(r.body.pus_created, 3); assert.equal(r.body.error_count, 1);
  const again = await admin.post('/api/geo/import', { csv: GEO_CSV });
  assert.equal(again.body.wards_created, 0); assert.equal(again.body.pus_created, 0);
  const lgas = await coord.get('/api/geo/lgas');
  assert.equal(lgas.body.find((l) => l.name === 'Jaba').pus, 2);
});

test('people: register, dedupe, geo consistency, LGA scope, canvasser limits, import/export', async () => {
  const ward = S.db.prepare("SELECT id FROM wards WHERE name='Test Ward A'").get().id;
  const pu = S.db.prepare("SELECT id FROM polling_units WHERE code='19/01/01/001'").get().id;
  const a = await coord.post('/api/people', { full_name: 'Amina Bako', phone: '0803 111 2222', pu_id: pu, role: 'pu_agent', consent_sms: true });
  assert.equal(a.status, 201);
  const got = await coord.get(`/api/people/${a.body.id}`);
  assert.equal(got.body.lga_id, jaba); assert.equal(got.body.ward_id, ward); assert.equal(got.body.agent_status, 'nominated'); assert.ok(got.body.consent_at);
  assert.equal((await coord.post('/api/people', { full_name: 'Dup', phone: '+2348031112222' })).status, 409);
  assert.equal((await coord.post('/api/people', { full_name: 'Bad', phone: '0803 999 0000', lga_id: kaura, ward_id: ward })).status, 400);
  assert.equal((await coord.post('/api/people', { full_name: 'Bad', phone: '12345' })).status, 400);
  // canvasser tied to Jaba: LGA forced, cannot register agents, sees only own
  const c = await canv.post('/api/people', { full_name: 'Bitrus Gyang', phone: '0803 222 3333', consent_sms: true, consent_whatsapp: true });
  assert.equal(c.status, 201);
  assert.equal(S.db.prepare('SELECT lga_id FROM people WHERE id=?').get(c.body.id).lga_id, jaba);
  assert.equal((await canv.post('/api/people', { full_name: 'X', phone: '0803 222 4444', lga_id: kaura })).status, 403);
  assert.equal((await canv.post('/api/people', { full_name: 'X', phone: '0803 222 5555', role: 'pu_agent' })).status, 403);
  const mine = await canv.get('/api/people');
  assert.equal(mine.body.total, 1);
  assert.equal((await canv.get(`/api/people/${a.body.id}`)).status, 404);
  // import
  const imp = await coord.post('/api/people/import', { csv: 'full_name,phone,lga,ward,pu_code,role,consent_sms\nGrace Audu,08034445555,Kaura,Test Ward B,19/02/02/001,volunteer,yes\nNo Phone,,Jaba,,,,\nAmina Again,0803 111 2222,Jaba,,,,\nWrong,08035556666,Jaba,Test Ward B,,,\n' });
  assert.equal(imp.body.created, 1); assert.equal(imp.body.skipped, 1); assert.equal(imp.body.error_count, 2);
  const exp = await coord.raw('GET', '/api/people/export.csv?lga_id=' + kaura);
  assert.match(exp.body, /Grace Audu,\+2348034445555/);
  assert.equal((await canv.raw('GET', '/api/people/export.csv')).status, 403);
  // coverage
  const cov = await coord.get('/api/people/agent-coverage');
  const wa = cov.body.find((w) => w.ward === 'Test Ward A');
  assert.deepEqual([wa.pus, wa.covered], [2, 1]);
});

test('social: content needs a second approver; incidents track SLA and response time', async () => {
  const acc = await social1.post('/api/social/accounts', { platform: 'facebook', handle: 'SMK Official', url: 'https://facebook.com/smk' });
  assert.equal(acc.status, 201);
  assert.equal((await social1.post('/api/social/accounts', { platform: 'facebook', handle: 'x', url: 'javascript:alert(1)' })).status, 400);
  const p = await social1.post('/api/social/posts', { title: 'Town hall', body: 'Join us', account_ids: [acc.body.id], scheduled_at: '2027-01-10T09:00:00Z' });
  assert.equal((await social1.post(`/api/social/posts/${p.body.id}/approve`)).status, 400); // still draft
  await social1.post(`/api/social/posts/${p.body.id}/submit`);
  assert.equal((await social1.post(`/api/social/posts/${p.body.id}/approve`)).status, 403);
  assert.equal((await social2.post(`/api/social/posts/${p.body.id}/approve`)).status, 200);
  // edit after approval returns to review
  const e = await social1.patch(`/api/social/posts/${p.body.id}`, { body: 'Join us at 10am' });
  assert.equal(e.body.status, 'in_review');
  await social2.post(`/api/social/posts/${p.body.id}/approve`);
  assert.equal((await social1.post(`/api/social/posts/${p.body.id}/publish`, { urls: 'https://facebook.com/smk/posts/1' })).status, 200);
  const cal = await council.get('/api/social/posts?from=2027-01-01&to=2027-01-31');
  assert.equal(cal.body[0].status, 'published');

  const old = new Date(Date.now() - 3 * 3600e3).toISOString();
  const inc = await canv.post('/api/social/incidents', { platform: 'whatsapp_channel', summary: 'Fake voice note', severity: 'critical', detected_at: old });
  assert.equal(inc.status, 201);
  let list = await social1.get('/api/social/incidents?status=open');
  const row = list.body.find((i) => i.id === inc.body.id);
  assert.equal(row.overdue, true); assert.equal(row.source, 'field');
  await social1.patch(`/api/social/incidents/${inc.body.id}`, { status: 'responding', response_url: 'https://x.com/smk/status/1', note: 'Rebuttal posted' });
  const d = await social1.get(`/api/social/incidents/${inc.body.id}`);
  assert.ok(d.body.first_response_at); assert.equal(d.body.overdue, false); assert.equal(d.body.notes.length, 2);
  assert.equal((await council.patch(`/api/social/incidents/${inc.body.id}`, { status: 'resolved' })).status, 403);
  // metrics upsert & import
  assert.equal((await social1.post('/api/social/metrics', { account_id: acc.body.id, date: '2026-12-01', followers: 1000, reach: 5000 })).status, 200);
  await social1.post('/api/social/metrics', { account_id: acc.body.id, date: '2026-12-01', engagements: 40 });
  const imp = await social1.post('/api/social/metrics/import', { csv: 'platform,handle,date,followers,reach\nfacebook,SMK Official,2026-12-02,1010,6000\nx,nobody,2026-12-02,1,1\n' });
  assert.equal(imp.body.imported, 1);
  const m = await social1.get('/api/social/metrics?from=2026-12-01&to=2026-12-02');
  const dec1 = m.body.find((x) => x.date === '2026-12-01');
  assert.deepEqual([dec1.followers, dec1.reach, dec1.engagements], [1000, 5000, 40]);
});

test('outreach: two-person approval, consent filter, queue, receipts, STOP, silence period', async () => {
  const before = S.db.prepare("SELECT COUNT(*) n FROM people WHERE consent_sms=1 AND opted_out_at IS NULL AND lga_id=?").get(jaba).n;
  const prev = await out1.post('/api/outreach/preview', { channel: 'sms', body: 'Hi {first_name}', audience: { lga_ids: [jaba] } });
  assert.equal(prev.body.recipients, before);
  assert.match(prev.body.sample[0].body, /^Hi \w+ Reply STOP to opt out\.$/);
  const c = await out1.post('/api/outreach/campaigns', { name: 'Rally', channel: 'sms', category: 'mobilisation', body: 'Hi {first_name}, rally Saturday', audience: { lga_ids: [jaba] } });
  assert.equal((await out1.post(`/api/outreach/campaigns/${c.body.id}/send`)).status, 400); // not approved
  assert.equal((await out1.post(`/api/outreach/campaigns/${c.body.id}/approve`)).status, 403);
  assert.equal((await out2.post(`/api/outreach/campaigns/${c.body.id}/approve`)).status, 200);
  const sent = await out2.post(`/api/outreach/campaigns/${c.body.id}/send`);
  assert.equal(sent.body.recipients, before);
  await M.tick(S.db, { budget: 100 });
  const camp = await out1.get(`/api/outreach/campaigns/${c.body.id}`);
  assert.equal(camp.body.status, 'sent'); assert.equal(camp.body.stats.sent, before);
  // delivery receipt via provider hook
  process.env.DCMS_HOOK_TOKEN = 'hooktok';
  const msg = S.db.prepare('SELECT provider_id FROM messages WHERE campaign_id=? LIMIT 1').get(c.body.id);
  const anon = client(S.base, {});
  assert.equal((await anon.post('/hooks/sms/termii/dlr?token=wrong', { message_id: msg.provider_id, status: 'Delivered' })).status, 401);
  await anon.post('/hooks/sms/termii/dlr?token=hooktok', { message_id: msg.provider_id, status: 'Delivered' });
  assert.equal(S.db.prepare('SELECT status FROM messages WHERE provider_id=?').get(msg.provider_id).status, 'delivered');
  // STOP opts the person out of everything; START opts back in
  await anon.post('/hooks/sms/inbound?token=hooktok', { from: '2348031112222', text: 'stop' });
  assert.ok(S.db.prepare("SELECT opted_out_at FROM people WHERE phone='+2348031112222'").get().opted_out_at);
  const prev2 = await out1.post('/api/outreach/preview', { channel: 'sms', body: 'x', audience: { lga_ids: [jaba] } });
  assert.equal(prev2.body.recipients, before - 1);
  await anon.post('/hooks/sms/inbound?token=hooktok', { sender: '08031112222', message: 'START' });
  assert.equal(S.db.prepare("SELECT opted_out_at FROM people WHERE phone='+2348031112222'").get().opted_out_at, null);
  // WhatsApp needs a template name
  assert.equal((await out1.post('/api/outreach/campaigns', { name: 'W', channel: 'whatsapp', body: 'a', audience: {} })).status, 400);
  // silence period blocks mobilisation but not agent logistics
  const today = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  await admin.put('/api/admin/settings', { election_date: today, silence_hours_before: '48', poll_close_hour: '23' });
  const blocked = await out1.post('/api/outreach/campaigns', { name: 'B', channel: 'sms', category: 'mobilisation', body: 'x', audience: {} });
  await out2.post(`/api/outreach/campaigns/${blocked.body.id}/approve`);
  const r = await out2.post(`/api/outreach/campaigns/${blocked.body.id}/send`);
  assert.equal(r.status, 400); assert.match(r.body.error, /silence/i);
  const ok = await out1.post('/api/outreach/campaigns', { name: 'Agents', channel: 'sms', category: 'agent_logistics', body: 'Collect tags at ward centre', audience: { roles: ['pu_agent'] } });
  await out2.post(`/api/outreach/campaigns/${ok.body.id}/approve`);
  assert.equal((await out2.post(`/api/outreach/campaigns/${ok.body.id}/send`)).status, 200);
  await admin.put('/api/admin/settings', { election_date: '' });
});

test('field reports: photos, idempotent offline retry, scope, review, urgent webhook', async () => {
  const hook = await admin.post('/api/integration/webhooks', { name: 'Situation Room', url: 'http://127.0.0.1:1/x', events: ['field_report.urgent'] });
  const body = { client_uuid: crypto.randomUUID(), type: 'door_to_door', lga_id: jaba, households_reached: 12, people_reached: 40, summary: 'Visited Test Ward A', photos: ['data:image/jpeg;base64,' + JPEG.toString('base64')], urgent: true };
  const r1 = await canv.post('/api/field/reports', body);
  assert.equal(r1.status, 201);
  const r2 = await canv.post('/api/field/reports', body);
  assert.equal(r2.body.duplicate, true); assert.equal(r2.body.id, r1.body.id);
  assert.equal((await canv.post('/api/field/reports', { ...body, client_uuid: crypto.randomUUID(), lga_id: kaura })).status, 403);
  assert.equal((await canv.post('/api/field/reports', { ...body, client_uuid: crypto.randomUUID(), photos: [Buffer.from('<svg></svg>').toString('base64')] })).status, 400);
  const det = await coord.get(`/api/field/reports/${r1.body.id}`);
  assert.equal(det.body.photos.length, 1);
  const img = await fetch(`${S.base}/api/field/photos/${det.body.photos[0].id}`, { headers: { cookie: (await S.login('coord')).cookie } });
  assert.equal(img.headers.get('content-type'), 'image/jpeg', await img.clone().text());
  assert.equal((await fetch(`${S.base}/api/field/photos/${det.body.photos[0].id}`)).status, 401);
  assert.equal((await coord.post(`/api/field/reports/${r1.body.id}/review`, { status: 'verified' })).status, 200);
  const q = S.db.prepare("SELECT * FROM webhook_deliveries WHERE webhook_id=? AND event='field_report.urgent'").all(hook.body.id);
  assert.equal(q.length, 1);
  assert.equal(JSON.parse(q[0].payload).data.people_reached, 40);
});

test('webhook delivery is signed and retried with backoff', async () => {
  let received;
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { received = { headers: req.headers, body: b }; res.end('ok'); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/dcms`;
  const h = await admin.post('/api/integration/webhooks', { name: 'EMS', url, events: ['incident.created'] });
  await social1.post('/api/social/incidents', { platform: 'x', summary: 'Impersonation', category: 'impersonation', severity: 'high' });
  // the earlier failing hook (port 1) and this one; deliver what is due
  await webhooks.deliverDue(S.db);
  srv.close();
  assert.ok(received, 'delivery received');
  const want = webhooks.sign(h.body.secret, received.headers['x-dcms-timestamp'], received.body);
  assert.equal(received.headers['x-dcms-signature'], want);
  assert.equal(JSON.parse(received.body).event, 'incident.created');
  const failed = S.db.prepare("SELECT * FROM webhook_deliveries WHERE status='pending' AND attempts=1").all();
  assert.ok(failed.length >= 1 && failed.every((f) => f.next_attempt_at > new Date().toISOString()));
});

test('EMS / Situation Room API: scoped keys', async () => {
  const k = await admin.post('/api/integration/keys', { name: 'EMS', scopes: ['agents:read', 'geo:read', 'summary:read'] });
  assert.equal(k.status, 201);
  const ems = client(S.base, { 'x-api-key': k.body.key });
  const agents = await ems.get('/api/v1/agents');
  assert.equal(agents.status, 200);
  assert.equal(agents.body.agents[0].pu_code, '19/01/01/001');
  assert.equal((await ems.get('/api/v1/geo')).body.length, 3);
  assert.equal((await ems.get('/api/v1/field-reports')).status, 403);
  assert.equal((await ems.post('/api/v1/incidents', { summary: 'x' })).status, 403);
  const sum = await ems.get('/api/v1/summary');
  assert.ok(sum.body.field.reports >= 1);
  const sr = await admin.post('/api/integration/keys', { name: 'Situation Room', scopes: ['incidents:write', 'field:read'] });
  const room = client(S.base, { 'x-api-key': sr.body.key });
  const inc = await room.post('/api/v1/incidents', { platform: 'facebook', summary: 'Inciting post in Kaura', severity: 'critical', category: 'hate_speech' });
  assert.equal(inc.status, 201);
  assert.equal(S.db.prepare('SELECT source FROM incidents WHERE id=?').get(inc.body.id).source, 'situation_room');
  assert.equal((await room.get('/api/v1/field-reports?urgent=1')).body.count, 1);
  await admin.post(`/api/integration/keys/${sr.body.id}/revoke`);
  assert.equal((await room.get('/api/v1/field-reports')).status, 401);
  assert.equal((await client(S.base, { 'x-api-key': 'dcms_wrong' }).get('/api/v1/geo')).status, 401);
});

test('dashboard aggregates across modules', async () => {
  const d = await council.get('/api/dashboard?from=2026-11-01&to=' + new Date().toISOString().slice(0, 10));
  assert.equal(d.status, 200);
  assert.equal(d.body.by_lga.length, 8);
  assert.ok(d.body.field.people >= 40);
  assert.ok(d.body.outreach.people.total >= 3);
  assert.equal(d.body.outreach.pus, 3);
  assert.ok(d.body.social.by_platform.find((p) => p.platform === 'facebook').followers >= 1000);
});

test('erasure removes the person and blanks message logs', async () => {
  const p = S.db.prepare("SELECT id FROM people WHERE phone='+2348031112222'").get();
  assert.equal((await coord.del(`/api/people/${p.id}`, { reason: 'request' })).status, 403);
  assert.equal((await admin.del(`/api/people/${p.id}`, { reason: 'request' })).status, 200);
  assert.equal(S.db.prepare("SELECT COUNT(*) n FROM messages WHERE to_phone='+2348031112222'").get().n, 0);
  assert.equal(S.db.prepare("SELECT COUNT(*) n FROM inbound_messages WHERE from_phone='+2348031112222'").get().n, 0);
});
