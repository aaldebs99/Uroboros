-- 20261209232728_profile_subtitles.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- A profile says which subtitles its downloads fetch (docs/library.md "Subtitles and chapters"):
-- none, or the video's own subtitles in each language (a code that takes its variants too), else
-- the captions of what is spoken in it when automatic captions are on. They replace the server's
-- UROBOROS_SUBTITLE_LANGS and UROBOROS_AUTO_SUBTITLES, whose defaults they keep: English, with
-- automatic captions. The release before never reads them, and inserts get the defaults.
ALTER TABLE format_profiles
  ADD COLUMN subtitles_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN subtitle_langs TEXT[] NOT NULL DEFAULT '{en}'
    CHECK (cardinality(subtitle_langs) BETWEEN 1 AND 16),
  ADD COLUMN auto_captions BOOLEAN NOT NULL DEFAULT true;
