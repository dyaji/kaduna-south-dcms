'use strict';
const { bad, forbidden, str, int, bool, oneOf, normalizePhone, now } = require('./util');

const ROLES = ['supporter', 'volunteer', 'canvasser', 'ward_coordinator', 'lga_coordinator', 'pu_agent'];
const AGENT_STATUS = ['nominated', 'trained', 'accredited', 'deployed'];
const AGE_BANDS = ['18-24', '25-34', '35-44', '45-54', '55+'];

// Fills in and checks the LGA / ward / PU chain: a PU implies its ward, a ward implies its LGA.
function resolveGeo(db, { lga_id, ward_id, pu_id }) {
  let lga = int(lga_id); let ward = int(ward_id); const pu = int(pu_id);
  if (pu) {
    const p = db.prepare('SELECT p.ward_id, w.lga_id FROM polling_units p JOIN wards w ON w.id = p.ward_id WHERE p.id=?').get(pu);
    if (!p) throw bad('Unknown polling unit');
    if (ward && ward !== p.ward_id) throw bad('Polling unit is not in that ward');
    ward = p.ward_id;
  }
  if (ward) {
    const w = db.prepare('SELECT lga_id FROM wards WHERE id=?').get(ward);
    if (!w) throw bad('Unknown ward');
    if (lga && lga !== w.lga_id) throw bad('Ward is not in that LGA');
    lga = w.lga_id;
  }
  if (lga && !db.prepare('SELECT 1 FROM lgas WHERE id=?').get(lga)) throw bad('Unknown LGA');
  return { lga_id: lga || null, ward_id: ward || null, pu_id: pu || null };
}

const cleanTags = (t) => (Array.isArray(t) ? t : String(t || '').split(','))
  .map((s) => String(s).trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '')).filter(Boolean).slice(0, 20).join(',');

// Validates a person payload. `existing` is the stored row on update.
function personFields(db, b, existing, { lgaLimit } = {}) {
  const base = existing || {};
  const pick = (k) => (b[k] !== undefined ? b[k] : base[k]);
  const full = str(pick('full_name'), 120); if (!full) throw bad('Full name is required');
  const phone = normalizePhone(pick('phone')); if (!phone) throw bad('Phone must be a valid Nigerian mobile number');
  const alt = pick('alt_phone') ? normalizePhone(pick('alt_phone')) : null;
  const geo = resolveGeo(db, { lga_id: pick('lga_id'), ward_id: pick('ward_id'), pu_id: pick('pu_id') });
  if (lgaLimit && geo.lga_id !== lgaLimit) {
    if (geo.lga_id) throw forbidden('You can only register people in your own LGA');
    geo.lga_id = lgaLimit;
  }
  const role = oneOf(pick('role') || 'supporter', ROLES, 'role');
  const consentSms = bool(pick('consent_sms')); const consentWa = bool(pick('consent_whatsapp'));
  const consentChanged = !existing || consentSms !== existing.consent_sms || consentWa !== existing.consent_whatsapp;
  const hasPvc = pick('has_pvc'); 
  return {
    full_name: full, phone, alt_phone: alt,
    gender: oneOf(pick('gender') || null, ['F', 'M'], 'gender'),
    age_band: oneOf(pick('age_band') || null, AGE_BANDS, 'age_band'),
    ...geo, role,
    agent_status: role === 'pu_agent' ? oneOf(pick('agent_status') || 'nominated', AGENT_STATUS, 'agent_status') : null,
    has_pvc: hasPvc === '' || hasPvc == null ? null : bool(hasPvc),
    occupation: str(pick('occupation'), 80),
    tags: cleanTags(pick('tags')),
    consent_sms: consentSms, consent_whatsapp: consentWa,
    consent_at: (consentSms || consentWa) ? (consentChanged ? now() : base.consent_at) : base.consent_at || null,
    consent_source: consentChanged && (consentSms || consentWa) ? (str(b.consent_source, 20) || 'form') : base.consent_source || null,
    // giving consent again lifts a previous opt-out
    opted_out_at: consentChanged && (consentSms || consentWa) ? null : base.opted_out_at || null,
    source: str(pick('source'), 60),
    notes: str(pick('notes'), 1000),
  };
}

const COLS = ['full_name', 'phone', 'alt_phone', 'gender', 'age_band', 'lga_id', 'ward_id', 'pu_id', 'role', 'agent_status', 'has_pvc', 'occupation', 'tags', 'consent_sms', 'consent_whatsapp', 'consent_at', 'consent_source', 'opted_out_at', 'source', 'notes'];

function insertPerson(db, f, userId) {
  const info = db.prepare(`INSERT INTO people (${COLS.join(',')}, registered_by) VALUES (${COLS.map(() => '?').join(',')}, ?)`).run(...COLS.map((c) => f[c]), userId ?? null);
  return Number(info.lastInsertRowid);
}
function updatePerson(db, id, f) {
  db.prepare(`UPDATE people SET ${COLS.map((c) => `${c}=?`).join(',')}, updated_at=? WHERE id=?`).run(...COLS.map((c) => f[c]), now(), id);
}

module.exports = { ROLES, AGENT_STATUS, AGE_BANDS, resolveGeo, personFields, insertPerson, updatePerson, cleanTags, COLS };
