-- A workout outside the program («Записать тренировку»): a run, a session with a friend… on any day, with or without
-- exercises. It never takes a program day; it may carry its length in minutes and a note.
ALTER TABLE workouts ADD COLUMN free INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workouts ADD COLUMN duration_min INTEGER;
ALTER TABLE workouts ADD COLUMN note TEXT;
