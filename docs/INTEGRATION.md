# Sharing data with the EMS and the Situation Room

The DCMS runs on its own. Other campaign systems connect in two ways, both set up by an administrator in **Administration → EMS & Situation Room**:

- **API keys** let a system *read from* (or push to) the DCMS. Each key has only the scopes it needs, can be revoked at once, and every use is audited.
- **Webhooks** let the DCMS *push alerts* to another system as soon as something happens.

## API (`/api/v1`, header `X-API-Key: dcms_…`)

| Method & path | Scope | Returns |
|---|---|---|
| `GET /api/v1/agents?updated_since=<ISO time>&lga_id=&status=` | `agents:read` | PU agents with LGA, ward, PU name and **INEC PU code**, ordered by `updated_at`. Use the last `updated_at` you received as the next `updated_since`. |
| `GET /api/v1/geo` | `geo:read` | every LGA / ward / PU with codes and registered voters |
| `POST /api/v1/geo/import` `{ "csv": "…" }` | `geo:write` | loads wards/PUs (same CSV as docs/DEPLOYMENT.md) |
| `GET /api/v1/field-reports?since=<ISO time>&urgent=1` | `field:read` | field reports (up to 1000 per call) |
| `GET /api/v1/incidents?since=<ISO time>` | `incidents:read` | online attacks / misinformation with severity, status and response deadline |
| `POST /api/v1/incidents` | `incidents:write` | Situation Room escalates an online threat: `{ platform, url, summary, category, severity, lga_id }` |
| `GET /api/v1/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&lga_id=` | `summary:read` | the same figures as the Council dashboard |

Suggested keys:

- **EMS**: `agents:read`, `geo:read` (and `geo:write` if the EMS owns the PU list).
- **Situation Room**: `field:read`, `incidents:read`, `incidents:write`, `summary:read`.

## Webhooks

The DCMS sends `POST` requests with a JSON body `{ "event", "sent_by": "dcms", "at", "data" }` and these headers:

```
X-DCMS-Event: field_report.urgent
X-DCMS-Timestamp: 1767225600
X-DCMS-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>" using the webhook secret>
X-DCMS-Delivery: <id>
```

Check the signature and reject timestamps older than 5 minutes:

```js
const crypto = require('crypto');
const ok = (secret, ts, rawBody, sig) =>
  Math.abs(Date.now() / 1000 - Number(ts)) < 300 &&
  crypto.timingSafeEqual(Buffer.from(sig), Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex')));
```

Reply with any 2xx status. Failed deliveries are retried after 1, 5, 15, 60, 180 and 720 minutes, and then marked failed. Delivery status shows on the admin page.

| Event | When | Typical receiver |
|---|---|---|
| `field_report.urgent` | a canvasser marks a report urgent, or reports an incident | Situation Room |
| `field_report.created` / `field_report.reviewed` | any report / a coordinator verifies or flags one | Situation Room |
| `incident.created` / `incident.updated` | online attack or misinformation logged / changed | Situation Room |
| `person.agent_updated` | a PU agent is added, changed or removed | EMS |
| `campaign.sent` | a bulk SMS/WhatsApp campaign finishes | Situation Room |
