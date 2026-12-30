-- 20261230201746_choose_notifications.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- Each kind of notice (the contract's NOTICE_TOPICS) on its own (docs/push.md#choosing): the kinds
-- a person turned off in the list under the bell, and those they turned off on their devices. No
-- row still means everything is on.
--
-- The three old switches only stopped pushes, so each becomes the kinds it covered in `push_off`.
-- They stay, and are written still, for the release before (a rollback, or its replicas serving
-- while this one starts); a later release drops them.
ALTER TABLE notification_prefs
  ADD COLUMN bell_off TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN push_off TEXT[] NOT NULL DEFAULT '{}';

UPDATE notification_prefs SET push_off =
  CASE WHEN downloads THEN '{}'::TEXT[]
    ELSE '{finished,failed,copies,large_downloads,recordings}'::TEXT[] END
  || CASE WHEN shares THEN '{}'::TEXT[] ELSE '{shares}'::TEXT[] END
  || CASE WHEN groups THEN '{}'::TEXT[] ELSE '{groups}'::TEXT[] END;
