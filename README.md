# SMK 2027 DCMS: Digital Campaign Management System

The digital campaign platform for the SMK 2027 campaign (Senator Sunday Marshall Katung, Kaduna South Senatorial District), run by the Directorate of ICT & Digital Campaign.

It is a **standalone system**, separate from the Election Management System (EMS). It has its own database, users and server. It shares data with the EMS and the Situation Room only through a scoped API and signed webhooks (see [docs/INTEGRATION.md](docs/INTEGRATION.md)).

## What it does

| Memo item | Where in the DCMS |
|---|---|
| 1. Social media command centre | **Social media** has a content calendar with a write → review → approve → publish workflow (a second person must approve), a register of pages with their daily reach and follower figures, and **rapid response** for attacks and misinformation. Rapid response covers severity, assignment, first-response deadlines with overdue alerts, a timeline, and linked rebuttal posts. |
| 2. Supporter & volunteer database | **Supporters & agents** holds supporters, volunteers, canvassers, ward/LGA coordinators and **polling unit agents** (nominated → trained → accredited → deployed), each placed by LGA → ward → PU. It also has consent records, CSV import/export, and a **PU agent coverage** view showing gaps ward by ward. |
| 3. Bulk SMS & WhatsApp | **Bulk SMS** targets by LGA, ward, role and tag. It shows a live preview with recipient count and SMS units, and needs **two-person approval** before anything is sent. Messages can be scheduled. Delivery receipts come back from the gateway, and STOP/START replies are handled automatically. Only people who consented are ever messaged. The **campaign silence period** (Electoral Act 2022, s.94) is enforced automatically. WhatsApp is handled by the campaign's WhatsApp Channel and by ward groups that coordinators run: Meta's [WhatsApp Business policy](https://whatsappbusiness.com/policy/) does not allow political campaigns to use its business platform for bulk messages. |
| 4. Digital field reporting | **Field reports** is a phone-first form with up to 5 photos (compressed on the phone), GPS, and an **offline queue**: reports are saved on the phone and sent when signal returns, with no duplicates. Urgent reports go to the Situation Room by webhook. Coordinators verify or flag reports. |
| 5. Performance dashboard | **Dashboard** is for the Campaign Council. It shows social reach and followers, incident response times, field activity, messages sent and delivered, the size of the database and PU agent coverage. It has daily charts, LGA breakdowns, and table views of every chart. |

### Roles

| Role | Who | Can |
|---|---|---|
| `admin` | Directorate of ICT | everything: users, settings, geography, API keys, audit log, erasure |
| `social` | Social media team | content calendar, pages & metrics, rapid response |
| `outreach` | Outreach desk | compose, approve (not their own) and send bulk SMS |
| `field_coord` | Field coordinators | supporter database, import/export, agent coverage, review field reports |
| `canvasser` | Field canvassers (phone) | send field reports; register supporters/volunteers they meet; see only their own records |
| `council` | Campaign Council | dashboard and read-only views |

Any user except `admin` can be limited to one LGA. They then see and create records for that LGA only.

## Running it

Needs **Node.js 22.5 or newer** (it uses the built-in SQLite module; there is no separate database server).

```bash
npm install
npm run create-admin          # asks for a password
npm start                     # http://localhost:8080
```

Try it with demo data (clearly marked DEMO; placeholder wards; numbers in the unassigned 0700 range; nothing is really sent):

```bash
DCMS_DB=data/demo.db npm run seed:demo
DCMS_DB=data/demo.db npm start            # sign in as admin / demo-password
```

Tests: `npm test`. These are API-level tests covering every module, the permission rules, the silence period, offline idempotency, webhook signatures and the EMS API.

**Going live:** follow [docs/GO-LIVE.md](docs/GO-LIVE.md). In live mode (`NODE_ENV=production`) the server will not start with demo data in its database, the demo script will not run, and training-mode sending is switched off. Administration → **Go-live checklist** shows what is still missing.

## Data protection

Supporter data is personal data under the **Nigeria Data Protection Act 2023**, and political opinion is sensitive personal data. The system is built around that:

- A person is messaged only if consent was recorded for that channel. The date and source of consent are stored. Replying STOP opts them out of everything.
- Voter card numbers (VIN) are never stored; only "has PVC: yes/no".
- Exports, imports, logins and every change are recorded in the audit log.
- An administrator can **erase** a person on request. This also blanks their number from message logs.
- Canvassers see only the people they registered. LGA-limited users see only their LGA.

## Layout

```
server.js            HTTP server and background workers (message queue, webhook delivery)
src/schema.sql       database schema
src/routes/          API: auth, admin, geo, people, social, outreach, field, dashboard, integration, v1 (EMS), hooks
src/messaging/       audience selection, silence period, send queue, SMS gateway adapters
src/live.js          live mode guards and the go-live checklist
deploy/              Ubuntu install script, systemd units, Caddy (HTTPS), backups
public/              web app (no build step), service worker for offline use
scripts/             create-admin, seed-demo
test/                node:test suites
docs/                deployment and integration guides
```
