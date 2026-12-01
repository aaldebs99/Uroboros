-- 20261201024515_twitch_ads.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Skipping Twitch's ads (docs/streams.md "Twitch ads"): Settings › Twitch ads keeps whether a
-- person's Twitch live streams skip ads and the proxy servers (host:port) their playlists go
-- through. NULL is the app's default (skipping, through TTV LOL PRO's proxies), so a later default
-- reaches everyone who never chose.
ALTER TABLE user_preferences
  ADD COLUMN twitch_ads_skip BOOLEAN,
  ADD COLUMN twitch_ads_proxies TEXT[]
    CONSTRAINT user_preferences_twitch_ads_proxies_check
    CHECK (cardinality(twitch_ads_proxies) <= 10);

-- An ad-free Twitch live pull (its key ends in |noads): the proxies of the person who started it,
-- which everyone joining it uses. NULL for every other pull.
ALTER TABLE streams
  ADD COLUMN ad_relay_proxies TEXT[]
    CONSTRAINT streams_ad_relay_proxies_check
    CHECK (cardinality(ad_relay_proxies) <= 10);
