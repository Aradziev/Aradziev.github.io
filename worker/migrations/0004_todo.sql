-- Daily to-do list (private app). One row per task. The app encrypts each task with a key
-- derived from the owner's private code, so blob is ciphertext and list is a hash; the code
-- itself never arrives. seq is the server time of the last write, used for "what changed since".
CREATE TABLE IF NOT EXISTS todo_items (
  list    TEXT    NOT NULL,
  tid     TEXT    NOT NULL,
  updated INTEGER NOT NULL,   -- the editing device's clock, newest edit wins
  seq     INTEGER NOT NULL,
  blob    TEXT    NOT NULL,
  PRIMARY KEY (list, tid)
);
CREATE INDEX IF NOT EXISTS todo_items_seq ON todo_items(list, seq);
