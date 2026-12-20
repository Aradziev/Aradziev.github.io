-- Cloud backup for the phone apps (Workout App, Apnea Tables, Tip Calculator).
-- The phone encrypts its data with its private sync key before sending, so this table only
-- ever holds ciphertext. id is a hash derived from the sync key; the key itself never arrives.
CREATE TABLE IF NOT EXISTS sync_blobs (
  id         TEXT NOT NULL,
  app        TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (id, app)
);
