'use strict';
// Live (production) mode and the go-live checklist.
const fs = require('node:fs');
const path = require('node:path');

const isLive = () => process.env.NODE_ENV === 'production';

const SMS_GATEWAYS = {
  termii: ['TERMII_API_KEY'],
  africastalking: ['AT_USERNAME', 'AT_API_KEY'],
};
const missingKeys = (gw) => (SMS_GATEWAYS[gw] || []).filter((k) => !process.env[k]);

// Anything created by scripts/seed-demo.js
function demoDataFound(db) {
  const q = (sql) => db.prepare(sql).get().n;
  const found = {
    users: q("SELECT COUNT(*) n FROM users WHERE full_name LIKE 'Demo %'"),
    people: q("SELECT COUNT(*) n FROM people WHERE source = 'demo'"),
    wards: q("SELECT COUNT(*) n FROM wards WHERE name LIKE 'Demo Ward %'"),
    reports: q("SELECT COUNT(*) n FROM field_reports WHERE client_uuid LIKE 'demo-%'"),
    incidents: q("SELECT COUNT(*) n FROM incidents WHERE summary LIKE 'DEMO:%'"),
    posts: q("SELECT COUNT(*) n FROM posts WHERE title LIKE 'DEMO post%'"),
    pages: q("SELECT COUNT(*) n FROM social_accounts WHERE handle LIKE '%Demo%' OR handle LIKE '%demo%'"),
  };
  return Object.values(found).some(Boolean) ? found : null;
}

function latestBackup() {
  const dir = process.env.DCMS_BACKUP_DIR;
  if (!dir) return null;
  try {
    return fs.readdirSync(dir).filter((f) => /^dcms-.*\.db(\.gz)?$/.test(f))
      .map((f) => fs.statSync(path.join(dir, f)).mtimeMs).sort((a, b) => b - a)[0] || null;
  } catch { return null; }
}

// level: 'blocker' must pass before launch; 'recommended' should.
function readiness(db, { https } = {}) {
  const c = [];
  const add = (id, level, ok, title, fix) => c.push({ id, level, ok: !!ok, title, fix: ok ? null : fix });
  const n = (sql, ...a) => db.prepare(sql).get(...a).n;

  add('live_mode', 'blocker', isLive(), 'Server runs in live mode', 'Start the server with NODE_ENV=production (the systemd unit in deploy/ does this).');
  if (https !== undefined) add('https', 'blocker', https, 'Site is served over HTTPS', 'Put the server behind Caddy or nginx with a certificate (deploy/Caddyfile).');
  const demo = demoDataFound(db);
  add('no_demo', 'blocker', !demo, 'No demo data in the database', `Demo records found (${demo ? Object.entries(demo).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') : ''}). Start from a fresh database file.`);
  const tok = process.env.DCMS_HOOK_TOKEN || '';
  add('hook_token', 'blocker', tok.length >= 24, 'Gateway callback token set', 'Set DCMS_HOOK_TOKEN (24+ random characters) so delivery reports and STOP replies are accepted.');
  const gw = db.setting('sms_provider');
  add('sms_gateway', 'blocker', SMS_GATEWAYS[gw] && !missingKeys(gw).length, 'SMS gateway connected',
    SMS_GATEWAYS[gw] ? `Set ${missingKeys(gw).join(', ')} in /etc/dcms.env and restart.` : 'Choose Termii or Africa\'s Talking in Settings and put its API key in /etc/dcms.env.');
  add('sender_id', 'recommended', !!db.setting('sms_sender_id'), 'SMS sender ID set', 'Enter the sender ID the gateway approved.');
  add('dlr', 'recommended', n("SELECT COUNT(*) n FROM messages WHERE status='delivered' AND provider NOT IN ('console')") > 0,
    'Delivery reports are coming back', 'Send a test campaign to staff phones and check it shows “Delivered”. If not, set the delivery-report URL in the gateway dashboard.');
  const missingWards = db.prepare('SELECT name FROM lgas l WHERE NOT EXISTS (SELECT 1 FROM wards w WHERE w.lga_id = l.id)').all().map((r) => r.name);
  add('wards', 'blocker', !missingWards.length, 'Wards loaded for all 8 LGAs', `Import the INEC ward list. Missing: ${missingWards.join(', ')}.`);
  add('pus', 'blocker', n('SELECT COUNT(*) n FROM polling_units') > 0, 'Polling units loaded', 'Import the INEC polling unit list (Administration → Geography).');
  add('election_date', 'blocker', !!db.setting('election_date'), 'Election date set', 'Enter the INEC election date in Settings; the silence period depends on it.');
  const role = (r) => n("SELECT COUNT(*) n FROM users WHERE active=1 AND role IN (?, 'admin')", r);
  add('two_outreach', 'blocker', role('outreach') >= 2, 'Two people can approve bulk SMS', 'Bulk messages need a second approver: create at least two outreach (or admin) accounts.');
  add('two_social', 'recommended', role('social') >= 2, 'Two people can approve social posts', 'Create at least two social media accounts.');
  add('two_admins', 'recommended', n("SELECT COUNT(*) n FROM users WHERE active=1 AND role='admin'") >= 2, 'A second administrator exists', 'Create a second admin so one lost password cannot lock you out.');
  add('pages', 'recommended', n('SELECT COUNT(*) n FROM social_accounts WHERE active=1') > 0, 'Campaign pages registered', 'Add the official pages under Social media → Pages & metrics.');
  add('situation_room', 'recommended', n('SELECT COUNT(*) n FROM webhooks WHERE active=1') > 0, 'Situation Room receives urgent alerts', 'Add the Situation Room webhook under EMS & Situation Room.');
  const b = latestBackup();
  add('backups', 'blocker', b && Date.now() - b < 26 * 3600e3, 'A backup was taken in the last 26 hours',
    process.env.DCMS_BACKUP_DIR ? 'Check the backup timer (deploy/dcms-backup.timer) is running.' : 'Set DCMS_BACKUP_DIR and enable the backup timer in deploy/.');
  const blockers = c.filter((x) => x.level === 'blocker' && !x.ok).length;
  return { ready: blockers === 0, blockers, checks: c };
}

module.exports = { isLive, demoDataFound, readiness, SMS_GATEWAYS, missingKeys };
