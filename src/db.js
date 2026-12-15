'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// The eight LGAs of Kaduna South Senatorial District (Kaduna Zone 3).
// Wards and polling units are not seeded: import them from the INEC list (see docs/GEOGRAPHY.md).
const LGAS = ['Jaba', "Jema'a", 'Kachia', 'Kagarko', 'Kaura', 'Kauru', 'Sanga', 'Zangon Kataf'];

const DEFAULT_SETTINGS = {
  campaign_name: 'SMK 2027 — Kaduna South Senatorial District',
  election_date: '',              // YYYY-MM-DD, set by admin once INEC confirms
  silence_hours_before: '24',     // Electoral Act 2022 s.94: campaigns end 24h before election day
  poll_close_hour: '18',          // local hour after which the silence window ends on election day
  silence_allowed_categories: 'agent_logistics',
  sms_sender_id: 'SMK2027',
  sms_opt_out_footer: 'Reply STOP to opt out.',
  sms_provider: 'console',            // 'none' on a new live database, see open()
  send_rate_per_minute: '600',
  incident_sla_minutes: JSON.stringify({ critical: 30, high: 120, medium: 360, low: 1440 }),
};

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

  const insLga = db.prepare('INSERT OR IGNORE INTO lgas (name) VALUES (?)');
  for (const n of LGAS) insLga.run(n);
  const insSet = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSet.run(k, k === 'sms_provider' && process.env.NODE_ENV === 'production' ? 'none' : v);
  db.prepare("DELETE FROM settings WHERE key = 'whatsapp_provider'").run();

  db.tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  db.setting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
  db.setSetting = (k, v) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  return db;
}

module.exports = { open, LGAS, DEFAULT_SETTINGS };
