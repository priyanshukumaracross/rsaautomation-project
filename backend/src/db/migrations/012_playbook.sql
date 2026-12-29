-- Across Assist RSA Playbook (Bot): on-site repair service, the probing record and closure codes.
-- 1. Partners with a roadside repair van (RSR) also take "repair" jobs (SRV-MEC / ELE / INS / EVA / EVC).
UPDATE vendors SET services = services || '["repair"]'::jsonb
 WHERE caps ? 'RSR' AND NOT services ? 'repair';
-- 2. Closure: resolution code R01–R12 and the technician finding form (mandatory before closing a dispatched case).
ALTER TABLE cases ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS finding jsonb;
-- 3. Hold for the technical desk (D1) / emergency hold (D9): the case exists but is not offered to partners yet.
ALTER TABLE cases ADD COLUMN IF NOT EXISTS hold text;
-- 4. Customer not responding: three attempts over 30 minutes, then closed with an SMS that keeps it open for 24 h.
ALTER TABLE cases ADD COLUMN IF NOT EXISTS contact_attempts jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS cases_vehicle_created_idx ON cases (vehicle_id, created_at DESC);
-- 5. Commercial use on a private policy is an exclusion (playbook p. 10): vehicle use and the policy class.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS usage text CHECK (usage IN ('private', 'commercial'));
ALTER TABLE plans ADD COLUMN IF NOT EXISTS policy_class text NOT NULL DEFAULT 'private' CHECK (policy_class IN ('private', 'commercial'));
