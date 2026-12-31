-- 20261230234314_site_cookies.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- A person's own cookies for one site (docs/downloads.md "Cookies"), keyed by its registered name
-- ("youtube.com"). Sealed with UROBOROS_SECRETS_KEY as site_logins' passwords are (AES-256-GCM;
-- the additional data names the user and the site), they never leave the server: a job opens them
-- into a private file for one yt-dlp run, each time only because the person said yes to it.
CREATE TABLE site_cookies (
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  site TEXT NOT NULL CHECK (site ~ '^[a-z0-9_][a-z0-9._-]{0,252}$'),
  cookies_sealed BYTEA NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- When a run last had them; null while none has.
  last_used_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, site)
);

-- cookies_ok_at: its owner said yes to their cookies, for this download (or this link's look-up and,
-- for a playlist, its list) and nothing else. cookies_offered_at: the toast that asks them is open,
-- on all their devices (docs/push.md#asking); null once they answer or dismiss it. The release
-- before neither reads nor writes any of these, so it runs everything without cookies.
ALTER TABLE downloads
  ADD COLUMN cookies_ok_at TIMESTAMPTZ,
  ADD COLUMN cookies_offered_at TIMESTAMPTZ;
ALTER TABLE download_requests
  ADD COLUMN cookies_ok_at TIMESTAMPTZ,
  ADD COLUMN cookies_offered_at TIMESTAMPTZ;
CREATE INDEX downloads_cookies_offered_idx ON downloads (user_id)
  WHERE cookies_offered_at IS NOT NULL;
CREATE INDEX download_requests_cookies_offered_idx ON download_requests (user_id)
  WHERE cookies_offered_at IS NOT NULL;
