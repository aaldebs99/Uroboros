-- 20261201205823_websub_topics.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- WebSub push from YouTube (docs/automation.md#watching-for-new-videos): Google's hub tells
-- Uroboros of a channel's new video, at a callback on UROBOROS_PUBLIC_BASE_URL. One hub
-- subscription per channel serves everyone whose subscription to it watches by push. `token` is
-- the callback's path segment and `secret` the key the hub signs each notification with; both are
-- random. `callback` is the URL registered (a new public URL subscribes again), `wanted` whether
-- the channel is still wanted, `lease_until` when the hub's subscription ends, as its verification
-- said (null until the hub has verified one). The release before has no push and never reads it.
CREATE TABLE websub_topics (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id   TEXT NOT NULL UNIQUE CHECK (channel_id ~ '^UC[A-Za-z0-9_-]{22}$'),
  token        TEXT NOT NULL UNIQUE,
  secret       TEXT NOT NULL,
  callback     TEXT NOT NULL,
  wanted       TEXT NOT NULL DEFAULT 'subscribe' CHECK (wanted IN ('subscribe', 'unsubscribe')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_until  TIMESTAMPTZ,
  notified_at  TIMESTAMPTZ,
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
