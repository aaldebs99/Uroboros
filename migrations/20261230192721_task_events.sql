-- 20261230192721_task_events.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Admin › Health's Events (docs/health.md "Events"): every run of the server's automated tasks, kept
-- a week (the leader's sweeper drops older rows). `summary` says what the run did; `detail` is a
-- failure's message, redacted. A run for someone's subscription or saved stream channel names them,
-- and `subject` keeps that subscription's or channel's name as it was, for after it is deleted.
CREATE TABLE task_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  task TEXT NOT NULL CHECK (
    task IN (
      'subscription_check', 'channel_check', 'sponsorblock_recheck', 'auto_refetch',
      'storage_cleanup', 'retention', 'websub'
    )
  ),
  outcome TEXT NOT NULL CHECK (outcome IN ('did_something', 'nothing', 'failed')),
  summary TEXT NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 500),
  detail TEXT CHECK (char_length(detail) <= 1000),
  duration_ms INTEGER CHECK (duration_ms >= 0),
  user_id UUID REFERENCES users ON DELETE SET NULL,
  subject TEXT,
  subscription_id UUID REFERENCES subscriptions ON DELETE SET NULL,
  channel_id UUID REFERENCES stream_channels ON DELETE SET NULL,
  media_id UUID REFERENCES media ON DELETE SET NULL
);
CREATE INDEX task_events_at ON task_events (at DESC, id DESC);
CREATE INDEX task_events_task_at ON task_events (task, at DESC, id DESC);
CREATE INDEX task_events_outcome_at ON task_events (outcome, at DESC, id DESC);
-- The deletes that set these to NULL look the rows up by them.
CREATE INDEX task_events_user ON task_events (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX task_events_subscription ON task_events (subscription_id) WHERE subscription_id IS NOT NULL;
CREATE INDEX task_events_channel ON task_events (channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX task_events_media ON task_events (media_id) WHERE media_id IS NOT NULL;
