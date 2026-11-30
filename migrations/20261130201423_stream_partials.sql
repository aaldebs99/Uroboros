-- 20261130201423_stream_partials.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- A live stream's partial segments (docs/streams.md "Low latency"): each fragment of the segment
-- being filled, listed as it comes (EXT-X-PART) before that segment is finished, and kept a little
-- while after, for players a few seconds behind. Only a low-latency playlist names them, and the
-- segment they make up stays in stream_segments, so they are unlogged: lost with a crash, they are
-- only missing from the playlist until the next segment's come.
CREATE UNLOGGED TABLE stream_partials (
  stream_id UUID NOT NULL REFERENCES streams ON DELETE CASCADE,
  n INT NOT NULL CHECK (n >= 0),
  p INT NOT NULL CHECK (p >= 0),
  duration_s DOUBLE PRECISION NOT NULL CHECK (duration_s >= 0),
  independent BOOLEAN NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  stored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, n, p)
);
