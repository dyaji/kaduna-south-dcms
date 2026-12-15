'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { bad, notFound, forbidden, int, str, oneOf, nonNeg, bool, isDate, now } = require('../util');
const { requireRole, lgaScope } = require('../auth');
const { audit } = require('../audit');
const { resolveGeo } = require('../people');
const webhooks = require('../webhooks');

const TYPES = ['door_to_door', 'rally', 'town_hall', 'stakeholder_meeting', 'pvc_drive', 'agent_training', 'incident', 'other'];
const MAX_PHOTOS = 5; const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

module.exports = (db, uploadDir) => {
  const r = express.Router();
  fs.mkdirSync(uploadDir, { recursive: true });
  const reporters = requireRole('field_coord', 'canvasser');
  const readers = requireRole('field_coord', 'canvasser', 'council');

  function scope(req) {
    const where = []; const args = [];
    if (req.user.role === 'canvasser') { where.push('r.reporter_id = ?'); args.push(req.user.id); }
    const lim = lgaScope(req); if (lim) { where.push('r.lga_id = ?'); args.push(lim); }
    return { where, args };
  }
  const SELECT = `SELECT r.*, u.full_name reporter_name, l.name lga_name, w.name ward_name, pu.name pu_name,
      (SELECT COUNT(*) FROM report_photos ph WHERE ph.report_id = r.id) photo_count
    FROM field_reports r JOIN users u ON u.id=r.reporter_id JOIN lgas l ON l.id=r.lga_id
    LEFT JOIN wards w ON w.id=r.ward_id LEFT JOIN polling_units pu ON pu.id=r.pu_id`;

  r.post('/reports', reporters, (req, res) => {
    const b = req.body || {};
    const uuid = str(b.client_uuid, 64);
    if (!uuid || !/^[A-Za-z0-9-]{8,64}$/.test(uuid)) throw bad('client_uuid is required');
    const prior = db.prepare('SELECT id, reporter_id FROM field_reports WHERE client_uuid=?').get(uuid);
    if (prior) { // a retry from the phone's offline queue
      if (prior.reporter_id !== req.user.id) throw bad('Duplicate report id');
      return res.json({ id: prior.id, duplicate: true });
    }
    const type = oneOf(b.type, TYPES, 'type'); if (!type) throw bad('Activity type is required');
    const geo = resolveGeo(db, b);
    if (!geo.lga_id) throw bad('LGA is required');
    const lim = lgaScope(req); if (lim && geo.lga_id !== lim) throw forbidden('You can only report for your own LGA');
    const date = isDate(b.activity_date) ? b.activity_date : now().slice(0, 10);
    if (date > new Date(Date.now() + 86400e3).toISOString().slice(0, 10)) throw bad('Activity date is in the future');
    const summary = str(b.summary, 4000); if (!summary) throw bad('Summary is required');
    const lat = b.lat == null || b.lat === '' ? null : Number(b.lat); const lng = b.lng == null || b.lng === '' ? null : Number(b.lng);
    if ((lat != null && !(lat >= 3 && lat <= 15)) || (lng != null && !(lng >= 2 && lng <= 15))) throw bad('GPS position is outside Nigeria');

    const photos = Array.isArray(b.photos) ? b.photos : [];
    if (photos.length > MAX_PHOTOS) throw bad(`At most ${MAX_PHOTOS} photos per report`);
    const decoded = photos.map((p, i) => {
      const data = String(p?.data ?? p).replace(/^data:[^,]*,/, '');
      const buf = Buffer.from(data, 'base64');
      if (buf.length > MAX_PHOTO_BYTES) throw bad(`Photo ${i + 1} is larger than 4 MB`);
      const kind = sniff(buf); if (!kind) throw bad(`Photo ${i + 1} is not a JPEG, PNG or WebP image`);
      return { buf, mime: kind[0], ext: kind[1] };
    });

    const urgent = bool(b.urgent) || type === 'incident' ? 1 : 0;
    const written = [];
    let id;
    try {
      id = db.tx(() => {
        const rid = Number(db.prepare(`INSERT INTO field_reports (client_uuid, reporter_id, type, lga_id, ward_id, pu_id, activity_date, households_reached, people_reached, new_supporters, summary, issues, urgent, lat, lng)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uuid, req.user.id, type, geo.lga_id, geo.ward_id, geo.pu_id, date, nonNeg(b.households_reached), nonNeg(b.people_reached), nonNeg(b.new_supporters), summary, str(b.issues, 2000), urgent, lat, lng).lastInsertRowid);
        for (const p of decoded) {
          const name = `${rid}-${crypto.randomBytes(8).toString('hex')}.${p.ext}`;
          fs.writeFileSync(path.join(uploadDir, name), p.buf); written.push(name);
          db.prepare('INSERT INTO report_photos (report_id, file_name, mime, bytes) VALUES (?,?,?,?)').run(rid, name, p.mime, p.buf.length);
        }
        return rid;
      });
    } catch (e) { for (const n of written) fs.rmSync(path.join(uploadDir, n), { force: true }); throw e; }

    audit(db, req, 'create', 'field_report', id, { type, urgent });
    const full = db.prepare(`${SELECT} WHERE r.id=?`).get(id);
    webhooks.emit(db, 'field_report.created', publicReport(full));
    if (urgent) webhooks.emit(db, 'field_report.urgent', publicReport(full));
    res.status(201).json({ id });
  });

  r.get('/reports', readers, (req, res) => {
    const s = scope(req); const q = req.query;
    if (int(q.lga_id)) { s.where.push('r.lga_id = ?'); s.args.push(int(q.lga_id)); }
    if (int(q.ward_id)) { s.where.push('r.ward_id = ?'); s.args.push(int(q.ward_id)); }
    if (TYPES.includes(q.type)) { s.where.push('r.type = ?'); s.args.push(q.type); }
    if (['submitted', 'verified', 'flagged'].includes(q.status)) { s.where.push('r.status = ?'); s.args.push(q.status); }
    if (q.urgent === '1') s.where.push('r.urgent = 1');
    if (isDate(q.from)) { s.where.push('r.activity_date >= ?'); s.args.push(q.from); }
    if (isDate(q.to)) { s.where.push('r.activity_date <= ?'); s.args.push(q.to); }
    const w = s.where.length ? 'WHERE ' + s.where.join(' AND ') : '';
    const limit = Math.min(200, int(q.limit) || 50); const offset = Math.max(0, int(q.offset) || 0);
    res.json({
      total: db.prepare(`SELECT COUNT(*) n FROM field_reports r ${w}`).get(...s.args).n,
      rows: db.prepare(`${SELECT} ${w} ORDER BY r.submitted_at DESC LIMIT ? OFFSET ?`).all(...s.args, limit, offset),
    });
  });

  r.get('/reports/:id', readers, (req, res) => {
    const s = scope(req); s.where.push('r.id = ?'); s.args.push(int(req.params.id));
    const row = db.prepare(`${SELECT} WHERE ${s.where.join(' AND ')}`).get(...s.args); if (!row) throw notFound();
    row.photos = db.prepare('SELECT id, mime, bytes FROM report_photos WHERE report_id=?').all(row.id);
    res.json(row);
  });

  r.post('/reports/:id/review', requireRole('field_coord'), (req, res) => {
    const cur = db.prepare('SELECT * FROM field_reports WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    const lim = lgaScope(req); if (lim && cur.lga_id !== lim) throw forbidden();
    const status = oneOf(req.body?.status, ['verified', 'flagged', 'submitted'], 'status'); if (!status) throw bad('status is required');
    db.prepare('UPDATE field_reports SET status=?, reviewed_by=?, review_note=? WHERE id=?').run(status, req.user.id, str(req.body?.note, 1000), cur.id);
    audit(db, req, 'review', 'field_report', cur.id, { status });
    webhooks.emit(db, 'field_report.reviewed', { id: cur.id, status, note: str(req.body?.note, 1000) });
    res.json({ ok: true });
  });

  r.get('/photos/:id', readers, (req, res) => {
    const ph = db.prepare('SELECT ph.*, r.reporter_id, r.lga_id FROM report_photos ph JOIN field_reports r ON r.id = ph.report_id WHERE ph.id=?').get(int(req.params.id));
    if (!ph) throw notFound();
    if (req.user.role === 'canvasser' && ph.reporter_id !== req.user.id) throw notFound();
    const lim = lgaScope(req); if (lim && ph.lga_id !== lim) throw notFound();
    res.setHeader('content-type', ph.mime); res.setHeader('cache-control', 'private, max-age=86400');
    res.sendFile(path.join(uploadDir, path.basename(ph.file_name)));
  });
  return r;
};

function publicReport(r) {
  return { id: r.id, type: r.type, urgent: !!r.urgent, lga: r.lga_name, ward: r.ward_name, pu: r.pu_name, activity_date: r.activity_date,
    households_reached: r.households_reached, people_reached: r.people_reached, new_supporters: r.new_supporters,
    summary: r.summary, issues: r.issues, lat: r.lat, lng: r.lng, reporter: r.reporter_name, photo_count: r.photo_count, submitted_at: r.submitted_at, status: r.status };
}
module.exports.publicReport = publicReport;
