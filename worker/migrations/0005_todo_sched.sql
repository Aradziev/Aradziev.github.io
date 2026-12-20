-- Today app: daily 4 AM work-schedule check. The worker fetches the calendar link and writes new or
-- changed shifts as tasks encrypted to the app's public key (only your devices hold the private key),
-- so it can add shifts without being able to read your list. seen = last shift text/date per task id.
CREATE TABLE IF NOT EXISTS todo_sched (
  list       TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  pub        TEXT NOT NULL,
  seen       TEXT NOT NULL DEFAULT '{}',
  checked_at INTEGER,
  status     TEXT
);
