'use strict';
// Prints the go-live checklist for a database:  sudo -u dcms env $(cat /etc/dcms.env | xargs) npm run check:live
const path = require('node:path');
const { open } = require('../src/db');
const { readiness } = require('../src/live');

const r = readiness(open(process.env.DCMS_DB || path.join(__dirname, '..', 'data', 'dcms.db')));
for (const c of r.checks) console.log(`${c.ok ? '  ok ' : c.level === 'blocker' ? ' FAIL' : ' warn'}  ${c.title}${c.fix ? `\n        → ${c.fix}` : ''}`);
console.log(r.ready ? '\nReady to go live (HTTPS is checked from the browser, under Administration → Go-live checklist).' : `\n${r.blockers} blocker(s) left.`);
process.exit(r.ready ? 0 : 1);
