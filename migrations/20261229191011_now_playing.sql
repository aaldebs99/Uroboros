-- 20261229191011_now_playing.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- What a person is playing (docs/library.md "Mini player"), so their other devices offer to go on
-- with it: the last playback to start, one row each. `id` is that start's claim, new each time, so a
-- late report from a device that no longer holds it changes nothing. It is a library entry, or a
-- stream by its link: the view a stream was watched through is gone soon after its page is.
CREATE TABLE now_playing (
  user_id UUID PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  -- The browser that plays it, by an id that browser made up.
  device_id TEXT NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 64),
  entry_id UUID REFERENCES library_entries ON DELETE CASCADE,
  stream_url TEXT,
  stream_mode TEXT CHECK (stream_mode IN ('live', 'on_demand')),
  stream_title TEXT,
  stream_thumbnail_url TEXT,
  position_s DOUBLE PRECISION NOT NULL CHECK (position_s >= 0),
  duration_s DOUBLE PRECISION CHECK (duration_s > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((entry_id IS NULL) <> (stream_url IS NULL)),
  CHECK ((stream_url IS NULL) = (stream_mode IS NULL))
);
CREATE INDEX now_playing_entry ON now_playing (entry_id) WHERE entry_id IS NOT NULL;

-- Settings › Preferences: whether the mini player is on; null is the default (it is).
ALTER TABLE user_preferences ADD COLUMN mini_player BOOLEAN;
