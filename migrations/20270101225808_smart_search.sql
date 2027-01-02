-- Smart search (docs/smart-search.md): which videos' stills have been read, by which model. The
-- vectors themselves are in picture_vectors, which needs the `vector` extension and so is made by
-- the server where there is one (src/smartSearch/vectors.ts), never here.
CREATE TABLE picture_readings (
  media_id UUID PRIMARY KEY REFERENCES media (id) ON DELETE CASCADE,
  -- The model that read them: another one reads them again.
  model TEXT NOT NULL,
  stills INTEGER NOT NULL CHECK (stills >= 0),
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Set when they could not be read after every attempt: tried again a day later.
  failed_at TIMESTAMPTZ
);

-- Reading stills, and fetching the model, run on a queue of their own.
ALTER TABLE jobs DROP CONSTRAINT jobs_queue_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_queue_check CHECK (
  queue IN ('probe', 'download', 'notify', 'playback', 'automation', 'upload', 'export', 'preview',
    'stream', 'live', 'pictures')
);
