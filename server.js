'use strict';
const path = require('node:path');
const { open } = require('./src/db');
const { createApp } = require('./src/app');
const messaging = require('./src/messaging');
const webhooks = require('./src/webhooks');
const { hashPassword } = require('./src/auth');

const dbFile = process.env.DCMS_DB || path.join(__dirname, 'data', 'dcms.db');
const db = open(dbFile);

// First start: create the admin account from env, or say how to.
if (!db.prepare('SELECT COUNT(*) n FROM users').get().n) {
  const pw = process.env.DCMS_ADMIN_PASSWORD;
  if (pw && pw.length >= 10) {
    db.prepare("INSERT INTO users (username, full_name, role, password_hash) VALUES (?, ?, 'admin', ?)")
      .run(process.env.DCMS_ADMIN_USER || 'admin', 'Director, ICT & Digital Campaign', hashPassword(pw));
    console.log(`Created admin user "${process.env.DCMS_ADMIN_USER || 'admin'}".`);
  } else {
    console.log('No users yet. Run: npm run create-admin   (or start once with DCMS_ADMIN_PASSWORD set)');
  }
}

const app = createApp(db, {
  uploadDir: process.env.DCMS_UPLOADS || path.join(path.dirname(dbFile), 'uploads'),
  trustProxy: process.env.TRUST_PROXY || 'loopback',
});
const port = Number(process.env.PORT || 8080);
const server = app.listen(port, () => console.log(`DCMS listening on http://localhost:${port}`));

// background workers: message queue every 2 s, webhook deliveries every 10 s
let busyMsg = false; let busyHook = false;
const t1 = setInterval(async () => { if (busyMsg) return; busyMsg = true; try { await messaging.tick(db); } catch (e) { console.error('messaging', e); } finally { busyMsg = false; } }, 2000);
const t2 = setInterval(async () => { if (busyHook) return; busyHook = true; try { await webhooks.deliverDue(db); } catch (e) { console.error('webhooks', e); } finally { busyHook = false; } }, 10000);

function shutdown() { clearInterval(t1); clearInterval(t2); server.close(() => { db.close(); process.exit(0); }); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
