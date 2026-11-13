-- How each OTP was delivered. Verification rules depend on it:
--   'dev' (demo numbers only) accepts any 6 digits; every other channel must match the hashed code.
ALTER TABLE otp_requests ADD COLUMN channel text NOT NULL DEFAULT 'dev';
ALTER TABLE otp_requests ALTER COLUMN channel SET DEFAULT 'whatsapp';
