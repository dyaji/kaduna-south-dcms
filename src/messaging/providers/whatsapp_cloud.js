'use strict';
// Meta WhatsApp Cloud API. Env: WA_PHONE_NUMBER_ID, WA_ACCESS_TOKEN, WA_API_VERSION (default v21.0).
// Business-initiated messages must use a template approved in WhatsApp Manager; the campaign's
// body holds the template's {{1}}, {{2}}... values separated by "|".
module.exports = {
  name: 'whatsapp_cloud',
  async send({ to, params, template, language }) {
    const id = process.env.WA_PHONE_NUMBER_ID; const token = process.env.WA_ACCESS_TOKEN;
    if (!id || !token) throw new Error('WA_PHONE_NUMBER_ID / WA_ACCESS_TOKEN are not set');
    if (!template) throw new Error('WhatsApp campaigns need an approved template name');
    const v = process.env.WA_API_VERSION || 'v21.0';
    const payload = {
      messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'template',
      template: { name: template, language: { code: language || 'en' },
        components: params.length ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: t })) }] : [] },
    };
    const res = await fetch(`https://graph.facebook.com/${v}/${id}/messages`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.messages?.[0]?.id) throw new Error(j.error?.message || `WhatsApp HTTP ${res.status}`);
    return { providerId: j.messages[0].id };
  },
};
