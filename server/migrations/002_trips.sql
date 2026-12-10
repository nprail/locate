-- Trips: derived from position fixes by src/trips.ts.
-- status: candidate (one moving fix seen, not yet confirmed) | active | done.
-- Done trips keep a simplified `path`, so they outlive the raw positions (which follow retention_days).
CREATE TABLE trips (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  status      text NOT NULL CHECK (status IN ('candidate', 'active', 'done')),
  started_at  timestamptz NOT NULL,
  ended_at    timestamptz,
  start_lat   double precision NOT NULL,
  start_lon   double precision NOT NULL,
  end_lat     double precision,
  end_lon     double precision,
  start_place text,                              -- place names are copied, so history survives place deletion
  end_place   text,
  distance_m  real NOT NULL DEFAULT 0,
  max_speed   real NOT NULL DEFAULT 0,           -- m/s
  mode        text CHECK (mode IN ('walk', 'bike', 'drive')),
  -- detector state, only meaningful while the trip is open
  last_ts     timestamptz NOT NULL,
  last_lat    double precision NOT NULL,
  last_lon    double precision NOT NULL,
  still_ts    timestamptz,
  still_lat   double precision,
  still_lon   double precision,
  path        jsonb                              -- [[lat, lon], ...], simplified; set when the trip ends
);
-- At most one open trip per user.
CREATE UNIQUE INDEX trips_open_idx ON trips (user_id) WHERE status <> 'done';
CREATE INDEX trips_user_started_idx ON trips (user_id, started_at DESC);
CREATE INDEX trips_started_idx ON trips (started_at DESC);

-- NULL = keep trips forever (the default).
ALTER TABLE circles ADD COLUMN trip_retention_days int CHECK (trip_retention_days BETWEEN 1 AND 3650);
