'use strict';
// Machine API for the Election Management System and the Situation Room. Authenticate with X-API-Key.
const express = require('express');
const { int, isDate, bad } = require('../util');
const { requireScope } = require('../auth');
const { audit } = require('../audit');
const { importGeography } = require('../geo');
const { createIncident, decorateIncident } = require('./social');
const { publicReport } = require('./field');
const { dashboard } = require('./dashboard');

const since = (q) => (q && !Number.isNaN(Date.parse(q)) ? new Date(q).toISOString() : '0000');

module.exports = (db) => {
  const r = express.Router();

  r.get('/geo', requireScope('geo:read'), (_req, res) => {
    res.json(db.prepare(`SELECT l.name lga, w.name ward, w.code ward_code, pu.name pu, pu.code pu_code, pu.registered_voters
      FROM polling_units pu JOIN wards w ON w.id=pu.ward_id JOIN lgas l ON l.id=w.lga_id ORDER BY l.name, w.name, pu.code`).all());
  });
  r.post('/geo/import', requireScope('geo:write'), (req, res) => {
    const out = importGeography(db, req.body?.csv || ''); audit(db, req, 'import', 'geography', null, { rows: out.rows }); res.json(out);
  });

  // PU agents for EMS deployment / result collation. updated_since lets EMS sync incrementally.
  r.get('/agents', requireScope('agents:read'), (req, res) => {
    const args = [since(req.query.updated_since)]; let extra = '';
    if (int(req.query.lga_id)) { extra += ' AND p.lga_id = ?'; args.push(int(req.query.lga_id)); }
    if (req.query.status) { extra += ' AND p.agent_status = ?'; args.push(String(req.query.status)); }
    const rows = db.prepare(`SELECT p.id, p.full_name, p.phone, p.agent_status, l.name lga, w.name ward, w.code ward_code, pu.name pu, pu.code pu_code, p.updated_at
      FROM people p LEFT JOIN lgas l ON l.id=p.lga_id LEFT JOIN wards w ON w.id=p.ward_id LEFT JOIN polling_units pu ON pu.id=p.pu_id
      WHERE p.role='pu_agent' AND p.updated_at > ? ${extra} ORDER BY p.updated_at`).all(...args);
    audit(db, req, 'api_read', 'agents', null, { count: rows.length });
    res.json({ count: rows.length, agents: rows });
  });

  r.get('/field-reports', requireScope('field:read'), (req, res) => {
    const args = [since(req.query.since)]; let extra = '';
    if (req.query.urgent === '1') extra += ' AND r.urgent = 1';
    const rows = db.prepare(`SELECT r.*, u.full_name reporter_name, l.name lga_name, w.name ward_name, pu.name pu_name,
        (SELECT COUNT(*) FROM report_photos ph WHERE ph.report_id=r.id) photo_count
      FROM field_reports r JOIN users u ON u.id=r.reporter_id JOIN lgas l ON l.id=r.lga_id LEFT JOIN wards w ON w.id=r.ward_id LEFT JOIN polling_units pu ON pu.id=r.pu_id
      WHERE r.submitted_at > ? ${extra} ORDER BY r.submitted_at LIMIT 1000`).all(...args);
    res.json({ count: rows.length, reports: rows.map(publicReport) });
  });

  r.get('/incidents', requireScope('incidents:read'), (req, res) => {
    const rows = db.prepare('SELECT * FROM incidents WHERE created_at > ? ORDER BY created_at LIMIT 1000').all(since(req.query.since));
    res.json({ count: rows.length, incidents: rows.map((i) => decorateIncident(db, i)) });
  });
  // The Situation Room escalates an online threat it has spotted.
  r.post('/incidents', requireScope('incidents:write'), (req, res) => {
    const id = createIncident(db, { ...req.body, source: 'situation_room' }, null, 'situation_room');
    audit(db, req, 'create', 'incident', id); res.status(201).json({ id });
  });

  r.get('/summary', requireScope('summary:read'), (req, res) => {
    const to = isDate(req.query.to) ? req.query.to : new Date().toISOString().slice(0, 10);
    const from = isDate(req.query.from) ? req.query.from : new Date(Date.parse(to) - 6 * 86400e3).toISOString().slice(0, 10);
    if (from > to) throw bad('from is after to');
    res.json(dashboard(db, { from, to, lga: int(req.query.lga_id) }));
  });
  return r;
};
