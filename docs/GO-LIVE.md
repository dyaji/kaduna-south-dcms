# Launch plan: taking the DCMS live

Live means `NODE_ENV=production` on a fresh database. In that mode the server will not start if any demo record is present, the demo script refuses to run, training-mode sending is switched off, and nothing goes out by SMS until a real gateway is connected. **Administration → Go-live checklist** shows, item by item, what is still missing.

## 1. Start now (these take days, and depend on outside parties)

| Item | Owner | Notes |
|---|---|---|
| Domain name, e.g. `dcms.<campaign-domain>` | ICT Directorate | needs a DNS A record pointing at the server |
| Cloud server, Ubuntu 24.04, 2 vCPU / 2 GB / 40 GB | ICT Directorate | paid for by the campaign, in the campaign's own name |
| SMS gateway account (Termii or Africa's Talking) and **sender ID registration** | ICT + Outreach | political sender IDs need approval; confirm the gateway carries political messages and its rate limits |
| INEC list of wards and polling units for the 8 LGAs, with PU codes | Field operations / EMS team | as CSV (`lga, ward, ward_code, pu, pu_code, registered_voters`); use the same list as the EMS |
| Election date(s) | Campaign Council | from the INEC timetable |
| Data protection | Campaign legal adviser | supporter data includes political opinion, which is sensitive personal data under the NDPA 2023. Confirm whether the campaign must register with the NDPC and name a Data Protection Officer, and approve the consent wording canvassers read out |
| Staff list: name, phone, role, LGA | Directorate heads | at least 2 outreach and 2 social media staff (two-person approval), 2 admins |

## 2. Install (about an hour, once 1 is done)

1. On the server: `sudo git clone <repository> /opt/dcms && cd /opt/dcms && sudo DOMAIN=<domain> bash deploy/install.sh`. This sets up HTTPS, live mode, the backup timer, the firewall and the first admin.
2. Put the gateway API key in `/etc/dcms.env`, run `sudo systemctl restart dcms`, then choose the gateway in **Settings**.
3. In the gateway dashboard, set the delivery-report and inbound URLs (docs/DEPLOYMENT.md, "SMS gateway").
4. Sign in at `https://<domain>`, then open **Administration → Go-live checklist**.

## 3. Configure (in the app)

- **Settings**: campaign name, election date, sender ID, send rate, rapid-response targets.
- **Geography**: import the INEC ward and polling unit CSV.
- **Users**: create every staff account. Limit LGA coordinators and canvassers to their LGA. Share passwords privately and have staff change them on first sign-in.
- **Social media → Pages & metrics**: add the official pages, LGA pages and the WhatsApp Channel.
- **EMS & Situation Room**: create the API keys and the Situation Room webhook (docs/INTEGRATION.md).
- **Supporters**: import existing lists only where consent was actually given; otherwise people go in with consent unticked and are never messaged.

## 4. Test before announcing (1–2 days)

- Send one SMS campaign to a "staff" tag only, approved by a second person. Check each phone receives it, the status shows **Delivered**, and replying **STOP** marks the person as opted out.
- Each canvasser sends one field report from their own phone, including once with mobile data switched off (it should send when data comes back).
- Log a test incident and check the Situation Room receives the alert.
- Restore last night's backup onto a spare machine once, to prove backups work.
- Go-live checklist: no **Must fix** items left.

## 5. Launch

- Train each team (about one hour per role: social, outreach, field coordinators, canvassers, Council).
- Canvassers open the site on their phones and choose "Add to Home screen". It then works like an app and opens without signal.
- Delete the test campaign and test records, then tell the Council the dashboard is live.

## After launch

- **Daily**: the social team records page figures; coordinators review field reports.
- **Weekly**: the ICT Directorate checks Go-live checklist, backups and the audit log, and disables accounts of people who have left.
- **Updates**: `sudo bash /opt/dcms/deploy/update.sh` (it takes a backup first).
- **Election week**: the silence period starts automatically 24 hours before election day. Only agent-logistics SMS can go out until polls close.
