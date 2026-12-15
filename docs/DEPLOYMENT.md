# Deploying the DCMS

## Server

One small Linux VM is enough (2 vCPU, 2 GB RAM, 40 GB disk) for tens of thousands of supporters and a few hundred canvassers. Install Node.js 22 LTS, then:

```bash
git clone <repo> /opt/dcms && cd /opt/dcms
npm ci --omit=dev
DCMS_DB=/var/lib/dcms/dcms.db npm run create-admin
```

Run it as a service (systemd example):

```ini
[Service]
WorkingDirectory=/opt/dcms
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
Environment=NODE_ENV=production PORT=8080 DCMS_DB=/var/lib/dcms/dcms.db
EnvironmentFile=/etc/dcms.env          # gateway keys, see below; chmod 600
User=dcms
Restart=always
```

Put it behind nginx or Caddy with **HTTPS** (required: the session cookie, phone camera and GPS all need it). If the proxy is not on the same machine, set `TRUST_PROXY` to its address. Photo uploads can be up to ~20 MB per request, so set `client_max_body_size 25m;` in nginx.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | default 8080 |
| `DCMS_DB` | SQLite file (default `data/dcms.db`). Photos are stored in `uploads/` next to it unless `DCMS_UPLOADS` is set. |
| `DCMS_ADMIN_PASSWORD`, `DCMS_ADMIN_USER` | creates the first admin on first start (alternative to `npm run create-admin`) |
| `DCMS_HOOK_TOKEN` | long random string; gateways call `/hooks/...?token=<this>` |
| `TERMII_API_KEY`, `TERMII_CHANNEL` | Termii SMS (`dnd` channel by default, so messages reach DND-listed numbers; needs an approved sender ID) |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SANDBOX` | Africa's Talking SMS |
| `WA_PHONE_NUMBER_ID`, `WA_ACCESS_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN`, `WA_API_VERSION` | WhatsApp Cloud API (Meta) |

Gateway keys live only in the environment, never in the database. Pick the gateway in **Administration → Settings**. Until then the system stays in *training mode*: messages are recorded but not delivered.

## SMS gateway

1. Register the sender ID (default `SMK2027`, max 11 characters) with the gateway. Political sender IDs can take several days to approve.
2. Set the delivery-report URL in the gateway dashboard:
   - Termii: `https://<host>/hooks/sms/termii/dlr?token=<DCMS_HOOK_TOKEN>`
   - Africa's Talking: `https://<host>/hooks/sms/africastalking/dlr?token=<DCMS_HOOK_TOKEN>`
3. Point a shortcode or long number's inbound messages at `https://<host>/hooks/sms/inbound?token=<DCMS_HOOK_TOKEN>` so STOP/START replies work.
4. Set the send rate in Settings to what the gateway allows.

## WhatsApp

Business-initiated WhatsApp messages must use **templates approved by Meta**. Create them in WhatsApp Manager (e.g. `rally_reminder` with `{{1}}` = first name, `{{2}}` = venue). In the DCMS, enter the template name and the values separated by `|`, e.g. `{first_name}|Kafanchan township stadium`.

Webhook (Meta App → WhatsApp → Configuration): callback `https://<host>/hooks/whatsapp`, verify token = `WA_VERIFY_TOKEN`. Subscribe to `messages`. With `WA_APP_SECRET` set, each callback's signature is checked.

## Polling units

Only the eight LGAs are built in: Jaba, Jema'a, Kachia, Kagarko, Kaura, Kauru, Sanga and Zangon Kataf. (Note that "Kaduna South" *LGA* is in Kaduna Central district, not this one.) Load the INEC register of wards and polling units in **Administration → Geography** as CSV:

```
lga,ward,ward_code,pu,pu_code,registered_voters
Jaba,<ward name>,<ward code>,<PU name>,<INEC PU code>,<voters>
```

If the EMS already holds the PU master list, it can push the same CSV to `POST /api/v1/geo/import` (scope `geo:write`), so both systems use the same codes.

## Election dates and the silence period

Set the INEC election date(s) in **Settings** once fixed. From 24 hours before election day (configurable) until polls close, only messages of type *agent logistics* can go out. Anything else is refused, or held in the queue if it was already queued.

## Backups

SQLite in WAL mode: take consistent hot backups with

```bash
sqlite3 /var/lib/dcms/dcms.db ".backup '/backup/dcms-$(date +%F-%H%M).db'"
```

Run this hourly from cron, copy the `uploads/` folder, and keep copies off the server. Encrypt them, because they contain personal data.
