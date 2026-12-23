-- Scripps Pier cam uptime log: one row per hourly daylight check (at = ms since 1970).
-- control = how a second HDOnTap cam did at the same moment, recorded only when Scripps wasn't up.
CREATE TABLE IF NOT EXISTS cam_checks (
  at      INTEGER PRIMARY KEY,
  status  TEXT NOT NULL,
  detail  TEXT,
  control TEXT
);
-- First check, made by hand before the Worker took over.
INSERT OR IGNORE INTO cam_checks (at,status,detail,control) VALUES (1798042606000,'down','page says Currently Offline','up');
