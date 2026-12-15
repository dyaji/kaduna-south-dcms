'use strict';
function audit(db, req, action, entity, entityId, detail) {
  db.prepare('INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES (?,?,?,?,?)')
    .run(req?.actor || 'system', action, entity ?? null, entityId == null ? null : String(entityId), detail == null ? null : JSON.stringify(detail));
}
module.exports = { audit };
