-- 20261201050511_streams.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- Streams (docs/streams.md): a link watched while the server pulls it, checked first, and the live
-- channels a person saves; and whether their Twitch live streams skip Twitch's ads. A live stream
-- follows its live edge with a replay window and is shared by everyone watching it; a video on
-- demand is watched from where the person asks without being saved, one pull per person. Nothing
-- is kept once nobody watches. The release before this one reads none of these tables or columns,
-- adds no job to the `stream` or `live` queue, and files no notice of kind `streams`. Rolling back
-- past this release leaves any such notices in the bell, which the older app can't read:
-- `DELETE FROM notices WHERE kind = 'streams'` clears them.

-- A pull: one per live stream and quality (`stream|live|<extractor>|<video id>|<quality>`, ending
-- in `|noads` for an ad-free Twitch one), or one per person's video on demand
-- (`stream|on_demand|<view id>`). A quality is 'best', 'audio' or a height (its shorter side).
-- `info` is the probe's video info without its formats (they carry signed URLs) and `title` to
-- `duration` its facts: what saving a stream into the library will file it as. `plan` is how the
-- pull runs (whether its audio is copied, the codecs and size the master playlist names).
-- `wanted_from` is where a video on demand's next period starts: a jump sets it and the pull
-- starts again there. `offers` is what the source offers, from the probe's formats: each height's
-- variant in each codec a stream copies, and whether it has audio alone (docs/streams.md
-- "Switching quality"). `ad_relay_proxies` are, for an ad-free Twitch live pull, the proxy servers
-- of the person who started it, which everyone joining it uses (docs/streams.md "Twitch ads");
-- NULL for every other pull.
CREATE TABLE streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_key TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'on_demand')),
  quality TEXT NOT NULL CHECK (quality ~ '^(best|audio|[1-9][0-9]{1,3})$'),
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
  stopped_at TIMESTAMPTZ,
  offers JSONB NOT NULL DEFAULT '{"video": [], "audio": false}',
  ad_relay_proxies TEXT[] CHECK (cardinality(ad_relay_proxies) <= 10)
);
-- An ended live stream still holds its key while people watch its replay.
CREATE UNIQUE INDEX streams_active_key ON streams (stream_key)
  WHERE state IN ('queued', 'starting', 'running', 'ended');
CREATE INDEX streams_stopped ON streams (stopped_at) WHERE state IN ('stopped', 'failed');

