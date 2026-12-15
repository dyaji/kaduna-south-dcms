'use strict';
// Usage: npm run create-admin -- [username] ["Full Name"]   (password is read from the terminal)
const path = require('node:path');
const readline = require('node:readline');
const { open } = require('../src/db');
const { hashPassword } = require('../src/auth');

const db = open(process.env.DCMS_DB || path.join(__dirname, '..', 'data', 'dcms.db'));
const username = process.argv[2] || 'admin';
const fullName = process.argv[3] || 'Director, ICT & Digital Campaign';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(`Password for ${username} (min 10 chars): `, (pw) => {
  rl.close();
  if (!pw || pw.length < 10) { console.error('Password too short'); process.exit(1); }
  const ex = db.prepare('SELECT id FROM users WHERE username=?').get(username);
  if (ex) db.prepare("UPDATE users SET password_hash=?, role='admin', active=1 WHERE id=?").run(hashPassword(pw), ex.id);
  else db.prepare("INSERT INTO users (username, full_name, role, password_hash) VALUES (?,?, 'admin', ?)").run(username, fullName, hashPassword(pw));
  console.log(ex ? 'Password reset; user is admin.' : 'Admin created.');
});
