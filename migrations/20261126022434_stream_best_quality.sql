-- 20261126022434_stream_best_quality.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- A stream's quality may be 'best' (docs/streams.md): the best H.264 the source has, whatever its
-- height, and the new default. Widening the checks keeps every row valid and the previous release
-- (which never writes 'best') working.
ALTER TABLE streams
  DROP CONSTRAINT streams_quality_check,
  ADD CONSTRAINT streams_quality_check CHECK (quality IN ('best', '1080', '720', '480', 'audio'));

ALTER TABLE stream_views
  DROP CONSTRAINT stream_views_quality_check,
  ADD CONSTRAINT stream_views_quality_check
    CHECK (quality IN ('best', '1080', '720', '480', 'audio'));
