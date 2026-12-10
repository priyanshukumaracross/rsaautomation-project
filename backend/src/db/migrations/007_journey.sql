-- RSA Assistance Automation Journey (Build Summary, Dec 2026): CRM as the single brain for every bot.
-- Additive only: new columns default to "no change" for existing cases.

-- ---------- Case: owner, safety, promised ETA, breach / escalation ----------
ALTER TABLE cases ADD COLUMN IF NOT EXISTS owner text NOT NULL DEFAULT 'bot';            -- bot | human
ALTER TABLE cases ADD COLUMN IF NOT EXISTS safety boolean NOT NULL DEFAULT false;         -- Priority: Safety
ALTER TABLE cases ADD COLUMN IF NOT EXISTS base_eta_min integer;                          -- system ETA at the time of the promise
ALTER TABLE cases ADD COLUMN IF NOT EXISTS promised_eta_min integer;                      -- base + buffer (the one ETA the customer hears)
ALTER TABLE cases ADD COLUMN IF NOT EXISTS promised_by timestamptz;                       -- deadline of the current promise
ALTER TABLE cases ADD COLUMN IF NOT EXISTS breach_count integer NOT NULL DEFAULT 0;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS escalation_reason text;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS ai_summary jsonb;                              -- { text, card, trigger, generatedAt, engine }
ALTER TABLE cases ADD COLUMN IF NOT EXISTS language text;                                 -- en | hi
ALTER TABLE cases ADD COLUMN IF NOT EXISTS onsite_contact text;                           -- someone else at the vehicle
ALTER TABLE cases ADD COLUMN IF NOT EXISTS arrival_confirmed text;                        -- yes | no (customer, on WhatsApp)
ALTER TABLE cases ADD COLUMN IF NOT EXISTS closure_confirmed text;                        -- yes | no
ALTER TABLE cases ADD COLUMN IF NOT EXISTS csat_comment text;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS linked_case_id text;                           -- recurrence within 24 h
CREATE INDEX IF NOT EXISTS cases_promise_idx ON cases(promised_by) WHERE promised_by IS NOT NULL;

-- ---------- Unified interaction timeline (voice, WhatsApp, web chat, app) ----------
CREATE TABLE IF NOT EXISTS interactions (
  id             serial PRIMARY KEY,
  ext_id         text UNIQUE,                       -- provider id (ElevenLabs conversation_id, chat flow id…)
  case_id        text REFERENCES cases(id) ON DELETE SET NULL,
  customer_id    integer REFERENCES customers(id) ON DELETE SET NULL,
  phone          text,
  channel        text NOT NULL CHECK (channel IN ('voice','whatsapp','web','app','sms')),
  direction      text NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out')),
  started_at     timestamptz NOT NULL DEFAULT now(),
  ended_at       timestamptz,
  duration_sec   integer,
  transcript     text,
  recording_url  text,
  summary        text,
  sentiment      text,                              -- calm | frustrated | distressed | angry | happy
  intent         text,
  drop_flag      boolean NOT NULL DEFAULT false,
  meta           jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS interactions_case_idx ON interactions(case_id, started_at);
CREATE INDEX IF NOT EXISTS interactions_phone_idx ON interactions(phone, started_at DESC);

-- ---------- Human queue (escalations, safety alerts, low CSAT, callbacks) ----------
CREATE TABLE IF NOT EXISTS case_tasks (
  id             serial PRIMARY KEY,
  case_id        text REFERENCES cases(id) ON DELETE CASCADE,
  phone          text,
  kind           text NOT NULL,                     -- escalation | safety | low_csat | callback | arrival_dispute | not_resolved
  trigger        text,                              -- exact rule that fired
  reason         text,
  priority       boolean NOT NULL DEFAULT false,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','taken','done')),
  due_at         timestamptz,
  agent_id       integer,
  agent_name     text,
  resolution     text,
  data           jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  closed_at      timestamptz
);
CREATE INDEX IF NOT EXISTS case_tasks_open_idx ON case_tasks(status, priority DESC, created_at);
CREATE INDEX IF NOT EXISTS case_tasks_case_idx ON case_tasks(case_id);

-- ---------- Location share links (sent on WhatsApp / SMS while the customer is on the call) ----------
CREATE TABLE IF NOT EXISTS location_requests (
  token          text PRIMARY KEY,
  phone          text NOT NULL,
  customer_id    integer,
  case_id        text,
  conversation_id text,
  status         text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','received','confirmed','expired')),
  lat            double precision,
  lng            double precision,
  accuracy       double precision,
  address        text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  received_at    timestamptz,
  confirmed_at   timestamptz,
  expires_at     timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS location_requests_phone_idx ON location_requests(phone, created_at DESC);
