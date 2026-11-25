-- 20261125230029_stream_period_wanted.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- The start a video on demand's period answers (docs/streams.md): the second its first run asked
-- for (0 for a stream's start, a jump's spot), null for a run that went on after a break. The
-- period's start_s is the keyframe before it, so this is what tells a pull starting, or a run
-- that broke, whether a jump asked for since is still to be made. Only this release reads it.
ALTER TABLE stream_periods ADD COLUMN wanted_s DOUBLE PRECISION;
