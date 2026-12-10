-- Arms, thighs and calves are measured on each side. An old value had no side: it becomes both.
CREATE TABLE measurements_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date    TEXT NOT NULL,
  metric  TEXT NOT NULL CHECK (metric IN ('neck','chest','shoulders','waist','belly','hips','armL','armR','thighL','thighR','calfL','calfR')),
  value   REAL NOT NULL,
  PRIMARY KEY (user_id, date, metric)
);
INSERT INTO measurements_new SELECT user_id, date, metric, value FROM measurements WHERE metric NOT IN ('arm','thigh','calf');
INSERT INTO measurements_new SELECT user_id, date, metric || 'L', value FROM measurements WHERE metric IN ('arm','thigh','calf');
INSERT INTO measurements_new SELECT user_id, date, metric || 'R', value FROM measurements WHERE metric IN ('arm','thigh','calf');
DROP TABLE measurements;
ALTER TABLE measurements_new RENAME TO measurements;
