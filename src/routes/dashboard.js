'use strict';
const express = require('express');
const { int, isDate } = require('../util');
const { requireRole, lgaScope } = require('../auth');

// One payload for the Campaign Council dashboard. Every number is computed from DCMS records;
// social reach comes from the metrics the social team enters or imports.
function dashboard(db, { from, to, lga }) {
  const fromTs = `${from}T00:00:00.000Z`; const toTs = `${to}T23:59:59.999Z`;
  const lgaW = (col) => (lga ? ` AND ${col} = ${Number(lga)}` : '');

  // ---- social: latest followers per account at/before `to`, reach summed over the range
  const social = db.prepare(`SELECT a.platform,
      SUM((SELECT followers FROM social_metrics m WHERE m.account_id=a.id AND m.date <= ? AND followers IS NOT NULL ORDER BY date DESC LIMIT 1)) followers,
      SUM((SELECT followers FROM social_metrics m WHERE m.account_id=a.id AND m.date < ? AND followers IS NOT NULL ORDER BY date DESC LIMIT 1)) followers_before,
      SUM((SELECT SUM(reach) FROM social_metrics m WHERE m.account_id=a.id AND m.date BETWEEN ? AND ?)) reach,
      SUM((SELECT SUM(engagements) FROM social_metrics m WHERE m.account_id=a.id AND m.date BETWEEN ? AND ?)) engagements,
      COUNT(*) accounts
    FROM social_accounts a WHERE a.active=1 ${lgaW('a.lga_id')} GROUP BY a.platform ORDER BY a.platform`).all(to, from, from, to, from, to);
  const reachDaily = db.prepare(`SELECT m.date, SUM(m.reach) reach, SUM(m.engagements) engagements FROM social_metrics m JOIN social_accounts a ON a.id=m.account_id
    WHERE m.date BETWEEN ? AND ? ${lgaW('a.lga_id')} GROUP BY m.date ORDER BY m.date`).all(from, to);
  const posts = db.prepare(`SELECT COUNT(*) n FROM posts WHERE status='published' AND published_at BETWEEN ? AND ?`).get(fromTs, toTs).n;
  const inc = db.prepare(`SELECT COUNT(*) total, SUM(status NOT IN ('resolved','dismissed')) open, SUM(severity IN ('high','critical') AND status NOT IN ('resolved','dismissed')) open_high,
      AVG(CASE WHEN first_response_at IS NOT NULL THEN (julianday(first_response_at) - julianday(detected_at)) * 1440 END) avg_response_min
    FROM incidents WHERE detected_at BETWEEN ? AND ? ${lgaW('lga_id')}`).get(fromTs, toTs);

  // ---- field
  const field = db.prepare(`SELECT COUNT(*) reports, COALESCE(SUM(households_reached),0) households, COALESCE(SUM(people_reached),0) people,
      COALESCE(SUM(new_supporters),0) new_supporters, COUNT(DISTINCT reporter_id) active_reporters, COUNT(DISTINCT ward_id) wards_covered, SUM(urgent) urgent
    FROM field_reports WHERE activity_date BETWEEN ? AND ? ${lgaW('lga_id')}`).get(from, to);
  const fieldDaily = db.prepare(`SELECT activity_date date, COUNT(*) reports, SUM(people_reached) people FROM field_reports
    WHERE activity_date BETWEEN ? AND ? ${lgaW('lga_id')} GROUP BY activity_date ORDER BY activity_date`).all(from, to);
  const fieldByType = db.prepare(`SELECT type, COUNT(*) n, SUM(people_reached) people FROM field_reports WHERE activity_date BETWEEN ? AND ? ${lgaW('lga_id')} GROUP BY type ORDER BY n DESC`).all(from, to);

  // ---- outreach
  const msgs = db.prepare(`SELECT m.channel, COUNT(*) total, SUM(m.status IN ('sent','delivered')) sent, SUM(m.status='delivered') delivered, SUM(m.status='failed') failed
    FROM messages m ${lga ? 'JOIN people p ON p.id=m.person_id' : ''} WHERE m.sent_at BETWEEN ? AND ? ${lgaW('p.lga_id')} GROUP BY m.channel`).all(fromTs, toTs);
  const people = db.prepare(`SELECT COUNT(*) total, SUM(role='pu_agent') agents, SUM(role='pu_agent' AND agent_status IN ('accredited','deployed')) agents_ready,
      SUM(role IN ('volunteer','canvasser','ward_coordinator','lga_coordinator')) volunteers,
      SUM((consent_sms=1 OR consent_whatsapp=1) AND opted_out_at IS NULL) reachable,
      SUM(created_at BETWEEN ? AND ?) new_in_range
    FROM people WHERE 1=1 ${lgaW('lga_id')}`).get(fromTs, toTs);
  const pus = db.prepare(`SELECT COUNT(*) n FROM polling_units pu JOIN wards w ON w.id=pu.ward_id WHERE 1=1 ${lgaW('w.lga_id')}`).get().n;
  const pusCovered = db.prepare(`SELECT COUNT(DISTINCT pu_id) n FROM people WHERE role='pu_agent' AND pu_id IS NOT NULL ${lgaW('lga_id')}`).get().n;

  // ---- per LGA table
  const byLga = db.prepare(`SELECT l.id, l.name,
      (SELECT COUNT(*) FROM people p WHERE p.lga_id=l.id) supporters,
      (SELECT COUNT(*) FROM people p WHERE p.lga_id=l.id AND p.role='pu_agent') agents,
      (SELECT COUNT(*) FROM polling_units pu JOIN wards w ON w.id=pu.ward_id WHERE w.lga_id=l.id) pus,
      (SELECT COUNT(DISTINCT p.pu_id) FROM people p WHERE p.lga_id=l.id AND p.role='pu_agent' AND p.pu_id IS NOT NULL) pus_covered,
      (SELECT COUNT(*) FROM field_reports r WHERE r.lga_id=l.id AND r.activity_date BETWEEN ? AND ?) reports,
      (SELECT COALESCE(SUM(people_reached),0) FROM field_reports r WHERE r.lga_id=l.id AND r.activity_date BETWEEN ? AND ?) people_reached,
      (SELECT COUNT(*) FROM messages m JOIN people p ON p.id=m.person_id WHERE p.lga_id=l.id AND m.status IN ('sent','delivered') AND m.sent_at BETWEEN ? AND ?) messages_sent
    FROM lgas l ${lga ? 'WHERE l.id = ' + Number(lga) : ''} ORDER BY l.name`).all(from, to, from, to, fromTs, toTs);

  return {
    range: { from, to, lga_id: lga || null },
    social: { by_platform: social, daily: reachDaily, posts_published: posts, incidents: inc },
    field: { ...field, daily: fieldDaily, by_type: fieldByType },
    outreach: { by_channel: msgs, people, pus, pus_covered: pusCovered },
    by_lga: byLga,
    generated_at: new Date().toISOString(),
  };
}

module.exports = (db) => {
  const r = express.Router();
  r.get('/', requireRole('social', 'outreach', 'field_coord', 'council'), (req, res) => {
    const to = isDate(req.query.to) ? req.query.to : new Date().toISOString().slice(0, 10);
    const from = isDate(req.query.from) ? req.query.from : new Date(Date.parse(to) - 29 * 86400e3).toISOString().slice(0, 10);
    const lga = lgaScope(req) || int(req.query.lga_id);
    res.json(dashboard(db, { from, to, lga }));
  });
  return r;
};
module.exports.dashboard = dashboard;
