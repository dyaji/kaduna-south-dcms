'use strict';
const express = require('express');
const { bad, notFound, forbidden, int, str, parseCsv, toCsv, normalizePhone } = require('../util');
const { requireRole, lgaScope } = require('../auth');
const { audit } = require('../audit');
const P = require('../people');
const webhooks = require('../webhooks');

module.exports = (db) => {
  const r = express.Router();
  const readers = requireRole('field_coord', 'outreach', 'canvasser');
  const writers = requireRole('field_coord', 'canvasser');
  const managers = requireRole('field_coord');

  function filters(req) {
    const q = req.query; const where = []; const args = [];
    const lim = lgaScope(req);
    if (lim) { where.push('p.lga_id = ?'); args.push(lim); }
    if (req.user.role === 'canvasser') { where.push('p.registered_by = ?'); args.push(req.user.id); }
    for (const k of ['lga_id', 'ward_id', 'pu_id']) if (int(q[k])) { where.push(`p.${k} = ?`); args.push(int(q[k])); }
    if (q.role && P.ROLES.includes(q.role)) { where.push('p.role = ?'); args.push(q.role); }
    if (q.agent_status && P.AGENT_STATUS.includes(q.agent_status)) { where.push('p.agent_status = ?'); args.push(q.agent_status); }
    if (q.consent === 'sms') where.push('p.consent_sms = 1 AND p.opted_out_at IS NULL');
    if (q.consent === 'whatsapp') where.push('p.consent_whatsapp = 1 AND p.opted_out_at IS NULL');
    if (q.consent === 'none') where.push('(p.consent_sms = 0 AND p.consent_whatsapp = 0) OR p.opted_out_at IS NOT NULL');
    if (q.tag) { where.push("(',' || p.tags || ',') LIKE ?"); args.push(`%,${String(q.tag).toLowerCase()},%`); }
    if (q.q) {
      const s = String(q.q).trim(); const ph = normalizePhone(s);
      if (ph) { where.push('(p.phone = ? OR p.alt_phone = ?)'); args.push(ph, ph); }
      else { where.push('p.full_name LIKE ?'); args.push(`%${s}%`); }
    }
    return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
  }
  const SELECT = `SELECT p.*, l.name AS lga_name, w.name AS ward_name, pu.name AS pu_name, pu.code AS pu_code
    FROM people p LEFT JOIN lgas l ON l.id = p.lga_id LEFT JOIN wards w ON w.id = p.ward_id LEFT JOIN polling_units pu ON pu.id = p.pu_id`;

  r.get('/', readers, (req, res) => {
    const f = filters(req);
    const limit = Math.min(200, int(req.query.limit) || 50); const offset = Math.max(0, int(req.query.offset) || 0);
    const total = db.prepare(`SELECT COUNT(*) n FROM people p ${f.sql}`).get(...f.args).n;
    const rows = db.prepare(`${SELECT} ${f.sql} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(...f.args, limit, offset);
    res.json({ total, rows });
  });

  r.get('/export.csv', managers, (req, res) => {
    const f = filters(req);
    const rows = db.prepare(`${SELECT} ${f.sql} ORDER BY l.name, w.name, p.full_name`).all(...f.args);
    audit(db, req, 'export', 'people', null, { count: rows.length, query: req.query });
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="dcms-people-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(toCsv(rows, ['id', 'full_name', 'phone', 'alt_phone', 'gender', 'age_band', 'lga_name', 'ward_name', 'pu_name', 'pu_code', 'role', 'agent_status', 'has_pvc', 'occupation', 'tags', 'consent_sms', 'consent_whatsapp', 'consent_at', 'opted_out_at', 'source', 'created_at']));
  });

  r.get('/summary', readers, (req, res) => {
    const lim = lgaScope(req);
    const w = lim ? 'WHERE p.lga_id = ?' : ''; const a = lim ? [lim] : [];
    res.json({
      by_role: db.prepare(`SELECT role, COUNT(*) n FROM people p ${w} GROUP BY role`).all(...a),
      by_lga: db.prepare(`SELECT l.id, l.name, COUNT(p.id) n, SUM(p.role='pu_agent') agents FROM lgas l LEFT JOIN people p ON p.lga_id = l.id ${lim ? 'AND p.lga_id = ?' : ''} GROUP BY l.id ORDER BY l.name`).all(...a),
      agents_by_status: db.prepare(`SELECT agent_status, COUNT(*) n FROM people p ${w ? w + ' AND' : 'WHERE'} role='pu_agent' GROUP BY agent_status`).all(...a),
    });
  });

  // PU agent coverage: which polling units have at least one agent
  r.get('/agent-coverage', requireRole('field_coord'), (req, res) => {
    const lim = lgaScope(req) || int(req.query.lga_id);
    res.json(db.prepare(`SELECT l.id lga_id, l.name lga, w.id ward_id, w.name ward, COUNT(DISTINCT pu.id) pus,
        COUNT(DISTINCT CASE WHEN p.id IS NOT NULL THEN pu.id END) covered,
        COUNT(DISTINCT CASE WHEN p.agent_status IN ('accredited','deployed') THEN pu.id END) accredited
      FROM wards w JOIN lgas l ON l.id = w.lga_id LEFT JOIN polling_units pu ON pu.ward_id = w.id
      LEFT JOIN people p ON p.pu_id = pu.id AND p.role = 'pu_agent'
      ${lim ? 'WHERE l.id = ?' : ''} GROUP BY w.id ORDER BY l.name, w.name`).all(...(lim ? [lim] : [])));
  });

  r.get('/:id', readers, (req, res) => {
    const f = filters(req);
    const row = db.prepare(`${SELECT} ${f.sql ? f.sql + ' AND' : 'WHERE'} p.id = ?`).get(...f.args, int(req.params.id));
    if (!row) throw notFound();
    row.messages = db.prepare('SELECT id, campaign_id, channel, status, sent_at, delivered_at FROM messages WHERE person_id=? ORDER BY id DESC LIMIT 20').all(row.id);
    res.json(row);
  });

  // Canvassers register supporters and volunteers; agent and coordinator roles are assigned by coordinators.
  const roleGuard = (req, f) => {
    if (req.user.role === 'canvasser' && !['supporter', 'volunteer'].includes(f.role)) throw forbidden('Canvassers can register supporters and volunteers only');
  };

  r.post('/', writers, (req, res) => {
    const f = P.personFields(db, req.body || {}, null, { lgaLimit: lgaScope(req) });
    roleGuard(req, f);
    const dup = db.prepare('SELECT id, full_name FROM people WHERE phone=?').get(f.phone);
    if (dup) return res.status(409).json({ error: `${f.phone} is already registered (${dup.full_name})`, existing_id: dup.id });
    const id = P.insertPerson(db, f, req.user.id);
    audit(db, req, 'create', 'person', id, { role: f.role, lga_id: f.lga_id });
    if (f.role === 'pu_agent') webhooks.emit(db, 'person.agent_updated', agentPayload(db, id));
    res.status(201).json({ id });
  });

  r.patch('/:id', writers, (req, res) => {
    const cur = db.prepare('SELECT * FROM people WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    const lim = lgaScope(req);
    if (lim && cur.lga_id !== lim) throw forbidden();
    if (req.user.role === 'canvasser' && cur.registered_by !== req.user.id) throw forbidden();
    const f = P.personFields(db, req.body || {}, cur, { lgaLimit: lim });
    roleGuard(req, f);
    if (f.phone !== cur.phone && db.prepare('SELECT 1 FROM people WHERE phone=? AND id<>?').get(f.phone, cur.id)) throw bad(`${f.phone} is already registered`);
    P.updatePerson(db, cur.id, f);
    audit(db, req, 'update', 'person', cur.id, Object.keys(req.body || {}));
    if (f.role === 'pu_agent' || cur.role === 'pu_agent') webhooks.emit(db, 'person.agent_updated', agentPayload(db, cur.id));
    res.json({ ok: true });
  });

  // Erasure (NDPA 2023 data-subject request): removes the record and blanks the phone on past messages.
  r.delete('/:id', requireRole('admin'), (req, res) => {
    const cur = db.prepare('SELECT id, role FROM people WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    db.tx(() => {
      db.prepare("UPDATE messages SET to_phone='[erased]', body='[erased]' WHERE person_id=?").run(cur.id);
      db.prepare("UPDATE inbound_messages SET from_phone='[erased]', body='[erased]' WHERE person_id=?").run(cur.id);
      db.prepare('DELETE FROM people WHERE id=?').run(cur.id);
    });
    audit(db, req, 'erase', 'person', cur.id, { reason: str(req.body?.reason, 200) });
    if (cur.role === 'pu_agent') webhooks.emit(db, 'person.agent_updated', { id: cur.id, removed: true });
    res.json({ ok: true });
  });

  // Bulk import. Columns: full_name, phone, lga, ward, pu_code|pu, role, gender, age_band, tags, consent_sms, consent_whatsapp, has_pvc, occupation, agent_status
  // Consent columns must reflect consent actually given; the import screen says so.
  r.post('/import', managers, (req, res) => {
    const rows = parseCsv(req.body?.csv || '');
    if (!rows.length) throw bad('CSV is empty');
    const mode = req.body?.on_duplicate === 'update' ? 'update' : 'skip';
    const lgaByName = new Map(db.prepare('SELECT id, name FROM lgas').all().map((l) => [l.name.toLowerCase().replace(/[^a-z]/g, ''), l.id]));
    const errors = []; let created = 0; let updated = 0; let skipped = 0;
    db.tx(() => {
      rows.forEach((row, i) => {
        const line = i + 2;
        try {
          const lga_id = row.lga ? lgaByName.get(row.lga.toLowerCase().replace(/[^a-z]/g, '')) : null;
          if (row.lga && !lga_id) throw bad(`Unknown LGA "${row.lga}"`);
          let ward_id = null; let pu_id = null;
          if (row.ward) {
            ward_id = db.prepare('SELECT id FROM wards WHERE name=? AND (? IS NULL OR lga_id=?)').get(row.ward, lga_id, lga_id)?.id;
            if (!ward_id) throw bad(`Unknown ward "${row.ward}"`);
          }
          if (row.pu_code) { pu_id = db.prepare('SELECT id FROM polling_units WHERE code=?').get(row.pu_code)?.id; if (!pu_id) throw bad(`Unknown PU code ${row.pu_code}`); }
          else if (row.pu && ward_id) { pu_id = db.prepare('SELECT id FROM polling_units WHERE ward_id=? AND name=?').get(ward_id, row.pu)?.id; if (!pu_id) throw bad(`Unknown PU "${row.pu}"`); }
          const body = { ...row, lga_id, ward_id, pu_id, role: row.role || 'supporter', consent_source: 'import', source: row.source || 'import' };
          const phone = normalizePhone(row.phone);
          const existing = phone ? db.prepare('SELECT * FROM people WHERE phone=?').get(phone) : null;
          if (existing) {
            if (mode === 'skip') { skipped++; return; }
            P.updatePerson(db, existing.id, P.personFields(db, body, existing, { lgaLimit: lgaScope(req) })); updated++;
          } else { P.insertPerson(db, P.personFields(db, body, null, { lgaLimit: lgaScope(req) }), req.user.id); created++; }
        } catch (e) { errors.push({ line, error: e.message }); }
      });
    });
    audit(db, req, 'import', 'people', null, { rows: rows.length, created, updated, skipped, errors: errors.length });
    res.json({ rows: rows.length, created, updated, skipped, errors: errors.slice(0, 200), error_count: errors.length });
  });

  return r;
};

function agentPayload(db, id) {
  return db.prepare(`SELECT p.id, p.full_name, p.phone, p.agent_status, p.role, l.name lga, w.name ward, pu.name pu, pu.code pu_code
    FROM people p LEFT JOIN lgas l ON l.id=p.lga_id LEFT JOIN wards w ON w.id=p.ward_id LEFT JOIN polling_units pu ON pu.id=p.pu_id WHERE p.id=?`).get(id);
}
