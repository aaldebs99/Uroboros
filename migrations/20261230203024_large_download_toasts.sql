-- 20261230203024_large_download_toasts.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- The toast that asks a person about a download held for its size (docs/downloads.md "Large
-- downloads"), the same on all their devices: it shows while the download is held, unless they
-- dismissed it since (`size_toast_dismissed_at`; a later hold asks anew) or turned those toasts off
-- (`toast_off`, beside the bell's and the devices' choices; docs/push.md#choosing). The release
-- before neither reads nor writes either.
ALTER TABLE downloads ADD COLUMN size_toast_dismissed_at TIMESTAMPTZ;
ALTER TABLE notification_prefs ADD COLUMN toast_off TEXT[] NOT NULL DEFAULT '{}';
