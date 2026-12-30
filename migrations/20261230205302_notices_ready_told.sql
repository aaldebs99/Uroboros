-- 20261230205302_notices_ready_told.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- How many of a pasted link's videos were ready when its person was last told of it
-- (docs/push.md#choosing). A retry that fails again has nothing new to say to someone who turned
-- failures off, who hears only what is ready. The release before neither reads nor writes it.
ALTER TABLE download_requests ADD COLUMN ready_told INTEGER NOT NULL DEFAULT 0;
