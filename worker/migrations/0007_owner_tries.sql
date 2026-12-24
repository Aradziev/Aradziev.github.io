-- Wrong owner codes per visitor. After too many in a row the visitor is locked out until `until` (ms).
-- who is a hash of the network address (IPv6: its first half, which is one household), never the address itself.
CREATE TABLE IF NOT EXISTS owner_tries (
  who   TEXT    PRIMARY KEY,
  n     INTEGER NOT NULL,
  until INTEGER NOT NULL
);
