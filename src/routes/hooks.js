'use strict';
// Callbacks from SMS / WhatsApp providers. Configure the provider with
//   https://<host>/hooks/<path>?token=<DCMS_HOOK_TOKEN>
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

  return r;
};
