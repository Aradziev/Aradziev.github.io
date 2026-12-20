-- Crowd dive logs. status: pending (waiting for review), approved, rejected.
CREATE TABLE IF NOT EXISTS dive_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  TEXT    NOT NULL,
  date        TEXT    NOT NULL,          -- YYYY-MM-DD of the dive
  spot_id     TEXT    NOT NULL,
  score       REAL,                      -- 1-5
  vis_low_ft  INTEGER,
  vis_high_ft INTEGER,
  note        TEXT,
  name        TEXT,                      -- optional nickname
  status      TEXT    NOT NULL DEFAULT 'pending',
  source      TEXT    NOT NULL DEFAULT 'public',  -- owner | public
  ip_hash     TEXT,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS dive_logs_status ON dive_logs(status, date);
CREATE INDEX IF NOT EXISTS dive_logs_ip ON dive_logs(ip_hash, created_at);

-- Web Push subscriptions (Workout App).
CREATE TABLE IF NOT EXISTS push_subs (
  id         TEXT PRIMARY KEY,           -- hash of the endpoint
  endpoint   TEXT NOT NULL,
  app        TEXT NOT NULL DEFAULT 'workout',
  created_at TEXT NOT NULL
);

-- Small settings store (the Worker's own push keys live here).
CREATE TABLE IF NOT EXISTS config (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
