-- 20261205035234_trash_replaced_keys.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- A stored file whose row comes to point at another goes to the trash, where the reaper deletes it
-- unless some row still uses it (docs/automation.md "The reaper"). Above all: an earlier release
-- named a filesystem library's files from each video's details, and a video fetched again now
-- stores its thumbnail, .info.json and subtitles under the fixed keys (docs/downloads.md
-- "Storage"), which would leave the old files behind. Only a key replaced by another is trashed:
-- one kept, or cleared, is left as it was, so a fixed key never waits in the trash for a later
-- fetch to write it again (its pending delete would take the new file).
CREATE FUNCTION trash_replaced_media_keys() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.thumbnail_key IS NOT NULL AND NEW.thumbnail_key IS NOT NULL
    AND NEW.thumbnail_key <> OLD.thumbnail_key THEN
    INSERT INTO storage_trash (key) VALUES (OLD.thumbnail_key) ON CONFLICT (key) DO NOTHING;
  END IF;
  IF OLD.info_key IS NOT NULL AND NEW.info_key IS NOT NULL AND NEW.info_key <> OLD.info_key THEN
    INSERT INTO storage_trash (key) VALUES (OLD.info_key) ON CONFLICT (key) DO NOTHING;
  END IF;
  IF OLD.preview_key IS NOT NULL AND NEW.preview_key IS NOT NULL
    AND NEW.preview_key <> OLD.preview_key THEN
    INSERT INTO storage_trash (key) VALUES (OLD.preview_key) ON CONFLICT (key) DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER media_trash_replaced_keys
  AFTER UPDATE OF thumbnail_key, info_key, preview_key ON media
  FOR EACH ROW EXECUTE FUNCTION trash_replaced_media_keys();

CREATE FUNCTION trash_replaced_subtitle_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.storage_key <> OLD.storage_key THEN
    INSERT INTO storage_trash (key) VALUES (OLD.storage_key) ON CONFLICT (key) DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER subtitles_trash_replaced_key
  AFTER UPDATE OF storage_key ON subtitles
  FOR EACH ROW EXECUTE FUNCTION trash_replaced_subtitle_key();
