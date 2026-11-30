-- 20261130223704_stream_quality_switch.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- A stream's quality switches while it plays (docs/streams.md "Switching quality"): no quality is
-- picked before a stream starts (it starts at the best available), and the player's Quality menu
-- lists the heights the source offers. A quality is 'best', 'audio' or a height (its shorter side).
-- No release has any stream table yet (they came after 0.1.9), so dropping the quality a check and
-- a saved channel kept breaks no running replica.
ALTER TABLE streams
  DROP CONSTRAINT streams_quality_check,
  ADD CONSTRAINT streams_quality_check CHECK (quality ~ '^(best|audio|[1-9][0-9]{1,3})$');

ALTER TABLE stream_views
  DROP CONSTRAINT stream_views_quality_check,
  ADD CONSTRAINT stream_views_quality_check CHECK (quality ~ '^(best|audio|[1-9][0-9]{1,3})$');

-- What the source offers, from the probe's formats (without their signed URLs): each height's
-- variant in each codec a stream copies, and whether it has audio alone.
ALTER TABLE streams ADD COLUMN offers JSONB NOT NULL DEFAULT '{"video": [], "audio": false}';

-- A live stream's switch: the pull at the new quality the view moves to once it has a part, the
-- old one playing on meanwhile; and why the last one failed.
ALTER TABLE stream_views
  ADD COLUMN next_stream_id UUID REFERENCES streams ON DELETE SET NULL,
  ADD COLUMN switch_error TEXT;
CREATE INDEX stream_views_next_stream ON stream_views (next_stream_id)
  WHERE next_stream_id IS NOT NULL;

ALTER TABLE stream_checks DROP COLUMN quality;
ALTER TABLE stream_channels DROP COLUMN quality;
