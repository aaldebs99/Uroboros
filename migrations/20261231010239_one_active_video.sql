-- 20261231010239_one_active_video.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- One active download per person and video, whether it goes with their cookies or without
-- (docs/downloads.md "Cookies"). Those are two fetches, so two keys: a person's own is everyone's
-- and `~mine-<their id>` (downloads/ownCopy.ts), which downloads_one_active takes for another video.
-- Both would run, and leave the video in their library twice. The release before writes no such
-- keys, so to it this is the index it already has; only while a download with cookies is under way
-- does it refuse the same video as already being downloaded, as this release does.
CREATE UNIQUE INDEX downloads_one_active_video
  ON downloads (user_id, regexp_replace(fetch_key, '~mine-[0-9a-f-]{36}$', ''))
  WHERE state IN ('queued', 'running');
