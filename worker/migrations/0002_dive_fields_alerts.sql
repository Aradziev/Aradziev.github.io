-- Extra optional fields on dive logs (time of dive, surge, water temperature, freedive or spear).
ALTER TABLE dive_logs ADD COLUMN dive_time TEXT;
ALTER TABLE dive_logs ADD COLUMN surge TEXT;
ALTER TABLE dive_logs ADD COLUMN water_f REAL;
ALTER TABLE dive_logs ADD COLUMN activity TEXT;

-- Dive Forecast good-day alerts: the lowest rating that should send a notification.
ALTER TABLE push_subs ADD COLUMN threshold REAL;
-- Days this subscriber was already alerted about (JSON list of YYYY-MM-DD), so each good day alerts once.
ALTER TABLE push_subs ADD COLUMN alerted_days TEXT;
