-- 20261130193406_stream_channels.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- Stream channels (docs/streams.md#channels): a link checked before it is watched, and the live
-- channels a person saves, checked in the background so they hear when one goes live. The
-- previous release reads none of these tables, adds no job to the `live` queue, and files no
-- notice of kind `streams`. Rolling back past this release leaves any such notices in the bell
-- that the older app can't read: `DELETE FROM notices WHERE kind = 'streams'` clears them.

-- A pasted link checked before it is watched: what it is (`outcome`, null while its probe runs),
-- the channel it belongs to (`channel`: its key and other keys, its site, name and live link),
-- and for a stream that can be watched, the pull to link (`pending`) and yt-dlp's answer
-- (`replay`), so watching it starts at once without asking the site again. `video_codecs` are the
-- codecs the person's browser decodes, as a stream's request says them. Deleted after an hour.
CREATE TABLE stream_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  url TEXT NOT NULL,
  quality TEXT NOT NULL CHECK (quality IN ('best', '1080', '720', '480', 'audio')),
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

-- A live channel a person saved: who it is on its site (`channel_key`, `twitch:<login>`,
-- `youtube:<channel id>` or `youtube:@<handle>`, `kick:<slug>`, `url:<host and path>`; `aliases`
-- are its other keys), what they call it, and the link that plays it while it is live. Checked
-- every `check_minutes` (null: never in the background, only when they ask) at `next_check_at`.
-- `live_state` is the last check's answer; `live_video_id` the broadcast then live, and
-- `notified_video_id` the last one they were told of, so each broadcast is told once.
CREATE TABLE stream_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  channel_key TEXT NOT NULL CHECK (channel_key <> ''),
  aliases TEXT[] NOT NULL DEFAULT '{}',
  site TEXT NOT NULL CHECK (site <> ''),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  live_url TEXT NOT NULL,
  quality TEXT NOT NULL DEFAULT 'best' CHECK (quality IN ('best', '1080', '720', '480', 'audio')),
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
  UNIQUE (user_id, channel_key)
);
CREATE INDEX stream_channels_due ON stream_channels (next_check_at) WHERE next_check_at IS NOT NULL;

-- Background live checks run on a queue of their own.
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
