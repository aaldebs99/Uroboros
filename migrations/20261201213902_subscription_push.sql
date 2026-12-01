-- 20261201213902_subscription_push.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Push from YouTube is a way to check, beside every N minutes, a cron and manually
-- (docs/automation.md#checks): a subscription checking by WebSub push has `push` set, its
-- `interval_minutes` the backup check the person picked. Polling reads YouTube's feed first and
-- lists the channel with yt-dlp only when it must: `listed_at` is when the last full listing ran,
-- null when one is wanted (never yet, a push, Check now). The per-subscription `watch` and the
-- 15-minute `feed_looked_at` this replaces were never released, so the release before reads
-- neither these nor those.
ALTER TABLE subscriptions
  DROP COLUMN watch,
  DROP COLUMN feed_looked_at,
  ADD COLUMN push BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN listed_at TIMESTAMPTZ;
