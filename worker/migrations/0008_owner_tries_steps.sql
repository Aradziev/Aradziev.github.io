-- The lockout now starts at a minute and grows (LOCKS in src/index.js). Starting over with an empty table also lifts every lock.
DROP TABLE IF EXISTS owner_tries;
CREATE TABLE owner_tries (
  who   TEXT    PRIMARY KEY,   -- hash of the network address
  n     INTEGER NOT NULL,      -- wrong codes in a row
  until INTEGER NOT NULL,      -- locked until (ms), 0 when not
  seen  INTEGER NOT NULL,      -- last try that was looked at (ms); a day without one starts over
  try   TEXT    NOT NULL       -- which request that was
);
