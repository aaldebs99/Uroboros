-- 20261230202359_rendition_sources.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- What a copy was fetched from (docs/library.md "Versions"): each source format yt-dlp chose, by id,
-- with what tells its file apart: its exact size, YouTube's last-modified time, and a single-file
-- format's ETag and Last-Modified from the site's server. A refetch fetches only when the site would
-- hand over something else now. NULL for a copy fetched before this, or an upload.
ALTER TABLE renditions ADD COLUMN source_formats JSONB;
