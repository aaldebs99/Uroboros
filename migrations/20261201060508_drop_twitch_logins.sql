-- 20261201060508_drop_twitch_logins.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Twitch's password sign-in is gone (docs/downloads.md#site-logins): yt-dlp posts a saved login to
-- passport.twitch.tv/login before every Twitch extraction, and that endpoint answers 502 to every
-- request, so a saved Twitch login failed every Twitch link its person (or a shared fetch signing
-- in as them) asked for. Twitch is no longer a site to sign in to, and the saved ones go. The
-- release before still offers Twitch and may save one during a rollout: this release ignores a
-- login for a site it doesn't list, so such a row does nothing.
DELETE FROM site_logins WHERE site = 'twitch';
