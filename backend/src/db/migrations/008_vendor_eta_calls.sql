-- Vendor-given ETA (captured on acceptance, revised on the arrival-check call) and in-app "incoming calls".

-- The partner's own ETA. The customer is told vendor ETA + ETA_CUSTOMER_BUFFER_MIN (promised_eta_min / promised_by).
ALTER TABLE cases ADD COLUMN IF NOT EXISTS vendor_eta_min integer;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS vendor_eta_by timestamptz;   -- NULL once the arrival check for it has run
ALTER TABLE cases ADD COLUMN IF NOT EXISTS vendor_eta_checks integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS cases_vendor_eta_idx ON cases(vendor_eta_by) WHERE vendor_eta_by IS NOT NULL;

-- Outbound calls in the online-only pilot ring inside the app (chat app for customers, Vendor App for partners).
CREATE TABLE IF NOT EXISTS voice_rings (
  id           serial PRIMARY KEY,
  case_id      text NOT NULL,
  audience     text NOT NULL CHECK (audience IN ('customer','vendor')),
  recipient    text NOT NULL,                 -- customer id / vendor id
  purpose      text NOT NULL,                 -- status_update | eta_revised | eta_check
  data         jsonb,
  status       text NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing','answered','declined','missed','cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  answered_at  timestamptz
);
CREATE INDEX IF NOT EXISTS voice_rings_open_idx ON voice_rings(audience, recipient, status, expires_at);
