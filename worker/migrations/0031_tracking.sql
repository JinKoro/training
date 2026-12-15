-- Every sign-in attempt: who, how, from where and from what. Kept 90 days (the worker deletes older rows).
CREATE TABLE login_events (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,
  user_id  INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL: an e-mail with no account
  method   TEXT NOT NULL CHECK (method IN ('password', 'google', 'demo', 'register', 'register_google')),
  ok       INTEGER NOT NULL CHECK (ok IN (0, 1)),
  ip       TEXT,
  country  TEXT,
  region   TEXT,
  city     TEXT,
  isp      TEXT,
  device   TEXT NOT NULL CHECK (device IN ('phone', 'tablet', 'desktop', 'other')),
  os       TEXT NOT NULL CHECK (os IN ('ios', 'android', 'windows', 'macos', 'linux', 'other'))
);
CREATE INDEX login_events_at ON login_events(at);
CREATE INDEX login_events_user ON login_events(user_id, at);

-- One row per user per local day the app was used, from the first request of that day.
CREATE TABLE user_days (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date     TEXT NOT NULL,
  at       INTEGER NOT NULL,
  device   TEXT NOT NULL CHECK (device IN ('phone', 'tablet', 'desktop', 'other')),
  os       TEXT NOT NULL CHECK (os IN ('ios', 'android', 'windows', 'macos', 'linux', 'other')),
  country  TEXT,
  city     TEXT,
  PRIMARY KEY (user_id, date)
);
CREATE INDEX user_days_date ON user_days(date);
