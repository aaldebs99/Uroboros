-- 20261201021233_stream_channel_thumbnails.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- A saved stream channel keeps a copy of its live thumbnail (docs/streams.md#channels), fetched by
-- its live check from the site's image host and stored in the media store under
-- `.stream-channels/<id>/`, as a stream's parts are under `.streams/<id>/`: the key of the copy,
-- and when it was fetched (a new image, a new address for browsers to load).
ALTER TABLE stream_channels
  ADD COLUMN live_thumbnail_key TEXT,
  ADD COLUMN live_thumbnail_at TIMESTAMPTZ;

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
