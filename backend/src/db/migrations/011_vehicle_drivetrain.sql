-- Playbook (Bot), "What our MIS shows": the car model field rarely records transmission, so towing was guessed.
-- Transmission and drivetrain decide the tow method (2WD manual may go on an under-lift; automatic, AWD/4x4 and EVs
-- need a flatbed). Empty means "not known yet": the bot asks, and dispatch follows the safer (flatbed) path.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS transmission text CHECK (transmission IN ('manual', 'automatic'));
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS drivetrain text CHECK (drivetrain IN ('2wd', 'awd'));
