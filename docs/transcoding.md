# Playback quality and transcoding

If a saved video buffers, open the player's settings and try **Quality › 720p**. If it plays
smoothly, try a higher setting. Choose **Original** to return to the source quality when possible.
Changing playback quality doesn't replace the file in your library or change what **Save** gives you.
To download a different source file, see [Versions](library.md#versions).

This guide covers saved files, including uploads and shared videos. [Streaming a link](streams.md)
works differently: the server reads from the site while you watch.

## Deciding how to play

Open **Stats** in the player's settings to see which path the browser is using. The panel works in
fullscreen too.

| Playback          | What the server is doing                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Direct play**   | Sending the original file. The browser understands its container and codecs.                                                     |
| **Direct stream** | Repackaging the existing video into playable segments without encoding the picture again. The server may convert only the audio. |
| **Transcoding**   | Encoding a compatible H.264 picture on the CPU or GPU, either for this browser or for a quality you selected.                    |

**Original** means the smallest change necessary to play the file, not a guarantee of direct play.
For example, Uroboros doesn't try to play MKV directly. If the browser understands the video inside
an MKV file, the server may only need to repackage it. If the browser initially reports support but
can't play the original, Uroboros tries a playback session from the same position.

**Source** shows the stored codecs, container, dimensions and estimated average bitrate. **Output**
shows what a playback session sends. Compare the buffer and recent segment download time with
**Frames**: a shrinking buffer suggests slow delivery or encoding. Dropped frames with a full buffer
can point to decoding or display problems on the viewing device. **Viewport** compares the displayed
and decoded sizes. The live readings update every second.

### Available qualities

The menu offers sizes up to the smaller of the source's short side and the server's configured
maximum. A portrait video at 1080 × 1920 and a landscape video at 1920 × 1080 both qualify for
1080p. The player labels 2160p and 4320p originals as 4K and 8K. It won't upscale a smaller source.

| Short side        | 2160p   | 1440p   | 1080p  | 720p   | 480p     | 360p     |
| ----------------- | ------- | ------- | ------ | ------ | -------- | -------- |
| Video bitrate cap | 20 Mb/s | 12 Mb/s | 8 Mb/s | 4 Mb/s | 1.5 Mb/s | 0.8 Mb/s |

These are ceilings, not required connection speeds. The encoder estimates a target from the source
bitrate and codec, with a 500 kb/s floor and the quality's cap. The CPU targets CRF 23 under that
cap. Each session serves one quality. It doesn't switch automatically as bandwidth changes.

## Saving without SponsorBlock segments

[Skipping a segment](automation.md#sponsorblock) changes playback, not the original file. If there
are segments your settings skip, **Save** offers **Original file** and **Without sponsors**. Choose
the latter to create a separate copy using your current skip choices. Look under **Downloads ›
Copies to save** for progress. You can request a copy of a video shared with you too.

If a matching copy is ready, the player saves it immediately. Otherwise the server queues the work.
The copy must match the current version, segments and skip settings. If you change those, older
copies remain under Downloads, but the next request can make a new one. A failed copy can be
requested again. If nothing is skipped, the cuts would remove the entire file or the audio format
can't be exported, the server won't make the copy.

The server re-encodes to make accurate cuts between keyframes. Video copies are MP4 with H.264 at
the source dimensions and AAC audio when present. Chapters move to the new timeline. HDR becomes
BT.709. Audio-only copies keep their supported codec and container (MP3, Opus, Vorbis, AAC, FLAC,
ALAC or supported PCM). Cover art depends on the container. The original stays unchanged.

When a copy is ready, you can receive a [notification](push.md#choosing). Removing a copy stops
any work in progress. Copies can also disappear if the associated account, entry or source file is
deleted. A public video link offers only the original file when downloads are enabled; a clip-only
link offers the clip itself.

## Clips

Use **Clip** to select a range, then **Save › This clip** for a file. **Save clip** instead keeps a
[bookmark in your library](library.md#clips). If you intend to send only the excerpt to someone,
read [the two clip sharing options](sharing.md#clips) first.

A clip keeps **everything** between its start and end, including SponsorBlock segments. It must
last at least one second and the source duration must be known. The server rounds to milliseconds
and allows an end up to one second past the duration, trimming it to the actual end. Requesting the
same range on the same version reuses its copy. Changing skip preferences doesn't change that clip.

For example, `POST /api/library/{id}/export` with the following JSON creates a 28-second excerpt:

```json
{ "clip": { "start": 62, "end": 90 } }
```

Without a clip range this endpoint requests a copy with skipped segments removed. Download a ready
copy through `GET /api/exports/{id}/file`. Clip filenames use your saved name for that range when
available, otherwise the video title. Recipients don't inherit your private clip name. Disabling
`UROBOROS_CLIPS_ENABLED` blocks new clips (409) but doesn't cancel existing jobs or remove files.

## Configuration

Set these on the server, not the viewing device. **On a CPU-only server, start with
`UROBOROS_TRANSCODE_MAX_HEIGHT=1080`.** Real-time 4K encoding can be too demanding without a GPU.
If encoding still falls behind, lower the ceiling before raising concurrency. This limit doesn't
prevent direct playback of a larger original.

| Variable                          | Default               | How to choose                                                                                                                     |
| --------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `UROBOROS_TRANSCODE_CONCURRENCY`  | `10`                  | Concurrent playback sessions this replica can run. Set `0` on replicas that should only serve requests and other work.            |
| `UROBOROS_TRANSCODE_HWACCEL`      | `none`                | CPU (`none`), NVIDIA (`nvenc`) or VA-API (`vaapi`) on this replica.                                                               |
| `UROBOROS_TRANSCODE_VAAPI_DEVICE` | `/dev/dri/renderD128` | Render node available to the container.                                                                                           |
| `UROBOROS_TRANSCODE_MAX_HEIGHT`   | `2160`                | A short-side size from the quality table. Keep it identical on every replica because the replica serving the page plans playback. |
| `UROBOROS_GENERATE_PREVIEWS`      | `true`                | Generate hover and scrub previews. Turning it off also limits new [picture search](smart-search.md) coverage.                     |

Keep at least one replica able to run sessions if you need conversions, exports or previews.
A paused player with its tab open can hold a session slot even when encoding has paused. Replicas
that run sessions also make [hover previews](library.md#hover-previews) and exports, one of each at
a time. The preview job makes timeline images on the CPU. Until a hover preview is ready, a browser
that can't play the source may need a temporary 480p session.

## CPU or GPU

Setting the encoder name alone doesn't expose hardware to a container. See the host setup in
[`.env.example`](../.env.example). Add the appropriate overlay **alongside your existing Compose
files**, including any database overlay you already use.

**NVIDIA:** Install the driver and NVIDIA Container Toolkit on the host. Generate its CDI spec with
`sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml`. Add `compose/gpu/nvidia.yaml` to your
Compose files. This exposes the device and selects `nvenc`.

**VA-API:** Check `ls /dev/dri/`, set `UROBOROS_RENDER_GID` to the host group ID from
`getent group render | cut -d: -f3`, and add `compose/gpu/vaapi.yaml`. If necessary, change the
render node. The documented setup targets AMD; Intel hasn't been verified.

After restarting, check the replica log for the GPU test. Then choose a lower quality on a video
and inspect **Stats**. Direct playback won't exercise the encoder. The playback worker uses
jellyfin-ffmpeg; the download worker uses a separate ffmpeg build.

A failed startup encode falls back to the CPU on that replica. For an individual source, Uroboros
first tries GPU decoding and encoding, then CPU decoding with GPU encoding, then software encoding.
It remembers failed paths by codec and pixel format only if a later path works. A failure after
output begins retries twice at the next missing segment. If even software encoding fails, check the
source and the ffmpeg error rather than assuming the GPU is broken.

## Sessions

For API clients, the library or public item supplies `playbackUrl`, available `qualities` and codec
information. POST `quality`, `start`, `copyVideo` and `copyAudio` to that URL. The last two describe
what the browser can decode from fragmented MP4. Compatible H.264, HEVC, VP9 or AV1 video can be
copied at Original quality. Unsupported audio becomes stereo AAC at 160 kb/s. An audio-only file
uses an audio session.

Session routes are relative to `{playbackUrl}/sessions/{sid}`:

| Request                              | Result                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `GET` or `DELETE` on the session     | Check state and keep it alive, or stop it. States are `queued`, `starting`, `running`, `stopped` and `failed`. |
| `GET /master.m3u8`                   | HLS playlist with a single variant, codec information and dimensions.                                          |
| `GET /index.m3u8`                    | Complete timeline from the first request. Seeking doesn't require converting the whole file first.             |
| `GET /init.mp4` and `GET /seg-N.m4s` | Initialization data and individual media segments.                                                             |

The player uses native HLS on Safari and hls.js where appropriate elsewhere. It checks in every
20 seconds. Lost or failed sessions can restart at the current position, at most once every 30
seconds automatically. Switching quality replaces this player's session, not other people's.

Each request checks access again. Public links allow up to three concurrent sessions per code
(429 when full). An idle session normally expires after two minutes. A signed-in viewer's new
session waiting for capacity can reclaim one of their own after 75 seconds of inactivity. This
shorter timeout doesn't apply to public links.

## How a segment gets made

Any replica can serve requests. One [playback job](jobs.md#the-job-queue) reads the source in place
from the filesystem or a six-hour S3 URL. It starts near the viewer's position and writes fragmented
MP4 under `.transcodes/<id>/`. Encodes use six-second boundaries. Repackaged video cuts on a
keyframe at or after each boundary. A final fragment shorter than a second joins the previous one.
The original timeline keeps subtitles, chapters and progress aligned.

The serving replica asks for missing segments over `uroboros_playback`, checking again every two
seconds. After 45 seconds it returns 503 so the player can retry. A distant seek restarts the worker
after a short pause to let scrubbing settle. The worker pauses 20 segments ahead and resumes within
ten. It checks its lease before publishing so an old run can't overwrite a replacement's files.

Every minute the leader restores missing jobs for active viewers and cleans up abandoned sessions.
Ended session records expire after an hour. Session folders are temporary; exports under
`.exports/<id>.<format>` have a separate lifetime.

## Not yet

Playback doesn't burn subtitles into the picture or permanently convert your saved file to another
[format profile](downloads.md#format-profiles). To keep a different source format, request a download
with that profile.

[All guides](README.md)
