-- 20261209062847_live_downloads.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Live links (docs/downloads.md "Live links"). A pasted live link that can't be fetched from its
-- start (no VOD or rewind of it yet, as on Kick) waits for its broadcast to end: `waiting`, dated
-- by `live_since` (when the broadcast began, to know its VOD by), its probe job looking again every
-- few minutes. A recording that failed for good while its broadcast was still on holds its
-- downloads, queued and undispatched, until the broadcast ends (`end_wait_since`); then they fetch
-- its VOD. The release before writes neither, and would dispatch a held download, whose fetch then
-- runs as before.
ALTER TABLE download_requests DROP CONSTRAINT download_requests_state_check;
ALTER TABLE download_requests ADD CONSTRAINT download_requests_state_check
  CHECK (state IN ('probing', 'choosing', 'queued', 'failed', 'waiting'));
ALTER TABLE download_requests ADD COLUMN live_since TIMESTAMPTZ;
ALTER TABLE downloads ADD COLUMN end_wait_since TIMESTAMPTZ;
