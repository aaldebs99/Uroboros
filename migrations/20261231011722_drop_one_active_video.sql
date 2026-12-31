-- 20261231011722_drop_one_active_video.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- Not yet: queueDownload of the release before fails on this index, and everything it queues in the
-- same transaction with it, when the person has the video under way with their cookies. This release
-- keeps to one at a time by itself (downloads/oneAtATime.ts), and its queueDownload skips the video
-- instead; so the index can come back once every release still running does.
DROP INDEX downloads_one_active_video;
