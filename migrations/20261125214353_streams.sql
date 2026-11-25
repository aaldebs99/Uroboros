-- 20261125214353_streams.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- Streams (docs/streams.md): a link watched while the server pulls it. A live stream follows its
-- live edge with a replay window and is shared by everyone watching it; a video on demand is
-- watched start to finish without being saved, one pull per person. Nothing is kept once nobody
-- watches. The previous release reads none of these tables.

-- A pull: one per live stream and quality (`stream|live|<extractor>|<video id>|<quality>`), or one
-- per person's video on demand (`stream|on_demand|<view id>`). `info` is the probe's video info
-- without its formats (they carry signed URLs) and `title` to `duration` its facts: what saving a
-- stream into the library will file it as. `plan` is how the pull runs (whether its audio is
-- copied, the codecs and size the master playlist names). `wanted_from` is where a video on
-- demand's next period starts: a jump sets it and the pull starts again there.
CREATE TABLE streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_key TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'on_demand')),
  quality TEXT NOT NULL CHECK (quality IN ('1080', '720', '480', 'audio')),
  url TEXT NOT NULL,
  extractor TEXT NOT NULL,
  video_id TEXT NOT NULL,
  title TEXT,
  channel TEXT,
  thumbnail_url TEXT,
  duration DOUBLE PRECISION,
  info JSONB NOT NULL,
  plan JSONB NOT NULL,
  started_by UUID REFERENCES users ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'starting', 'running', 'ended', 'stopped', 'failed')),
  wanted_from DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (wanted_from >= 0),
  target_seconds INT NOT NULL DEFAULT 6 CHECK (target_seconds > 0),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  stopped_at TIMESTAMPTZ
);
-- An ended live stream still holds its key while people watch its replay.
CREATE UNIQUE INDEX streams_active_key ON streams (stream_key)
  WHERE state IN ('queued', 'starting', 'running', 'ended');
CREATE INDEX streams_stopped ON streams (stopped_at) WHERE state IN ('stopped', 'failed');

-- A stretch of one run's parts on the stream's timeline: the first, a live pull started again
-- (continuing the timeline), or a video on demand's jump. Its parts use the init stored with
-- `init_period`, which is itself when the bytes came out the same.
CREATE TABLE stream_periods (
  stream_id UUID NOT NULL REFERENCES streams ON DELETE CASCADE,
  period INT NOT NULL CHECK (period >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('start', 'restart', 'jump')),
  start_s DOUBLE PRECISION NOT NULL,
  first_n INT NOT NULL CHECK (first_n >= 0),
  init_period INT NOT NULL CHECK (init_period >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, period)
);

-- A stored part, in order (`n` is the media sequence, never used twice): the record saving a
-- stream will join. A part dropped from a live stream's replay window is marked `evicted_at` and
-- deleted a minute later, once no player still holds a playlist naming it.
CREATE TABLE stream_segments (
  stream_id UUID NOT NULL REFERENCES streams ON DELETE CASCADE,
  n INT NOT NULL CHECK (n >= 0),
  period INT NOT NULL CHECK (period >= 0),
  start_s DOUBLE PRECISION NOT NULL,
  duration_s DOUBLE PRECISION NOT NULL CHECK (duration_s >= 0),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  stored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  evicted_at TIMESTAMPTZ,
  PRIMARY KEY (stream_id, n)
);
CREATE INDEX stream_segments_evicted ON stream_segments (evicted_at) WHERE evicted_at IS NOT NULL;

-- One person's stream: the link they pasted, probed (`probing`), waiting for a scheduled start
-- (`upcoming`, with `release_at`), then `linked` to the pull it watches; or `failed`, `stopped`.
CREATE TABLE stream_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  url TEXT NOT NULL,
  quality TEXT NOT NULL CHECK (quality IN ('1080', '720', '480', 'audio')),
  state TEXT NOT NULL DEFAULT 'probing'
    CHECK (state IN ('probing', 'upcoming', 'linked', 'failed', 'stopped')),
  stream_id UUID REFERENCES streams ON DELETE SET NULL,
  title TEXT,
  thumbnail_url TEXT,
  release_at TIMESTAMPTZ,
  error_kind TEXT,
  error_message TEXT,
  stderr_tail TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ
);
CREATE INDEX stream_views_stream ON stream_views (stream_id) WHERE stream_id IS NOT NULL;
CREATE INDEX stream_views_user ON stream_views (user_id, created_at);

-- Until when a view counts as watched (every request and ping pushes it on). Unlogged, like
-- playback_live: a crash empties it, and the pages ask again.
CREATE UNLOGGED TABLE stream_view_live (
  view_id UUID PRIMARY KEY REFERENCES stream_views ON DELETE CASCADE,
  alive_until TIMESTAMPTZ NOT NULL DEFAULT '-infinity'
);

-- Which run owns a pull: a run whose token is no longer this one stops writing.
CREATE UNLOGGED TABLE stream_live (
  stream_id UUID PRIMARY KEY REFERENCES streams ON DELETE CASCADE,
  run_id UUID
);

-- However a stream's row goes, its folder goes to the trash, so a pull that died before cleaning
-- up never leaves parts behind.
CREATE FUNCTION trash_stream() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO storage_trash (key) VALUES ('.streams/' || OLD.id || '/')
    ON CONFLICT (key) DO NOTHING;
  RETURN OLD;
END
$$;
CREATE TRIGGER streams_trash BEFORE DELETE ON streams
  FOR EACH ROW EXECUTE FUNCTION trash_stream();

-- Pulls run on a queue of their own. The previous release never adds or claims its jobs.
ALTER TABLE jobs DROP CONSTRAINT jobs_queue_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_queue_check CHECK (
  queue IN ('probe', 'download', 'notify', 'playback', 'automation', 'upload', 'export', 'preview',
    'stream')
);
