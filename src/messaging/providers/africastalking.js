'use strict';
// Africa's Talking SMS. Env: AT_USERNAME, AT_API_KEY, AT_SANDBOX=1 for the sandbox.
module.exports = {
  name: 'africastalking',
  async send({ to, body, senderId }) {
    const user = process.env.AT_USERNAME; const key = process.env.AT_API_KEY;
    if (!user || !key) throw new Error('AT_USERNAME / AT_API_KEY are not set');
    const host = process.env.AT_SANDBOX === '1' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
    const form = new URLSearchParams({ username: user, to, message: body });
    if (senderId && process.env.AT_SANDBOX !== '1') form.set('from', senderId);
    const res = await fetch(`${host}/version1/messaging`, {
      method: 'POST', headers: { apiKey: key, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: form, signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => ({}));
    const r = j?.SMSMessageData?.Recipients?.[0];
    if (!res.ok || !r || !['Success', 'Sent'].includes(r.status)) throw new Error(r?.status || j?.SMSMessageData?.Message || `AT HTTP ${res.status}`);
    return { providerId: r.messageId };
  },
};
