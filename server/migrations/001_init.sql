-- Hearth Locate initial schema. Applied once by src/db.ts (tracked in schema_migrations).

CREATE TABLE circles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  retention_days int NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 3650),
  stale_minutes  int NOT NULL DEFAULT 30 CHECK (stale_minutes BETWEEN 5 AND 1440),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  username      text NOT NULL UNIQUE,            -- stored lowercase
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'member', 'child')),
  paused_at     timestamptz,                     -- non-null while sharing is paused
  stale_alerted boolean NOT NULL DEFAULT false,  -- true once a stale alert fired for the current silence
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  circle_id uuid NOT NULL REFERENCES circles ON DELETE CASCADE,
  PRIMARY KEY (user_id, circle_id)
);

-- One row per signed-in client (phone or browser). token_hash = sha256 of the bearer token.
CREATE TABLE devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name          text NOT NULL,
  platform      text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  token_hash    text NOT NULL UNIQUE,
  push_provider text CHECK (push_provider IN ('apns', 'fcm')),
  push_target   text,
  location_permission text,                      -- always | while_in_use | denied
  last_seen     timestamptz NOT NULL DEFAULT now(),
  -- latest position, denormalised so the live map is one cheap query
  last_lat      double precision,
  last_lon      double precision,
  last_accuracy real,
  last_speed    real,
  last_battery  real,                            -- 0..1
  last_position_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_user_idx ON devices (user_id);

CREATE TABLE positions (
  id        bigserial PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  ts        timestamptz NOT NULL,
  lat       double precision NOT NULL,
  lon       double precision NOT NULL,
  accuracy  real,
  speed     real,
  battery   real,
  source    text NOT NULL DEFAULT 'gps',
  UNIQUE (device_id, ts)                         -- makes offline-queue retries idempotent
);
CREATE INDEX positions_ts_idx ON positions (ts);

CREATE TABLE places (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id uuid NOT NULL REFERENCES circles ON DELETE CASCADE,
  name      text NOT NULL,
  lat       double precision NOT NULL,
  lon       double precision NOT NULL,
  radius_m  int NOT NULL CHECK (radius_m BETWEEN 25 AND 5000)
);

-- Whether a user is currently inside a place (geofence hysteresis state).
CREATE TABLE place_presence (
  user_id  uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  place_id uuid NOT NULL REFERENCES places ON DELETE CASCADE,
  inside   boolean NOT NULL,
  PRIMARY KEY (user_id, place_id)
);

-- type: arrive | leave | paused | resumed | stale | permission_revoked
CREATE TABLE events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id  uuid NOT NULL REFERENCES circles ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  place_id   uuid REFERENCES places ON DELETE SET NULL,
  place_name text,                               -- kept so history survives place deletion
  type       text NOT NULL,
  ts         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_circle_ts_idx ON events (circle_id, ts DESC);

CREATE TABLE invites (
  token_hash text PRIMARY KEY,
  circle_id  uuid NOT NULL REFERENCES circles ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('admin', 'member', 'child')),
  created_by uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
