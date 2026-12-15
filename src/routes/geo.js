'use strict';
const express = require('express');
const { int, bad, notFound, str } = require('../util');
const { requireUser, requireRole } = require('../auth');
const { importGeography } = require('../geo');
const { audit } = require('../audit');

module.exports = (db) => {
  const r = express.Router();
  r.get('/lgas', requireUser, (_req, res) => {
    res.json(db.prepare(`SELECT l.id, l.name, l.code,
      (SELECT COUNT(*) FROM wards w WHERE w.lga_id = l.id) AS wards,
      (SELECT COUNT(*) FROM polling_units p JOIN wards w ON w.id = p.ward_id WHERE w.lga_id = l.id) AS pus
      FROM lgas l ORDER BY l.name`).all());
  });
  r.get('/wards', requireUser, (req, res) => {
    const lga = int(req.query.lga_id);
    res.json(db.prepare(`SELECT w.id, w.name, w.code, w.lga_id, (SELECT COUNT(*) FROM polling_units p WHERE p.ward_id = w.id) AS pus
      FROM wards w ${lga ? 'WHERE w.lga_id = ?' : ''} ORDER BY w.name`).all(...(lga ? [lga] : [])));
  });
  r.get('/pus', requireUser, (req, res) => {
    const ward = int(req.query.ward_id); if (!ward) throw bad('ward_id is required');
    res.json(db.prepare('SELECT id, name, code, registered_voters FROM polling_units WHERE ward_id = ? ORDER BY code, name').all(ward));
  });
  r.post('/import', requireRole('admin'), (req, res) => {
    const out = importGeography(db, req.body?.csv || '');
    audit(db, req, 'import', 'geography', null, { rows: out.rows, wards: out.wards_created, pus: out.pus_created });
    res.json(out);
  });
  r.post('/wards', requireRole('admin'), (req, res) => {
    const lga = int(req.body?.lga_id); const name = str(req.body?.name, 120);
    if (!lga || !name) throw bad('lga_id and name are required');
    const id = Number(db.prepare('INSERT INTO wards (lga_id, name, code) VALUES (?,?,?)').run(lga, name, str(req.body.code, 40)).lastInsertRowid);
    audit(db, req, 'create', 'ward', id); res.status(201).json({ id });
  });
  r.post('/pus', requireRole('admin'), (req, res) => {
    const ward = int(req.body?.ward_id); const name = str(req.body?.name, 200);
    if (!ward || !name) throw bad('ward_id and name are required');
    if (!db.prepare('SELECT 1 FROM wards WHERE id=?').get(ward)) throw notFound('Ward not found');
    const id = Number(db.prepare('INSERT INTO polling_units (ward_id, name, code, registered_voters) VALUES (?,?,?,?)').run(ward, name, str(req.body.code, 40), int(req.body.registered_voters)).lastInsertRowid);
    audit(db, req, 'create', 'polling_unit', id); res.status(201).json({ id });
  });
  return r;
};
