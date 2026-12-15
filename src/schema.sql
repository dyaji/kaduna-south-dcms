-- DCMS schema. Applied by src/db.js; every statement must be idempotent.
PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- core
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name     TEXT NOT NULL,
  phone         TEXT,
  role          TEXT NOT NULL CHECK (role IN ('admin','social','outreach','field_coord','canvasser','council')),
  lga_id        INTEGER REFERENCES lgas(id),      -- set = user only sees this LGA
  password_hash TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor      TEXT NOT NULL,           -- 'user:12' or 'apikey:3' or 'system'
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);

-- ---------------------------------------------------------------- geography
CREATE TABLE IF NOT EXISTS lgas (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  code TEXT
);
CREATE TABLE IF NOT EXISTS wards (
  id     INTEGER PRIMARY KEY,
  lga_id INTEGER NOT NULL REFERENCES lgas(id),
  name   TEXT NOT NULL COLLATE NOCASE,
  code   TEXT,
  UNIQUE (lga_id, name)
);
CREATE TABLE IF NOT EXISTS polling_units (
  id      INTEGER PRIMARY KEY,
  ward_id INTEGER NOT NULL REFERENCES wards(id),
  name    TEXT NOT NULL COLLATE NOCASE,
  code    TEXT UNIQUE,                 -- INEC PU code, e.g. 19/12/05/003
  registered_voters INTEGER,
  UNIQUE (ward_id, name)
);

