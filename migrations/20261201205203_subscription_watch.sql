-- 20261201205203_subscription_watch.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- A subscription to a YouTube channel or playlist also watches for new videos between its
-- scheduled checks (docs/automation.md#watching-for-new-videos): through YouTube's public feed,
-- looked at every 15 minutes, or through WebSub push from Google's hub. `watch` is the person's
-- pick, every subscription starting on the feed; `feed_looked_at` is when the feed was last looked
-- at. A look or a push only queues an ordinary check, so the release before, which reads neither,
-- runs on this schema unchanged.
ALTER TABLE subscriptions
  ADD COLUMN watch TEXT NOT NULL DEFAULT 'feed' CHECK (watch IN ('feed', 'push')),
  ADD COLUMN feed_looked_at TIMESTAMPTZ;

-- A push names the channel it is about: the subscriptions following it are found by source.
CREATE INDEX subscriptions_source ON subscriptions (source_id);
