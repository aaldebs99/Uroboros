-- 20261226064201_sponsorblock_labels.sql
-- Forward-only: never edit this file once it has been applied anywhere.

-- SponsorBlock's whole-video label of a YouTube file (docs/automation.md#sponsorblock): the video
-- as a whole is a sponsor's, exclusive access to something, or self-promotion, asked of SponsorBlock
-- with its segments and kept beside them, the same for everyone who has the file. Null when it has
-- none. The release before neither reads nor writes it.
ALTER TABLE renditions
  ADD COLUMN sponsor_label TEXT
    CHECK (sponsor_label IN ('sponsor', 'exclusive_access', 'selfpromo'));
