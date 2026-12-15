'use strict';
// Development / training provider: records the message as sent without contacting anyone.
let n = 0;
module.exports = {
  name: 'console',
  async send({ to, body }) {
    n += 1;
    if (process.env.DCMS_LOG_MESSAGES === '1') console.log(`[console-sms] to=${to} ${body}`);
    return { providerId: `console-${Date.now()}-${n}` };
  },
};
