-- Movement watchdog after dispatch + street routes

ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_status_check;
ALTER TABLE assignments ADD CONSTRAINT assignments_status_check
  CHECK (status IN ('offered','accepted','active','completed','rejected','accept_timeout','dispatch_timeout','released','customer','revoked','no_movement'));

ALTER TABLE assignments ADD COLUMN origin_lat double precision;      -- first GPS fix after dispatch
ALTER TABLE assignments ADD COLUMN origin_lng double precision;
ALTER TABLE assignments ADD COLUMN moved_at timestamptz;             -- vehicle moved ≥ MOVE_THRESHOLD_M from origin
ALTER TABLE assignments ADD COLUMN stall_warned_at timestamptz;      -- "vehicle not moving" alarm sent
CREATE INDEX assignments_watch_idx ON assignments(dispatched_at) WHERE status = 'active' AND moved_at IS NULL;

ALTER TABLE cases ADD COLUMN partner_route jsonb;  -- {to, points:[[lat,lng]…], km, min, at} current street route of the partner
ALTER TABLE cases ADD COLUMN drop_route jsonb;     -- incident → drop street route (tow cases)
