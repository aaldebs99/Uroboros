-- 20261128232437_saved_clips.sql
-- Forward-only: never edit this file once it has been applied anywhere.



-- Saved clips (docs/sharing.md#clips): a range of a video in the person's own library, kept to
-- open again from Library › Clips. A bookmark, not a file: opening one plays the video at the
-- range. Saved only when the person saves it or shares it; `name` is the clip's own, null showing
-- the video's title, and never the video's details. Removing the video removes its clips.
CREATE TABLE saved_clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users ON DELETE CASCADE,
  entry_id UUID NOT NULL,
  clip_start DOUBLE PRECISION NOT NULL,
  clip_end DOUBLE PRECISION NOT NULL,
  name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (entry_id, user_id) REFERENCES library_entries (id, user_id) ON DELETE CASCADE,
  UNIQUE (user_id, entry_id, clip_start, clip_end),
  CHECK (clip_start >= 0 AND clip_end > clip_start),
  CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 200)
);
CREATE INDEX saved_clips_user_idx ON saved_clips (user_id, created_at DESC);
CREATE INDEX saved_clips_entry_idx ON saved_clips (entry_id);

-- A clip already shared on its own was shared by hand, so it is saved: once per range, however
-- many ways it is shared.
INSERT INTO saved_clips (user_id, entry_id, clip_start, clip_end)
SELECT DISTINCT s.owner_id, s.entry_id, x.clip_start, x.clip_end
FROM clip_shares s
JOIN exports x ON x.id = s.export_id
WHERE x.clip_start IS NOT NULL AND x.clip_end IS NOT NULL
ON CONFLICT DO NOTHING;