-- A stretch of one run's parts on the stream's timeline: the first, a live pull started again
-- (continuing the timeline), or a video on demand's jump. Its parts use the init stored with
-- `init_period`, which is itself when the bytes came out the same. `wanted_s` is the start a video
-- on demand's period answers: the second its first run asked for (0 for a stream's start, a jump's
-- spot), null for a run that went on after a break. The period's start_s is the keyframe before
-- it, so this is what tells a pull starting, or a run that broke, whether a jump asked for since
-- is still to be made.
CREATE TABLE stream_periods (
  stream_id UUID NOT NULL REFERENCES streams ON DELETE CASCADE,
  period INT NOT NULL CHECK (period >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('start', 'restart', 'jump')),
  start_s DOUBLE PRECISION NOT NULL,
  first_n INT NOT NULL CHECK (first_n >= 0),
  init_period INT NOT NULL CHECK (init_period >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  wanted_s DOUBLE PRECISION,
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

-- One person's stream: the link they pasted, probed (`probing`), waiting for a scheduled start
-- (`upcoming`, with `release_at`), then `linked` to the pull it watches; or `failed`, `stopped`.
-- A live stream's quality switch moves the view to the pull at the new quality (`next_stream_id`)
-- once that has a part, the old one playing on meanwhile; `switch_error` is why the last one
-- failed.
CREATE TABLE stream_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  url TEXT NOT NULL,
  quality TEXT NOT NULL CHECK (quality ~ '^(best|audio|[1-9][0-9]{1,3})$'),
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
  stopped_at TIMESTAMPTZ,
  next_stream_id UUID REFERENCES streams ON DELETE SET NULL,
  switch_error TEXT
);
CREATE INDEX stream_views_stream ON stream_views (stream_id) WHERE stream_id IS NOT NULL;
CREATE INDEX stream_views_user ON stream_views (user_id, created_at);
CREATE INDEX stream_views_next_stream ON stream_views (next_stream_id)
  WHERE next_stream_id IS NOT NULL;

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

-- A pasted link checked before it is watched (docs/streams.md#checking-a-link): what it is
-- (`outcome`, null while its probe runs), the channel it belongs to (`channel`: its key and other
-- keys, its site, name and live link), and for a stream that can be watched, the pull to link
-- (`pending`) and yt-dlp's answer (`replay`), so watching it starts at once without asking the
-- site again. `video_codecs` are the codecs the person's browser decodes, as a stream's request
-- says them. Deleted after an hour.
CREATE TABLE stream_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  url TEXT NOT NULL,
  video_codecs TEXT[] NOT NULL DEFAULT '{}',
  outcome TEXT CHECK (
    outcome IN (
      'live', 'upcoming', 'on_demand', 'offline', 'not_a_stream', 'unsupported', 'failed'
    )
  ),
  title TEXT,
  thumbnail_url TEXT,
  release_at TIMESTAMPTZ,
  channel JSONB,
  pending JSONB,
  replay JSONB,
  error_kind TEXT,
  error_message TEXT,
  stderr_tail TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_at TIMESTAMPTZ
);
CREATE INDEX stream_checks_user ON stream_checks (user_id);
CREATE INDEX stream_checks_created ON stream_checks (created_at);

-- A live channel a person saved (docs/streams.md#channels): who it is on its site
-- (`channel_key`, `twitch:<login>`, `youtube:<channel id>` or `youtube:@<handle>`, `kick:<slug>`,
-- `url:<host and path>`; `aliases` are its other keys), what they call it, and the link that plays
-- it while it is live. Checked every `check_minutes` (null: never in the background, only when they
-- look) at `next_check_at`. `live_state` is the last check's answer; `live_video_id` the broadcast
-- then live, and `notified_video_id` the last one they were told of, so each broadcast is told
-- once. `live_thumbnail_key` is the copy of its live thumbnail its live check keeps in the media
-- store under `.stream-channels/<id>/`, and `live_thumbnail_at` when it was fetched (a new image, a
-- new address for browsers to load). `show_in_library` puts it at the top of its person's Library
-- while it is live, unless they turn that off in its Edit.
CREATE TABLE stream_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  channel_key TEXT NOT NULL CHECK (channel_key <> ''),
  aliases TEXT[] NOT NULL DEFAULT '{}',
  site TEXT NOT NULL CHECK (site <> ''),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  live_url TEXT NOT NULL,
  check_minutes INTEGER CHECK (check_minutes BETWEEN 1 AND 1440),
  notify BOOLEAN NOT NULL DEFAULT true,
  next_check_at TIMESTAMPTZ,
  live_state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (live_state IN ('unknown', 'offline', 'live', 'upcoming')),
  live_video_id TEXT,
  notified_video_id TEXT,
  live_title TEXT,
  live_thumbnail_url TEXT,
  live_since TIMESTAMPTZ,
  release_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
  last_error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  live_thumbnail_key TEXT,
  live_thumbnail_at TIMESTAMPTZ,
  show_in_library BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (user_id, channel_key)
);
CREATE INDEX stream_channels_due ON stream_channels (next_check_at) WHERE next_check_at IS NOT NULL;

-- However a channel's row goes (removed, or its person's account deleted), its folder goes to the
-- trash for the reaper, so a check that died before cleaning up never leaves an image behind.
CREATE FUNCTION trash_stream_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO storage_trash (key) VALUES ('.stream-channels/' || OLD.id || '/')
    ON CONFLICT (key) DO NOTHING;
  RETURN OLD;
END
$$;
CREATE TRIGGER stream_channels_trash BEFORE DELETE ON stream_channels
  FOR EACH ROW EXECUTE FUNCTION trash_stream_channel();

-- Pulls run on a queue of their own, and background live checks on another.
ALTER TABLE jobs DROP CONSTRAINT jobs_queue_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_queue_check CHECK (
  queue IN ('probe', 'download', 'notify', 'playback', 'automation', 'upload', 'export', 'preview',
    'stream', 'live')
);

-- "<channel> is live" in the bell.
ALTER TABLE notices DROP CONSTRAINT notices_kind_check;
ALTER TABLE notices ADD CONSTRAINT notices_kind_check
  CHECK (kind IN ('downloads', 'shares', 'subscriptions', 'groups', 'streams'));

-- A live check a site rate-limited, in Admin › Health.
ALTER TABLE rate_limit_events DROP CONSTRAINT rate_limit_events_source_check;
ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_source_check CHECK (
  source IN ('download', 'link', 'search', 'subscription', 'preview', 'subtitles', 'live_check')
);

-- Skipping Twitch's ads (docs/streams.md "Twitch ads"): Settings › Twitch ads keeps whether a
-- person's Twitch live streams skip ads and the proxy servers (host:port) their playlists go
-- through. NULL is the app's default (skipping, through TTV LOL PRO's proxies), so a later default
-- reaches everyone who never chose.
ALTER TABLE user_preferences
  ADD COLUMN twitch_ads_skip BOOLEAN,
  ADD COLUMN twitch_ads_proxies TEXT[]
    CONSTRAINT user_preferences_twitch_ads_proxies_check
    CHECK (cardinality(twitch_ads_proxies) <= 10);
