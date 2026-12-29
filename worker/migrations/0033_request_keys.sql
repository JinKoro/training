-- A write the app sent twice because the first answer never came (bad signal) must happen once. The app gives every
-- write a key; the answer is kept here for a day and given again to a repeat. status NULL: the first one is still running.
CREATE TABLE request_keys (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key      TEXT NOT NULL,
  at       INTEGER NOT NULL,
  status   INTEGER,
  body     TEXT,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX request_keys_at ON request_keys(at);
