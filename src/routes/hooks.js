'use strict';
// Callbacks from SMS / WhatsApp providers. Configure the provider with
//   https://<host>/hooks/<path>?token=<DCMS_HOOK_TOKEN>
// WhatsApp may instead be verified by X-Hub-Signature-256 when WA_APP_SECRET is set.
const crypto = require('node:crypto');
const express = require('express');
const M = require('../messaging');

module.exports = (db) => {
  const r = express.Router();
  const tokenOk = (req) => {
    const want = process.env.DCMS_HOOK_TOKEN; const got = String(req.query.token || '');
    if (!want) return false;
    const a = Buffer.from(want); const b = Buffer.from(got);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const guard = (req, res, next) => (tokenOk(req) ? next() : res.status(401).json({ error: 'bad token' }));

  // Termii delivery report: { message_id, status: "Delivered" | "Rejected" | ... }
  r.post('/sms/termii/dlr', guard, (req, res) => { M.applyReceipt(db, req.body?.message_id, req.body?.status); res.json({ ok: true }); });
  // Africa's Talking delivery report (form): id, status, failureReason
  r.post('/sms/africastalking/dlr', guard, (req, res) => { M.applyReceipt(db, req.body?.id, req.body?.status, req.body?.failureReason); res.json({ ok: true }); });
  // Inbound SMS. Africa's Talking sends {from, text}; Termii sends {sender, message}. Anything else: {from, text}.
  r.post('/sms/inbound', guard, (req, res) => {
    const b = req.body || {};
    res.json(M.handleInbound(db, 'sms', b.from || b.sender || b.msisdn, b.text ?? b.message ?? b.sms));
  });

  // WhatsApp Cloud API
  r.get('/whatsapp', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && process.env.WA_VERIFY_TOKEN && req.query['hub.verify_token'] === process.env.WA_VERIFY_TOKEN) return res.send(String(req.query['hub.challenge']));
    res.sendStatus(403);
  });
  r.post('/whatsapp', (req, res) => {
    const secret = process.env.WA_APP_SECRET;
    if (secret) {
      const sig = String(req.headers['x-hub-signature-256'] || '');
      const want = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody || '').digest('hex');
      if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return res.sendStatus(401);
    } else if (!tokenOk(req)) return res.sendStatus(401);
    for (const entry of req.body?.entry || []) {
      for (const ch of entry.changes || []) {
        const v = ch.value || {};
        for (const s of v.statuses || []) M.applyReceipt(db, s.id, s.status, s.errors?.[0]?.title);
        for (const m of v.messages || []) M.handleInbound(db, 'whatsapp', m.from, m.text?.body ?? m.button?.text ?? '');
      }
    }
    res.sendStatus(200);
  });
  return r;
};
