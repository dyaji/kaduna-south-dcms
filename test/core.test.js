'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone, parseCsv, toCsv } = require('../src/util');
const { open } = require('../src/db');
const M = require('../src/messaging');

test('Nigerian phone numbers normalise to E.164', () => {
  assert.equal(normalizePhone('0803 123 4567'), '+2348031234567');
  assert.equal(normalizePhone('+234 803-123-4567'), '+2348031234567');
  assert.equal(normalizePhone('2348031234567'), '+2348031234567');
  assert.equal(normalizePhone('002348031234567'), '+2348031234567');
  assert.equal(normalizePhone('07012345678'), '+2347012345678');
  assert.equal(normalizePhone('09161234567'), '+2349161234567');
  assert.equal(normalizePhone('0603 123 4567'), null);
  assert.equal(normalizePhone('12345'), null);
});

test('CSV round trip handles quotes and blocks formula injection', () => {
  const rows = parseCsv('Full Name,phone\r\n"Bako, Amina",0803\n"Say ""hi""",+2348031234567\n');
  assert.deepEqual(rows, [{ full_name: 'Bako, Amina', phone: '0803' }, { full_name: 'Say "hi"', phone: '+2348031234567' }]);
  const out = toCsv([{ a: '=HYPERLINK("x")', b: '+2348031234567', c: '-cmd' }], ['a', 'b', 'c']);
  assert.match(out, /^a,b,c\r\n"'=HYPERLINK\(""x""\)",\+2348031234567,'-cmd\r\n$/);
});

test('database seeds the eight LGAs of Kaduna South', () => {
  const db = open(':memory:');
  assert.deepEqual(db.prepare('SELECT name FROM lgas ORDER BY name').all().map((r) => r.name),
    ['Jaba', "Jema'a", 'Kachia', 'Kagarko', 'Kaura', 'Kauru', 'Sanga', 'Zangon Kataf']);
});

test('campaign silence window follows election date (WAT)', () => {
  const db = open(':memory:');
  db.setSetting('election_date', '2027-02-20');
  const [w] = M.silenceWindows(db);
  assert.equal(w.start, '2027-02-18T23:00:00.000Z'); // 00:00 WAT on 19 Feb
  assert.equal(w.end, '2027-02-20T17:00:00.000Z');   // 18:00 WAT on election day
  assert.equal(M.categoryAllowedNow(db, 'mobilisation', new Date('2027-02-19T12:00:00Z')).ok, false);
  assert.equal(M.categoryAllowedNow(db, 'agent_logistics', new Date('2027-02-19T12:00:00Z')).ok, true);
  assert.equal(M.categoryAllowedNow(db, 'mobilisation', new Date('2027-02-18T22:59:00Z')).ok, true);
  assert.equal(M.categoryAllowedNow(db, 'mobilisation', new Date('2027-02-20T17:00:00Z')).ok, true);
});

test('message rendering and SMS segment counting', () => {
  assert.equal(M.render('Hello {first_name} of {ward}', { full_name: 'Amina Bako', ward: 'Kafanchan A' }), 'Hello Amina of Kafanchan A');
  assert.equal(M.smsSegments('a'.repeat(160)), 1);
  assert.equal(M.smsSegments('a'.repeat(161)), 2);
  assert.equal(M.smsSegments('ẹ'.repeat(70)), 1);
  assert.equal(M.smsSegments('ẹ'.repeat(71)), 2);
});
