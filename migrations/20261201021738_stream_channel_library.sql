-- 20261201021738_stream_channel_library.sql
-- Forward-only: never edit this file once it has been applied anywhere.


-- A saved stream channel shows at the top of its person's Library while it is live
-- (docs/streams.md#channels), unless they turn that off in its Edit: on for every channel, those
-- saved already among them.
ALTER TABLE stream_channels ADD COLUMN show_in_library BOOLEAN NOT NULL DEFAULT true;
