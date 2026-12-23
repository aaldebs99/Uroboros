-- 20261223200624_scrub_previews.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- A video's scrub previews (docs/library.md "Scrub previews"): stills of its hover preview, tiled
-- 5 by 5 into JPEG grids stored at `.previews/<media id>/scrub-<n>.jpg`, made by the `preview` job
-- once the hover preview exists. A row says they are made and how to index them: a still every
-- `every_seconds`, `frames` of them, each `width` by `height`, in `sheets` grids of `bytes` in all.
-- No foreign key to media: the release before deletes media rows without knowing these, and a
-- cascade would lose the grids' keys with them; the reaper trashes the grids of a row whose media is
-- gone instead. The release before never reads it.
CREATE TABLE scrub_previews (
  media_id UUID PRIMARY KEY,
  every_seconds INTEGER NOT NULL CHECK (every_seconds > 0),
  frames INTEGER NOT NULL CHECK (frames > 0),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  sheets INTEGER NOT NULL CHECK (sheets > 0),
  bytes BIGINT NOT NULL CHECK (bytes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- When making a media's scrub previews failed for good, so the backfill leaves it be (its hover
-- preview stands). The release before never reads it.
ALTER TABLE media ADD COLUMN scrub_failed_at TIMESTAMPTZ;
