-- Profile photos. The image is a small (clients resize to 256 px) JPEG, PNG or WebP kept in Postgres, so it is
-- backed up with everything else. A separate table keeps the bytes out of the members query.
CREATE TABLE avatars (
  user_id      uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  content_type text NOT NULL,
  image        bytea NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
