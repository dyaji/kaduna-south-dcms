'use strict';
// Termii (https://developers.termii.com) — Nigerian SMS gateway. Env: TERMII_API_KEY, TERMII_BASE_URL (optional).
// Uses the DND-capable "dnd" channel so messages reach numbers on the NCC Do-Not-Disturb list (requires an approved sender ID).
module.exports = {
  name: 'termii',
  async send({ to, body, senderId }) {
    const key = process.env.TERMII_API_KEY;
    if (!key) throw new Error('TERMII_API_KEY is not set');
    const base = process.env.TERMII_BASE_URL || 'https://api.ng.termii.com';
    const res = await fetch(`${base}/api/sms/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: key, to: to.replace(/^\+/, ''), from: senderId, sms: body, type: 'plain', channel: process.env.TERMII_CHANNEL || 'dnd' }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.message_id) throw new Error(j.message || `Termii HTTP ${res.status}`);
    return { providerId: String(j.message_id) };
  },
};
