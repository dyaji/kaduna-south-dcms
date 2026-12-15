'use strict';
// Fills a database with clearly-labelled DEMO data for training and screenshots.
// Ward and PU names are placeholders, not the INEC list; phone numbers use the unassigned 0700 000 range.
// Never run against the live database:  DCMS_DB=data/demo.db npm run seed:demo
const path = require('node:path');
const { open } = require('../src/db');
const { hashPassword } = require('../src/auth');

if (process.env.NODE_ENV === 'production') { console.error('Demo data cannot be loaded in live mode.'); process.exit(1); }
const file = process.env.DCMS_DB || path.join(__dirname, '..', 'data', 'demo.db');
if (/dcms\.db$/.test(file) && process.env.FORCE !== '1') { console.error('Refusing to seed demo data into dcms.db. Use DCMS_DB=data/demo.db.'); process.exit(1); }
const db = open(file);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const day = (n) => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

const pw = hashPassword('demo-password');
const users = [['admin', 'Demo Director ICT', 'admin', null], ['social1', 'Demo Social Lead', 'social', null], ['social2', 'Demo Content Writer', 'social', null],
  ['outreach1', 'Demo Outreach Lead', 'outreach', null], ['outreach2', 'Demo Outreach Officer', 'outreach', null], ['field1', 'Demo Field Coordinator', 'field_coord', null],
  ['council1', 'Demo Council Member', 'council', null]];
const insU = db.prepare('INSERT OR IGNORE INTO users (username, full_name, role, lga_id, password_hash) VALUES (?,?,?,?,?)');
for (const u of users) insU.run(...u, pw);
const lgas = db.prepare('SELECT id, name FROM lgas').all();
lgas.forEach((l, i) => insU.run(`canvasser${i + 1}`, `Demo Canvasser ${l.name}`, 'canvasser', l.id, pw));

