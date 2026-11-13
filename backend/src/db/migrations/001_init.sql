-- =====================================================================
-- RSA Claim Automation — initial schema
-- =====================================================================

-- ---------- Customers, vehicles, plans ----------
CREATE TABLE customers (
  id            serial PRIMARY KEY,
  mobile        text NOT NULL UNIQUE,
  first_name    text NOT NULL DEFAULT '',
  last_name     text NOT NULL DEFAULT '',
  email         text,
  dob           text,
  city          text,
  state         text,
  pin           text,
  address       text,
  home_lat      double precision,
  home_lng      double precision,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vehicles (
  id            serial PRIMARY KEY,
  customer_id   integer NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  make          text NOT NULL,
  model         text NOT NULL,
  reg           text NOT NULL,
  type          text NOT NULL,            -- "4 Wheeler" / "2 Wheeler"
  kind          text NOT NULL CHECK (kind IN ('car','bike')),
  fuel          text,
  color         text,
  year          text,
  engine        text,
  chassis       text,
  current_plan_id integer,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicles_customer_idx ON vehicles(customer_id);

CREATE TABLE plans (
  id            serial PRIMARY KEY,
  vehicle_id    integer NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  product_code  text NOT NULL,
  certificate_no text,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  included      integer NOT NULL DEFAULT 4,
  used_override integer,                  -- set by ops to correct usage counts
  amount_paise  integer,
  txn           text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plans_vehicle_idx ON plans(vehicle_id);
ALTER TABLE vehicles ADD CONSTRAINT vehicles_plan_fk FOREIGN KEY (current_plan_id) REFERENCES plans(id) ON DELETE SET NULL;

CREATE TABLE otp_requests (
  id            serial PRIMARY KEY,
  mobile        text NOT NULL,
  code_hash     text NOT NULL,
  attempts      integer NOT NULL DEFAULT 0,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_mobile_idx ON otp_requests(mobile, created_at DESC);

-- ---------- Vendors (service partners) ----------
CREATE TABLE vendors (
  id            text PRIMARY KEY,         -- VND-1042
  password_hash text NOT NULL,
  org           text NOT NULL,
  ini           text,
  owner         text,
  mobile        text UNIQUE,
  city          text,
  city_name     text,
  state         text,
  vtype         text DEFAULT 'Network',
  geo           text,
  zone          text,
  gst           text,
  since         text,
  rating        double precision DEFAULT 4.5,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  depot         text,
  services      jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ["tow_bd","tyre",...]
  caps          jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ["RSR","4W FBT",...]
  fleet_loc     jsonb NOT NULL DEFAULT '{}'::jsonb,
  base_lat      double precision NOT NULL,
  base_lng      double precision NOT NULL,
  online        boolean NOT NULL DEFAULT false,
  last_lat      double precision,
  last_lng      double precision,
  last_seen_at  timestamptz,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- CRM users ----------
CREATE TABLE crm_users (
  id            serial PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL DEFAULT 'agent' CHECK (role IN ('agent','admin')),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Workshops (drop destinations) ----------
CREATE TABLE workshops (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  line2         text NOT NULL,
  brands        jsonb NOT NULL DEFAULT '[]'::jsonb,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  city          text,
  state         text
);

-- ---------- Cases ----------
CREATE SEQUENCE case_seq START 14;

CREATE TABLE cases (
  id              text PRIMARY KEY,                 -- SRNddmmyyyy0001
  customer_id     integer NOT NULL REFERENCES customers(id),
  vehicle_id      integer NOT NULL REFERENCES vehicles(id),
  plan_id         integer REFERENCES plans(id),     -- null for paid (pay-per-use) cases
  issue           text NOT NULL,
  service         text NOT NULL,
  tow             boolean NOT NULL,
  status          text NOT NULL DEFAULT 'searching'
                  CHECK (status IN ('searching','assigned','dispatched','enroute','reached','todrop','atdrop','completed','cancelled')),
  source          text NOT NULL DEFAULT 'app',      -- app | crm
  paid            boolean NOT NULL DEFAULT false,
  amount          integer NOT NULL DEFAULT 0,       -- rupees incl. GST
  txn             text,
  pay_method      text,
  incident        jsonb NOT NULL,                   -- {line1,line2,landmark,lat,lng,acc,city,state,approx}
  drop_loc        jsonb,                            -- {kind,label,line1,line2,lat,lng}
  description     text,
  remarks         text,
  vendor_id       text REFERENCES vendors(id),
  assignment_id   integer,
  driver          jsonb,                            -- {name,phone,ini}
  tow_vehicle     jsonb,                            -- {plate,vtype}
  partner_loc     jsonb,                            -- {lat,lng,at,heading,speed}
  eta_min         integer,
  distance_km     double precision,
  times           jsonb NOT NULL DEFAULT '{}'::jsonb,
  flags           jsonb NOT NULL DEFAULT '[]'::jsonb,
  delayed         boolean NOT NULL DEFAULT false,
  reassign_count  integer NOT NULL DEFAULT 0,
  needs_attention boolean NOT NULL DEFAULT false,
  last_search_at  timestamptz,
  vcrf            jsonb NOT NULL DEFAULT '{}'::jsonb,
  vcrf_status     text NOT NULL DEFAULT 'none' CHECK (vcrf_status IN ('none','in_progress','ready')),
  rating          integer,
  cancel_reason   text,
  cancelled_by    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz
);
CREATE INDEX cases_customer_idx ON cases(customer_id, created_at DESC);
CREATE INDEX cases_status_idx ON cases(status);
CREATE INDEX cases_vendor_idx ON cases(vendor_id);
CREATE INDEX cases_created_idx ON cases(created_at DESC);

-- ---------- Vendor assignments (offers) ----------
CREATE TABLE assignments (
  id                serial PRIMARY KEY,
  case_id           text NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  vendor_id         text NOT NULL REFERENCES vendors(id),
  status            text NOT NULL
                    CHECK (status IN ('offered','accepted','active','completed','rejected','accept_timeout','dispatch_timeout','released','customer','revoked')),
  offered_at        timestamptz NOT NULL DEFAULT now(),
  accept_deadline   timestamptz NOT NULL,
  accepted_at       timestamptz,
  dispatch_deadline timestamptz,
  dispatched_at     timestamptz,
  ended_at          timestamptz,
  distance_km       double precision,
  drop_km           double precision,
  payout            integer,
  reason            text,
  source            text NOT NULL DEFAULT 'engine'  -- engine | crm
);
CREATE INDEX assignments_vendor_idx ON assignments(vendor_id, offered_at DESC);
CREATE INDEX assignments_case_idx ON assignments(case_id);
CREATE INDEX assignments_live_idx ON assignments(status) WHERE status IN ('offered','accepted');
ALTER TABLE cases ADD CONSTRAINT cases_assignment_fk FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE SET NULL;

-- ---------- Audit / event log (drives the CRM live feed) ----------
CREATE TABLE case_events (
  id          serial PRIMARY KEY,
  case_id     text REFERENCES cases(id) ON DELETE CASCADE,
  vendor_id   text,
  type        text NOT NULL,
  actor       text NOT NULL,           -- system | customer:<id> | vendor:<id> | crm:<id>
  detail      text,
  tone        text,                    -- g (good) | o (warning) | r (bad) | ''
  data        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_events_case_idx ON case_events(case_id, created_at);
CREATE INDEX case_events_created_idx ON case_events(created_at DESC);

-- ---------- GPS trail ----------
CREATE TABLE location_pings (
  id          serial PRIMARY KEY,
  case_id     text NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  vendor_id   text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  accuracy    double precision,
  heading     double precision,
  speed       double precision,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX location_pings_case_idx ON location_pings(case_id, created_at);

-- ---------- Notifications ----------
CREATE TABLE notifications (
  id          serial PRIMARY KEY,
  audience    text NOT NULL CHECK (audience IN ('customer','vendor')),
  recipient   text NOT NULL,           -- customer id or vendor id
  case_id     text,
  kind        text NOT NULL DEFAULT 'info',
  title       text NOT NULL,
  body        text,
  read        boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_recipient_idx ON notifications(audience, recipient, created_at DESC);

-- ---------- Uploaded media (VCRF photos). Swap for object storage in production ----------
CREATE TABLE media (
  id          text PRIMARY KEY,
  case_id     text REFERENCES cases(id) ON DELETE CASCADE,
  mime        text NOT NULL,
  data        bytea NOT NULL,
  meta        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_case_idx ON media(case_id);