-- ---------------------------------------------------------------- supporters & volunteers
CREATE TABLE IF NOT EXISTS people (
  id            INTEGER PRIMARY KEY,
  full_name     TEXT NOT NULL,
  phone         TEXT NOT NULL UNIQUE,   -- E.164, +234...
  alt_phone     TEXT,
  gender        TEXT CHECK (gender IN ('F','M') OR gender IS NULL),
  age_band      TEXT CHECK (age_band IN ('18-24','25-34','35-44','45-54','55+') OR age_band IS NULL),
  lga_id        INTEGER REFERENCES lgas(id),
  ward_id       INTEGER REFERENCES wards(id),
  pu_id         INTEGER REFERENCES polling_units(id),
  role          TEXT NOT NULL DEFAULT 'supporter'
                CHECK (role IN ('supporter','volunteer','canvasser','ward_coordinator','lga_coordinator','pu_agent')),
  agent_status  TEXT CHECK (agent_status IN ('nominated','trained','accredited','deployed') OR agent_status IS NULL),
  has_pvc       INTEGER,                -- 1/0/NULL; we never store the VIN
  occupation    TEXT,
  tags          TEXT NOT NULL DEFAULT '', -- comma-separated, lower case
  consent_sms      INTEGER NOT NULL DEFAULT 0,
  consent_whatsapp INTEGER NOT NULL DEFAULT 0,
  consent_at    TEXT,
  consent_source TEXT,                  -- 'form','field','import','sms-keyword'
  opted_out_at  TEXT,
  source        TEXT,
  notes         TEXT,
  registered_by INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_people_geo ON people(lga_id, ward_id, pu_id);
CREATE INDEX IF NOT EXISTS idx_people_role ON people(role);

-- ---------------------------------------------------------------- social media command centre
CREATE TABLE IF NOT EXISTS social_accounts (
  id        INTEGER PRIMARY KEY,
  platform  TEXT NOT NULL CHECK (platform IN ('facebook','x','instagram','tiktok','youtube','whatsapp_channel','threads','other')),
  handle    TEXT NOT NULL,
  url       TEXT,
  kind      TEXT NOT NULL DEFAULT 'official' CHECK (kind IN ('official','support_group','influencer','lga_page')),
  lga_id    INTEGER REFERENCES lgas(id),
  managed_by INTEGER REFERENCES users(id),
  active    INTEGER NOT NULL DEFAULT 1,
  notes     TEXT,
  UNIQUE (platform, handle)
);

CREATE TABLE IF NOT EXISTS posts (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  media_url    TEXT,
  theme        TEXT,
  account_ids  TEXT NOT NULL DEFAULT '',     -- comma separated social_accounts ids
  scheduled_at TEXT,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','in_review','approved','published','cancelled')),
  is_rebuttal_for INTEGER REFERENCES incidents(id),
  created_by   INTEGER REFERENCES users(id),
  approved_by  INTEGER REFERENCES users(id),
  approved_at  TEXT,
  published_at TEXT,
  published_urls TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_posts_sched ON posts(scheduled_at);

CREATE TABLE IF NOT EXISTS incidents (
  id          INTEGER PRIMARY KEY,
  platform    TEXT NOT NULL,
  url         TEXT,
  summary     TEXT NOT NULL,
  category    TEXT NOT NULL CHECK (category IN ('attack','misinformation','fake_account','impersonation','hate_speech','other')),
  severity    TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','assessing','responding','resolved','dismissed')),
  lga_id      INTEGER REFERENCES lgas(id),
  assigned_to INTEGER REFERENCES users(id),
  reported_by INTEGER REFERENCES users(id),
  source      TEXT NOT NULL DEFAULT 'monitoring',  -- 'monitoring','field','situation_room','public'
  response_text TEXT,
  response_url  TEXT,
  detected_at   TEXT NOT NULL,
  first_response_at TEXT,
  resolved_at   TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);

CREATE TABLE IF NOT EXISTS incident_notes (
  id          INTEGER PRIMARY KEY,
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id),
  note        TEXT NOT NULL,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS social_metrics (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,              -- YYYY-MM-DD
  followers   INTEGER,
  reach       INTEGER,
  impressions INTEGER,
  engagements INTEGER,
  video_views INTEGER,
  UNIQUE (account_id, date)
);

-- ---------------------------------------------------------------- outreach (SMS / WhatsApp)
CREATE TABLE IF NOT EXISTS campaigns (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  channel     TEXT NOT NULL CHECK (channel IN ('sms','whatsapp')),
  category    TEXT NOT NULL CHECK (category IN ('mobilisation','reminder','agent_logistics','general')),
  body        TEXT NOT NULL,            -- SMS text, or WhatsApp body params joined with |
  wa_template TEXT,                     -- approved WhatsApp template name
  wa_language TEXT DEFAULT 'en',
  audience    TEXT NOT NULL,            -- JSON filter
  status      TEXT NOT NULL DEFAULT 'draft'
              CHECK (status IN ('draft','approved','queued','sending','sent','cancelled','failed')),
  scheduled_at TEXT,
  created_by  INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  started_at  TEXT,
  finished_at TEXT,
  recipient_count INTEGER,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY,
  campaign_id  INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  person_id    INTEGER REFERENCES people(id) ON DELETE SET NULL,
  channel      TEXT NOT NULL,
  to_phone     TEXT NOT NULL,
  body         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued','sent','delivered','failed','skipped')),
  provider     TEXT,
  provider_id  TEXT,
  error        TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  queued_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at      TEXT,
  delivered_at TEXT,
  UNIQUE (campaign_id, person_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_messages_provider_id ON messages(provider_id);

CREATE TABLE IF NOT EXISTS inbound_messages (
  id        INTEGER PRIMARY KEY,
  channel   TEXT NOT NULL,
  from_phone TEXT NOT NULL,
  body      TEXT,
  person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
  action    TEXT,                     -- 'opt_out','opt_in',NULL
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------------------------------------------------------------- field reporting
CREATE TABLE IF NOT EXISTS field_reports (
  id            INTEGER PRIMARY KEY,
  client_uuid   TEXT NOT NULL UNIQUE,    -- generated on the phone, makes offline re-sync idempotent
  reporter_id   INTEGER NOT NULL REFERENCES users(id),
  type          TEXT NOT NULL CHECK (type IN ('door_to_door','rally','town_hall','stakeholder_meeting','pvc_drive','agent_training','incident','other')),
  lga_id        INTEGER NOT NULL REFERENCES lgas(id),
  ward_id       INTEGER REFERENCES wards(id),
  pu_id         INTEGER REFERENCES polling_units(id),
  activity_date TEXT NOT NULL,           -- YYYY-MM-DD
  households_reached INTEGER NOT NULL DEFAULT 0,
  people_reached     INTEGER NOT NULL DEFAULT 0,
  new_supporters     INTEGER NOT NULL DEFAULT 0,
  summary       TEXT NOT NULL,
  issues        TEXT,
  urgent        INTEGER NOT NULL DEFAULT 0,
  lat           REAL,
  lng           REAL,
  status        TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','flagged')),
  reviewed_by   INTEGER REFERENCES users(id),
  review_note   TEXT,
  submitted_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_date ON field_reports(activity_date);
CREATE INDEX IF NOT EXISTS idx_reports_geo ON field_reports(lga_id, ward_id);

CREATE TABLE IF NOT EXISTS report_photos (
  id         INTEGER PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES field_reports(id) ON DELETE CASCADE,
  file_name  TEXT NOT NULL,
  mime       TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------------------------------------------------------------- integration (EMS / Situation Room)
CREATE TABLE IF NOT EXISTS api_keys (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash   TEXT NOT NULL UNIQUE,
  scopes     TEXT NOT NULL,             -- comma separated
  active     INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS webhooks (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  secret     TEXT NOT NULL,
  events     TEXT NOT NULL,             -- comma separated, or '*'
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id          INTEGER PRIMARY KEY,
  webhook_id  INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event       TEXT NOT NULL,
  payload     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_error  TEXT,
  response_code INTEGER,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_wh_pending ON webhook_deliveries(status, next_attempt_at);
