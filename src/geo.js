'use strict';
const { parseCsv, int, bad } = require('./util');

// Imports wards and polling units. CSV columns (header names are case-insensitive):
//   lga, ward, ward_code (optional), pu (or polling_unit), pu_code (optional), registered_voters (optional)
// Rows whose LGA is not one of the district's eight LGAs are rejected, not silently created.
function importGeography(db, csvText) {
  const rows = parseCsv(csvText);
  if (!rows.length) throw bad('CSV is empty');
  if (!('lga' in rows[0]) || !('ward' in rows[0])) throw bad('CSV needs at least the columns lga and ward');
  const lgas = new Map(db.prepare('SELECT id, name FROM lgas').all().map((l) => [norm(l.name), l.id]));
  const errors = []; let wards = 0; let pus = 0;
  db.tx(() => {
    const getWard = db.prepare('SELECT id FROM wards WHERE lga_id=? AND name=?');
    const insWard = db.prepare('INSERT INTO wards (lga_id, name, code) VALUES (?,?,?)');
    const updWard = db.prepare('UPDATE wards SET code=COALESCE(?, code) WHERE id=?');
    const getPu = db.prepare('SELECT id FROM polling_units WHERE ward_id=? AND name=?');
    const insPu = db.prepare('INSERT INTO polling_units (ward_id, name, code, registered_voters) VALUES (?,?,?,?)');
    const updPu = db.prepare('UPDATE polling_units SET code=COALESCE(?, code), registered_voters=COALESCE(?, registered_voters) WHERE id=?');
    rows.forEach((r, i) => {
      const line = i + 2;
      const lgaId = lgas.get(norm(r.lga));
      if (!lgaId) { errors.push({ line, error: `Unknown LGA "${r.lga}"` }); return; }
      if (!r.ward) { errors.push({ line, error: 'Missing ward' }); return; }
      let w = getWard.get(lgaId, r.ward);
      if (!w) { w = { id: Number(insWard.run(lgaId, r.ward, r.ward_code || null).lastInsertRowid) }; wards++; }
      else if (r.ward_code) updWard.run(r.ward_code, w.id);
      const puName = r.pu || r.polling_unit || r.pu_name;
      if (!puName) return;
      const code = r.pu_code || r.polling_unit_code || null;
      const p = getPu.get(w.id, puName);
      if (p) updPu.run(code, int(r.registered_voters), p.id);
      else {
        try { insPu.run(w.id, puName, code, int(r.registered_voters)); pus++; }
        catch (e) { errors.push({ line, error: /UNIQUE/.test(e.message) ? `PU code ${code} already used` : e.message }); }
      }
    });
  });
  return { rows: rows.length, wards_created: wards, pus_created: pus, errors: errors.slice(0, 200), error_count: errors.length };
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

module.exports = { importGeography };
