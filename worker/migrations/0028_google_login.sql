-- Sign-in with Google. google_sub is Google's permanent account id (the e-mail there may change).
-- An account made through Google has no password: password_hash and password_salt are '' until one is set.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX users_google_sub ON users(google_sub);

-- One trip to Google and back. Lives for minutes; expired rows are dropped when the next trip starts.
CREATE TABLE google_flows (
  state_hash TEXT PRIMARY KEY,
  challenge  TEXT NOT NULL,     -- sha256 of a secret kept in the browser that started: only it can finish
  purpose    TEXT NOT NULL CHECK (purpose IN ('login', 'confirm')),
  app_url    TEXT NOT NULL,     -- where to return
  expires_at INTEGER NOT NULL,
  code_hash  TEXT UNIQUE,       -- one-time code given to the app after Google confirmed the person
  sub        TEXT,
  email      TEXT,
  name       TEXT
);
