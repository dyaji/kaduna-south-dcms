'use strict';
const express = require('express');
const { bad, notFound, forbidden, int, str, oneOf, isDate, now, parseCsv } = require('../util');
const { requireRole, requireUser } = require('../auth');
const { audit } = require('../audit');
const webhooks = require('../webhooks');

const PLATFORMS = ['facebook', 'x', 'instagram', 'tiktok', 'youtube', 'whatsapp_channel', 'threads', 'other'];
const KINDS = ['official', 'support_group', 'influencer', 'lga_page'];
const CATEGORIES = ['attack', 'misinformation', 'fake_account', 'impersonation', 'hate_speech', 'other'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const INC_STATUS = ['new', 'assessing', 'responding', 'resolved', 'dismissed'];
const urlOk = (u) => { if (!u) return null; const s = String(u).trim(); if (!/^https?:\/\//i.test(s)) throw bad('Links must start with http:// or https://'); return s.slice(0, 1000); };

function slaMinutes(db) { try { return JSON.parse(db.setting('incident_sla_minutes')); } catch { return { critical: 30, high: 120, medium: 360, low: 1440 }; } }
function decorateIncident(db, i, sla = slaMinutes(db)) {
  const due = new Date(Date.parse(i.detected_at) + (sla[i.severity] || 1440) * 60e3).toISOString();
  const open = !['resolved', 'dismissed'].includes(i.status);
  return { ...i, response_due_at: due, overdue: open && !i.first_response_at && due < now() };
}

module.exports = (db) => {
  const r = express.Router();
  const team = requireRole('social');
  const viewers = requireRole('social', 'council');

  // ------------------------------------------------------------ pages / accounts
  r.get('/accounts', viewers, (_req, res) => {
    res.json(db.prepare(`SELECT a.*, l.name lga_name, u.full_name manager_name,
        (SELECT followers FROM social_metrics m WHERE m.account_id = a.id AND followers IS NOT NULL ORDER BY date DESC LIMIT 1) followers,
        (SELECT date FROM social_metrics m WHERE m.account_id = a.id ORDER BY date DESC LIMIT 1) last_metric_date
      FROM social_accounts a LEFT JOIN lgas l ON l.id=a.lga_id LEFT JOIN users u ON u.id=a.managed_by ORDER BY a.active DESC, a.platform, a.handle`).all());
  });
  function accountFields(b, cur = {}) {
    const pick = (k) => (b[k] !== undefined ? b[k] : cur[k]);
    const platform = oneOf(pick('platform'), PLATFORMS, 'platform'); if (!platform) throw bad('Platform is required');
    const handle = str(pick('handle'), 100); if (!handle) throw bad('Handle is required');
    return [platform, handle, urlOk(pick('url')), oneOf(pick('kind') || 'official', KINDS, 'kind'), int(pick('lga_id')), int(pick('managed_by')), pick('active') === undefined ? 1 : (pick('active') ? 1 : 0), str(pick('notes'), 500)];
  }
  r.post('/accounts', team, (req, res) => {
    const id = Number(db.prepare('INSERT INTO social_accounts (platform, handle, url, kind, lga_id, managed_by, active, notes) VALUES (?,?,?,?,?,?,?,?)').run(...accountFields(req.body || {})).lastInsertRowid);
    audit(db, req, 'create', 'social_account', id); res.status(201).json({ id });
  });
  r.patch('/accounts/:id', team, (req, res) => {
    const cur = db.prepare('SELECT * FROM social_accounts WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    db.prepare('UPDATE social_accounts SET platform=?, handle=?, url=?, kind=?, lga_id=?, managed_by=?, active=?, notes=? WHERE id=?').run(...accountFields(req.body || {}, cur), cur.id);
    audit(db, req, 'update', 'social_account', cur.id); res.json({ ok: true });
  });

  // ------------------------------------------------------------ metrics
  r.get('/metrics', viewers, (req, res) => {
    const from = isDate(req.query.from) ? req.query.from : '0000'; const to = isDate(req.query.to) ? req.query.to : '9999';
    res.json(db.prepare(`SELECT m.*, a.platform, a.handle FROM social_metrics m JOIN social_accounts a ON a.id=m.account_id
      WHERE m.date BETWEEN ? AND ? ${int(req.query.account_id) ? 'AND m.account_id = ' + int(req.query.account_id) : ''} ORDER BY m.date DESC, a.platform`).all(from, to));
  });
  const upsertMetric = db.prepare(`INSERT INTO social_metrics (account_id, date, followers, reach, impressions, engagements, video_views) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(account_id, date) DO UPDATE SET followers=COALESCE(excluded.followers, followers), reach=COALESCE(excluded.reach, reach),
    impressions=COALESCE(excluded.impressions, impressions), engagements=COALESCE(excluded.engagements, engagements), video_views=COALESCE(excluded.video_views, video_views)`);
  const metricArgs = (accountId, m) => {
    if (!isDate(m.date)) throw bad('date must be YYYY-MM-DD');
    const n = (v) => { const x = int(v); if (x != null && x < 0) throw bad('Metrics cannot be negative'); return x; };
    return [accountId, m.date, n(m.followers), n(m.reach), n(m.impressions), n(m.engagements), n(m.video_views)];
  };
  r.post('/metrics', team, (req, res) => {
    const acc = int(req.body?.account_id);
    if (!db.prepare('SELECT 1 FROM social_accounts WHERE id=?').get(acc)) throw bad('Unknown account');
    upsertMetric.run(...metricArgs(acc, req.body)); audit(db, req, 'upsert', 'social_metric', acc, { date: req.body.date });
    res.json({ ok: true });
  });
  // CSV: platform, handle, date, followers, reach, impressions, engagements, video_views
  r.post('/metrics/import', team, (req, res) => {
    const rows = parseCsv(req.body?.csv || ''); const errors = []; let ok = 0;
    db.tx(() => rows.forEach((m, i) => {
      try {
        const a = db.prepare('SELECT id FROM social_accounts WHERE platform=? AND handle=?').get(String(m.platform).toLowerCase(), m.handle);
        if (!a) throw bad(`No account ${m.platform}/${m.handle}`);
        upsertMetric.run(...metricArgs(a.id, m)); ok++;
      } catch (e) { errors.push({ line: i + 2, error: e.message }); }
    }));
    audit(db, req, 'import', 'social_metrics', null, { ok, errors: errors.length });
    res.json({ rows: rows.length, imported: ok, errors });
  });

  // ------------------------------------------------------------ content calendar
  r.get('/posts', viewers, (req, res) => {
    const from = req.query.from || '0000'; const to = req.query.to || '9999';
    const st = ['draft', 'in_review', 'approved', 'published', 'cancelled'].includes(req.query.status) ? 'AND p.status = ?' : '';
    res.json(db.prepare(`SELECT p.*, c.full_name creator_name, a.full_name approver_name FROM posts p
      LEFT JOIN users c ON c.id=p.created_by LEFT JOIN users a ON a.id=p.approved_by
      WHERE (p.scheduled_at IS NULL OR (p.scheduled_at >= ? AND p.scheduled_at < ?)) ${st}
      ORDER BY COALESCE(p.scheduled_at, p.created_at)`).all(from, to + 'T23:59:59.999Z', ...(st ? [req.query.status] : [])));
  });
  function postFields(b, cur = {}) {
    const pick = (k) => (b[k] !== undefined ? b[k] : cur[k]);
    const title = str(pick('title'), 200); if (!title) throw bad('Title is required');
    const body = str(pick('body'), 5000); if (!body) throw bad('Post text is required');
    const sched = pick('scheduled_at'); if (sched && Number.isNaN(Date.parse(sched))) throw bad('scheduled_at is not a valid time');
    const accounts = (Array.isArray(pick('account_ids')) ? pick('account_ids') : String(pick('account_ids') || '').split(',')).map(Number).filter(Number.isInteger);
    return { title, body, media_url: urlOk(pick('media_url')), theme: str(pick('theme'), 60), account_ids: accounts.join(','), scheduled_at: sched ? new Date(sched).toISOString() : null, is_rebuttal_for: int(pick('is_rebuttal_for')) };
  }
  r.post('/posts', team, (req, res) => {
    const f = postFields(req.body || {});
    const id = Number(db.prepare('INSERT INTO posts (title, body, media_url, theme, account_ids, scheduled_at, is_rebuttal_for, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .run(f.title, f.body, f.media_url, f.theme, f.account_ids, f.scheduled_at, f.is_rebuttal_for, req.user.id).lastInsertRowid);
    audit(db, req, 'create', 'post', id); res.status(201).json({ id });
  });
  r.patch('/posts/:id', team, (req, res) => {
    const cur = db.prepare('SELECT * FROM posts WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    if (['published', 'cancelled'].includes(cur.status)) throw bad('Published or cancelled posts cannot be edited');
    const f = postFields(req.body || {}, cur);
    // editing approved content sends it back for review
    const status = cur.status === 'approved' ? 'in_review' : cur.status;
    db.prepare('UPDATE posts SET title=?, body=?, media_url=?, theme=?, account_ids=?, scheduled_at=?, is_rebuttal_for=?, status=?, approved_by=CASE WHEN ?=status THEN approved_by ELSE NULL END, updated_at=? WHERE id=?')
      .run(f.title, f.body, f.media_url, f.theme, f.account_ids, f.scheduled_at, f.is_rebuttal_for, status, status, now(), cur.id);
    audit(db, req, 'update', 'post', cur.id); res.json({ ok: true, status });
  });
  // Workflow: draft -> in_review -> approved -> published; anything not published can be cancelled.
  r.post('/posts/:id/:action(submit|approve|reject|publish|cancel)', team, (req, res) => {
    const cur = db.prepare('SELECT * FROM posts WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    const a = req.params.action; const t = now();
    const need = { submit: ['draft'], approve: ['in_review'], reject: ['in_review', 'approved'], publish: ['approved'], cancel: ['draft', 'in_review', 'approved'] }[a];
    if (!need.includes(cur.status)) throw bad(`Cannot ${a} a post that is ${cur.status.replace('_', ' ')}`);
    if (a === 'approve' && cur.created_by === req.user.id && req.user.role !== 'admin') throw forbidden('A second team member must approve content you wrote');
    if (a === 'submit') db.prepare("UPDATE posts SET status='in_review', updated_at=? WHERE id=?").run(t, cur.id);
    if (a === 'approve') db.prepare("UPDATE posts SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=?").run(req.user.id, t, t, cur.id);
    if (a === 'reject') db.prepare("UPDATE posts SET status='draft', approved_by=NULL, approved_at=NULL, updated_at=? WHERE id=?").run(t, cur.id);
    if (a === 'cancel') db.prepare("UPDATE posts SET status='cancelled', updated_at=? WHERE id=?").run(t, cur.id);
    if (a === 'publish') {
      const urls = (Array.isArray(req.body?.urls) ? req.body.urls : String(req.body?.urls || '').split(/[\s,]+/)).filter(Boolean).map(urlOk);
      db.prepare("UPDATE posts SET status='published', published_at=?, published_urls=?, updated_at=? WHERE id=?").run(t, urls.join(' '), t, cur.id);
    }
    audit(db, req, a, 'post', cur.id, a === 'reject' ? { reason: str(req.body?.reason, 300) } : undefined);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------ rapid response
  r.get('/incidents', viewers, (req, res) => {
    const where = []; const args = [];
    if (req.query.status === 'open') where.push("i.status NOT IN ('resolved','dismissed')");
    else if (INC_STATUS.includes(req.query.status)) { where.push('i.status = ?'); args.push(req.query.status); }
    if (SEVERITIES.includes(req.query.severity)) { where.push('i.severity = ?'); args.push(req.query.severity); }
    const sla = slaMinutes(db);
    const rows = db.prepare(`SELECT i.*, u.full_name assignee_name, rb.full_name reporter_name, l.name lga_name FROM incidents i
      LEFT JOIN users u ON u.id=i.assigned_to LEFT JOIN users rb ON rb.id=i.reported_by LEFT JOIN lgas l ON l.id=i.lga_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE i.status WHEN 'new' THEN 0 WHEN 'assessing' THEN 1 WHEN 'responding' THEN 2 ELSE 3 END,
               CASE i.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, i.detected_at DESC LIMIT 300`).all(...args);
    res.json(rows.map((i) => decorateIncident(db, i, sla)));
  });
  r.get('/incidents/:id', viewers, (req, res) => {
    const i = db.prepare(`SELECT i.*, u.full_name assignee_name, l.name lga_name FROM incidents i LEFT JOIN users u ON u.id=i.assigned_to LEFT JOIN lgas l ON l.id=i.lga_id WHERE i.id=?`).get(int(req.params.id));
    if (!i) throw notFound();
    i.notes = db.prepare('SELECT n.*, u.full_name FROM incident_notes n LEFT JOIN users u ON u.id=n.user_id WHERE incident_id=? ORDER BY n.at').all(i.id);
    i.rebuttals = db.prepare('SELECT id, title, status, published_urls FROM posts WHERE is_rebuttal_for=?').all(i.id);
    res.json(decorateIncident(db, i));
  });
  // Any signed-in user may report an incident (canvassers see things on the ground too).
  r.post('/incidents', requireUser, (req, res) => {
    const id = createIncident(db, req.body || {}, req.user.id, req.user.role === 'social' || req.user.role === 'admin' ? 'monitoring' : 'field');
    audit(db, req, 'create', 'incident', id); res.status(201).json({ id });
  });
  r.patch('/incidents/:id', team, (req, res) => {
    const cur = db.prepare('SELECT * FROM incidents WHERE id=?').get(int(req.params.id)); if (!cur) throw notFound();
    const b = req.body || {}; const t = now();
    const status = b.status !== undefined ? oneOf(b.status, INC_STATUS, 'status') : cur.status;
    const responseText = b.response_text !== undefined ? str(b.response_text, 5000) : cur.response_text;
    const responseUrl = b.response_url !== undefined ? urlOk(b.response_url) : cur.response_url;
    const firstResp = cur.first_response_at || ((status === 'responding' || responseUrl || ['resolved'].includes(status)) ? t : null);
    const resolved = ['resolved', 'dismissed'].includes(status) ? (cur.resolved_at || t) : null;
    db.prepare(`UPDATE incidents SET status=?, severity=?, category=?, assigned_to=?, response_text=?, response_url=?, first_response_at=?, resolved_at=?, summary=?, lga_id=? WHERE id=?`)
      .run(status, b.severity !== undefined ? oneOf(b.severity, SEVERITIES, 'severity') : cur.severity, b.category !== undefined ? oneOf(b.category, CATEGORIES, 'category') : cur.category,
        b.assigned_to !== undefined ? int(b.assigned_to) : cur.assigned_to, responseText, responseUrl, firstResp, resolved, str(b.summary, 2000) ?? cur.summary, b.lga_id !== undefined ? int(b.lga_id) : cur.lga_id, cur.id);
    if (b.note) db.prepare('INSERT INTO incident_notes (incident_id, user_id, note) VALUES (?,?,?)').run(cur.id, req.user.id, str(b.note, 2000));
    if (status !== cur.status) db.prepare('INSERT INTO incident_notes (incident_id, user_id, note) VALUES (?,?,?)').run(cur.id, req.user.id, `Status: ${cur.status} → ${status}`);
    audit(db, req, 'update', 'incident', cur.id, { status });
    webhooks.emit(db, 'incident.updated', decorateIncident(db, db.prepare('SELECT * FROM incidents WHERE id=?').get(cur.id)));
    res.json({ ok: true });
  });
  return r;
};

function createIncident(db, b, userId, source) {
  const summary = str(b.summary, 2000); if (!summary) throw bad('Describe what was posted');
  const category = oneOf(b.category, CATEGORIES, 'category') || 'other';
  const severity = oneOf(b.severity, SEVERITIES, 'severity') || 'medium';
  const detected = b.detected_at && !Number.isNaN(Date.parse(b.detected_at)) ? new Date(b.detected_at).toISOString() : now();
  const id = Number(db.prepare('INSERT INTO incidents (platform, url, summary, category, severity, lga_id, reported_by, source, detected_at, assigned_to) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(str(b.platform, 40) || 'other', urlOk(b.url), summary, category, severity, int(b.lga_id), userId, str(b.source, 30) || source, detected, int(b.assigned_to)).lastInsertRowid);
  webhooks.emit(db, 'incident.created', decorateIncident(db, db.prepare('SELECT * FROM incidents WHERE id=?').get(id)));
  return id;
}
module.exports.createIncident = createIncident;
module.exports.decorateIncident = decorateIncident;