db.tx(() => {
  for (const l of lgas) {
    for (let w = 1; w <= 4; w++) {
      const wid = Number(db.prepare('INSERT OR IGNORE INTO wards (lga_id, name, code) VALUES (?,?,?)').run(l.id, `Demo Ward ${w}`, `D${l.id}${w}`).lastInsertRowid)
        || db.prepare('SELECT id FROM wards WHERE lga_id=? AND name=?').get(l.id, `Demo Ward ${w}`).id;
      for (let p = 1; p <= 6; p++) db.prepare('INSERT OR IGNORE INTO polling_units (ward_id, name, code, registered_voters) VALUES (?,?,?,?)').run(wid, `Demo PU ${p}`, `DEMO/${l.id}/${w}/${String(p).padStart(3, '0')}`, 300 + Math.floor(rnd() * 900));
    }
  }
  const pus = db.prepare('SELECT pu.id, pu.ward_id, w.lga_id FROM polling_units pu JOIN wards w ON w.id = pu.ward_id').all();
  const first = ['Amina', 'Bitrus', 'Grace', 'Yakubu', 'Esther', 'Danjuma', 'Ruth', 'Ishaya', 'Hannatu', 'Joseph', 'Lydia', 'Samaila', 'Rhoda', 'Emmanuel', 'Comfort', 'Ayuba'];
  const last = ['Bako', 'Gyang', 'Audu', 'Kure', 'Tagwai', 'Zamani', 'Dauda', 'Kantiok', 'Maigari', 'Yohanna', 'Bawa', 'Gambo'];
  const insP = db.prepare(`INSERT OR IGNORE INTO people (full_name, phone, gender, age_band, lga_id, ward_id, pu_id, role, agent_status, has_pvc, tags, consent_sms, consent_whatsapp, consent_at, consent_source, source, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (let i = 0; i < 1200; i++) {
    const pu = pick(pus); const role = i < pus.length ? 'pu_agent' : pick(['supporter', 'supporter', 'supporter', 'volunteer', 'canvasser']);
    const agentPu = role === 'pu_agent' ? pus[i] : pu;
    const created = new Date(Date.now() - rnd() * 60 * 86400e3).toISOString();
    const sms = rnd() < 0.8 ? 1 : 0;
    insP.run(`${pick(first)} ${pick(last)}`, `+234700${String(1000000 + i).slice(-7)}`, pick(['F', 'M']), pick(['18-24', '25-34', '35-44', '45-54', '55+']),
      agentPu.lga_id, agentPu.ward_id, agentPu.id, role, role === 'pu_agent' ? pick(['nominated', 'trained', 'accredited']) : null, rnd() < 0.7 ? 1 : 0,
      pick(['', 'youth', 'women', 'farmers', 'youth,students']), sms, rnd() < 0.5 ? 1 : 0, sms ? created : null, sms ? 'demo' : null, 'demo', created, created);
  }
  const reporters = db.prepare("SELECT id, lga_id FROM users WHERE role='canvasser'").all();
  const types = ['door_to_door', 'door_to_door', 'door_to_door', 'rally', 'town_hall', 'stakeholder_meeting', 'pvc_drive', 'agent_training'];
  for (let i = 0; i < 260; i++) {
    const r = pick(reporters); const ward = pick(db.prepare('SELECT id FROM wards WHERE lga_id=?').all(r.lga_id)); const d = Math.floor(rnd() * 30);
    const type = pick(types); const people = type === 'rally' ? 300 + Math.floor(rnd() * 2000) : 10 + Math.floor(rnd() * 80);
    db.prepare(`INSERT OR IGNORE INTO field_reports (client_uuid, reporter_id, type, lga_id, ward_id, activity_date, households_reached, people_reached, new_supporters, summary, urgent, status, submitted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(`demo-${i}`, r.id, type, r.lga_id, ward.id, day(d), type === 'door_to_door' ? Math.floor(people / 4) : 0, people, Math.floor(people * 0.08),
      'DEMO report: ' + type.replace(/_/g, ' ') + ' in ' + 'Demo Ward', rnd() < 0.03 ? 1 : 0, pick(['submitted', 'verified', 'verified']), new Date(Date.parse(day(d) + 'T15:00:00Z')).toISOString());
  }
  const acc = [['facebook', 'Demo Official Page'], ['x', '@DemoSMK2027'], ['instagram', '@demo.smk2027'], ['tiktok', '@demosmk2027'], ['youtube', 'Demo SMK TV']];
  for (const [p, h] of acc) db.prepare("INSERT OR IGNORE INTO social_accounts (platform, handle, kind) VALUES (?,?, 'official')").run(p, h);
  for (const a of db.prepare('SELECT id, platform FROM social_accounts').all()) {
    let f = { facebook: 82000, x: 31000, instagram: 18000, tiktok: 12000, youtube: 4000 }[a.platform] || 5000;
    for (let d = 45; d >= 0; d--) {
      f += Math.floor(rnd() * f * 0.004);
      const reach = Math.floor(f * (0.2 + rnd() * 0.6));
      db.prepare('INSERT OR IGNORE INTO social_metrics (account_id, date, followers, reach, impressions, engagements) VALUES (?,?,?,?,?,?)').run(a.id, day(d), f, reach, Math.floor(reach * 1.6), Math.floor(reach * 0.05));
    }
  }
  const sw = db.prepare("SELECT id FROM users WHERE username='social1'").get().id;
  const inc = [['facebook', 'DEMO: Doctored image claiming the Senator skipped a security briefing', 'misinformation', 'high', 'resolved'],
    ['whatsapp_channel', 'DEMO: Voice note falsely saying the Kafanchan rally is cancelled', 'misinformation', 'critical', 'responding'],
    ['x', 'DEMO: Parody account using the campaign logo', 'impersonation', 'medium', 'new'],
    ['tiktok', 'DEMO: Clip edited to misquote a town hall answer', 'attack', 'high', 'assessing']];
  inc.forEach(([p, s, c, sev, st], i) => {
    const det = new Date(Date.now() - (i * 9 + 2) * 3600e3).toISOString();
    db.prepare('INSERT INTO incidents (platform, summary, category, severity, status, reported_by, assigned_to, detected_at, first_response_at, resolved_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(p, s, c, sev, st, sw, sw, det, ['resolved', 'responding'].includes(st) ? new Date(Date.parse(det) + 40 * 60e3).toISOString() : null, st === 'resolved' ? new Date(Date.parse(det) + 5 * 3600e3).toISOString() : null);
  });
  for (let i = 0; i < 12; i++) {
    const t = new Date(Date.now() + (i - 5) * 86400e3); t.setUTCHours(9 + (i % 3) * 4, 0, 0, 0);
    db.prepare('INSERT INTO posts (title, body, theme, account_ids, scheduled_at, status, created_by, published_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(`DEMO post ${i + 1}`, 'DEMO: campaign message text.', pick(['Achievements', 'Security', 'Youth', 'Agriculture']), '1,2', t.toISOString(), i < 5 ? 'published' : pick(['draft', 'in_review', 'approved']), sw, i < 5 ? t.toISOString() : null);
  }
});
console.log(`Demo data in ${file}. Users: admin, social1, social2, outreach1, outreach2, field1, council1, canvasser1-8 — password "demo-password".`);
