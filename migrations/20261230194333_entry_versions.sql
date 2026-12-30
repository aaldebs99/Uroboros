-- 20261230194333_entry_versions.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- Versions (docs/library.md "Versions"): a library entry plays one rendition, `rendition_id`, its
-- current version; a refetch stores another copy (a rendition under a revision of its own,
-- `<revision>~v-<time>`) and the entry keeps the ones it played before here, to switch back to.
-- RESTRICT: a kept version's file is never deleted under it (the reaper of the release before this
-- one doesn't know this table, and its delete fails instead).
CREATE TABLE entry_versions (
  entry_id UUID NOT NULL REFERENCES library_entries ON DELETE CASCADE,
  rendition_id UUID NOT NULL REFERENCES renditions ON DELETE RESTRICT,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_id, rendition_id)
);
CREATE INDEX entry_versions_rendition ON entry_versions (rendition_id);

-- The video's title when this copy was fetched: versions are told apart by it and their date.
ALTER TABLE renditions ADD COLUMN title TEXT;

-- A refetch's download makes a new version of this entry, rather than an entry of its own; an
-- automatic refetch's (docs/automation.md) replaces this rendition for everyone whose entry plays
-- it. No foreign keys: either may be gone by the time the fetch settles.
ALTER TABLE downloads
  ADD COLUMN version_for_entry_id UUID,
  ADD COLUMN upgrade_of_rendition_id UUID;
CREATE INDEX downloads_version_for ON downloads (version_for_entry_id)
  WHERE version_for_entry_id IS NOT NULL;
CREATE INDEX downloads_upgrade_of ON downloads (upgrade_of_rendition_id)
  WHERE upgrade_of_rendition_id IS NOT NULL;
