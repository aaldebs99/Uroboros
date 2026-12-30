# Transcoding: playback sessions

Every downloaded video should play in any browser. Most downloads are VP9 or AV1 with Opus in WebM
or MKV. Chrome and Firefox play the WebM ones, Safari and iOS often can't, and no browser plays MKV
reliably. Uroboros works as Jellyfin does:

- It plays the file as it is when the browser can (**direct play**).
- Otherwise, or when the viewer picks a lower quality, it runs a **playback session**. A session
  remuxes the file (**direct stream**) or transcodes it to H.264 on the fly. It works on the CPU or
  a GPU, from wherever the viewer is, and can seek anywhere.

The library is in [library.md](library.md), public links in [sharing.md](sharing.md), and
storage and the reaper in [downloads.md](downloads.md) and [automation.md](automation.md).

## Deciding how to play

When a video is downloaded, the fetch consumer records each stream's exact RFC 6381 codec string
on the rendition. It uses ffprobe's own `mime_codec_string` where there is one, and works the
string out from profile, level and bit depth otherwise (`src/transcode/codecs.ts`).
`GET /api/library/{id}` (and a public link's item) carries:

- those strings (`videoCodecs`, `audioCodecs`) with the `container`;
- the size;
- the rungs the video offers (`qualities`);
- `playbackUrl`.

The watch page (`apps/web/src/library/playable.ts`) asks the browser about the file itself with
`canPlayType`. `maybe` or `probably` plays the original, and MKV never does. If the original fails
to play anyway, the player reports the error, and the page starts a session from where playback
stopped, transcoding the video.

The player's settings menu has a **Quality** submenu:

- **Original**: direct play, or the smallest change that plays. It names the video's size by its
  short side, as the rungs go: "Original (1080p)", with 2160 and 4320 called "4K" and "8K"
  (`library/quality.ts`), or just "Original" while the size isn't known.
- **2160p, 1440p, 1080p, 720p, 480p and 360p**, up to the video's short side and the server's
  tallest encode (`UROBOROS_TRANSCODE_MAX_HEIGHT`, 2160 by default), so a vertical video gets the
  same rungs. Each rung has a bitrate cap: 20, 12, 8, 4, 1.5 and 0.8 Mb/s.

Picking a rung starts a session at the current position. Picking Original goes back. The menu takes
the place of the skin's own, which lists only an HLS stream's renditions, through a slot that
`patches/@videojs__react.patch` adds (`SettingsMenuSlot`).

The settings menu's **Stats** row turns on a panel over the picture, in fullscreen too
(`PlaybackStats`, its words in `playbackStats.ts`). It says:

- **Playback**: how it plays. "Direct play"; "Direct stream", with "· converting the audio" when
  only the audio is converted; or "Transcoding to 720p · NVIDIA GPU", with the reason when it is
  not your pick ("this browser can't play VP9").
- **Source**: the file's codecs, container, size, and bitrate (its size over its length).
- **Output**, for a session: the encode's size and target bitrate (the session's `bitrate`), or
  the video copied.
- **Viewport, Frames, Buffer**, read off the player every second: its size on screen and the
  picture it decodes, the frames dropped of those shown, and the seconds buffered ahead.
- **Network**, for a session: the newest segment's size and download time, from the browser's
  Resource Timing.

## Sessions

The page plays a session's HLS through hls.js (`@videojs/hlsjs-video`, Video.js's media for it),
or natively on Safari and iPhones (`hasNativeHls`; Chrome and Android claim HLS too, but go through
MSE, Chrome's own player falling short). Previews and streams ([streams.md](streams.md)) do the same.
Not through Video.js's own engine: it gives up on its only origin for five minutes after one failed
request (a server restarting answers 502 for a few seconds), and waits at the smallest hole in what
it buffered. hls.js retries and jumps small holes, and waits for a segment not made yet about 50 s
(10 s to its first byte, four times), past the 45 s the server holds it, then retries the 503 with
backoff.

`POST {playbackUrl}` takes `{quality, start, copyVideo, copyAudio}`. The page sets `copyVideo` and
`copyAudio` by asking whether this browser decodes the file's codecs from fragmented MP4: MSE's
`isTypeSupported`, or `canPlayType` where it plays HLS natively. The server plans the session from
the stored rendition (`src/transcode/sessionPlan.ts`):

- **remux** when the quality is Original, the browser decodes the video, and fragmented MP4 carries
  it (H.264, HEVC, VP9 or AV1). The video is copied (an MKV becomes fMP4 untouched), and so is the
  audio when the browser plays it; otherwise the audio becomes AAC stereo 160 kb/s.
- **encode** otherwise: H.264 High at the rung, or at the source's own size for Original, both no
  taller than `UROBOROS_TRANSCODE_MAX_HEIGHT`, with the H.264 level that carries that size at 60
  fps (the same level goes into the playlist's CODECS). The bitrate follows the source: its video
  bitrate (the file's size over its length, less 160 kb/s of audio) times what H.264 needs more
  than its codec (2 for AV1, 1.5 for VP9, HEVC and the rest, 1.25 for H.264, a margin for
  encoding it again), under the rung's cap and over 500 kb/s; the rung's cap when the size is
  unknown. The CPU's encode aims at CRF 23 under it, a GPU's at it.
- **audio** for an audio file.

Each session is one viewer's (`playback_sessions`): a signed-in person, or a public link's code. A
person's sessions on other tabs or devices play on; the page stops its own when it switches
quality or leaves. One nobody has asked for in 75 s (its page went without saying so: an iPhone
reloading the home-screen app, a tab the browser froze) gives way to the person's new session
while that one waits for a transcoder, so it doesn't wait out the 2 minutes below. 75 s is a
background tab's slowed ping (about once a minute) missed, and some, so an open tab, hidden or
not, keeps its session; a public link's sessions never give way, since its viewers are many
people. A link plays on at most 3 screens at once (429 beyond), since nobody is signed
in to tell its viewers apart. Every request checks that
the viewer may still see the entry (`visibleEntry`), so a share or link that ends ends its sessions
at once; turning a link off also deletes them.

The session's routes live under `{playbackUrl}/sessions/{sid}`:

- `GET` reports the session's state (`queued`, `starting`, `running`, `stopped` or `failed`), its
  encoder and why it was made. Asking keeps it alive. `DELETE` stops it.
- `master.m3u8` is a one-variant multivariant playlist, which tells the player the codecs and the
  size. It names no audio codec for a silent video.
- `index.m3u8` is the **whole video as a VOD playlist, ended, from the first request**:
  - an encode cuts every 6 s, forcing keyframes there;
  - a remux cuts at the first keyframe at or after each 6 s mark, from the rendition's keyframe
    index (`rendition_keyframes`, read from the packets by the fetch consumer, or by the first
    session of a rendition stored before);
  - a last piece under a second joins the segment before it.
- `init.mp4` and `seg-N.m4s`. A segment already stored streams from the MediaStore, cached for good
  under the session's own URL. One not made yet holds the request, as described in
  [How a segment gets made](#how-a-segment-gets-made).

The player's timeline is therefore the source's own: resume, chapters, subtitles and progress work
as in direct play, and a seek goes anywhere at once.

The page keeps a session alive by pinging it every 20 s, in a background tab too. A session that
was stopped, lost or failed, or a player that fails, starts a new session at the current position
by itself (at most once every 30 s; the page asks after that). A session handed to another replica
keeps the player playing while it moves. Leaving the page stops its session (a `keepalive` fetch
on `pagehide`, best effort: a session nobody asks for stops by itself). The tab remembers its live
session in `sessionStorage`, so when a page went without stopping it (a reload whose DELETE was
lost), the next page of that tab stops it before starting its own.

## How a segment gets made

Segment requests can land on any replica. The session's **runner** is one job
(`playback|<id>`) on the `playback` queue ([jobs.md](jobs.md)), taken by any replica whose
`UROBOROS_TRANSCODE_CONCURRENCY` is above 0, so only GPU replicas need to transcode. The replicas
talk over Postgres ([jobs.md](jobs.md)):

- a request publishes `want N` on the playback bus (the `uroboros_playback` channel), and again
  every 2 s while it waits (a want lost on the way, or sent before a requeued runner listens, is not
  lost for long);
- the runner publishes `ready N` once segment N is stored, and records it in `playback_segments`;
- a request waits for that, looking again every 2 s, for up to 45 s, then answers 503 (the page
  starts again).

The runner (`src/worker/session.ts`, `sessionLoop.ts`):

1. **Reads the source in place.** That is the file's path on the filesystem store, or a 6-hour
   presigned URL on S3's own endpoint, made anew for every run, which ffmpeg reads with range
   requests and reconnects. The file is never copied to scratch.
2. **Runs jellyfin-ffmpeg from the segment that holds the viewer's position.**
   - It writes fragmented MP4 to stdout on the source's timeline (`-copyts`).
   - Audio from before zero (an encoder's priming, 0.1 s of HE-AAC's) is dropped: moved to 0, it
     would overlap the audio after it, and Chrome then shows no video until the next keyframe.
   - A later run starts at its boundary, and its audio comes from a second input 0.25 s earlier.
     Otherwise the audio of the segment before would stop a few frames short and the browser
     would stall on the gap; the overlap is simply replaced. Copied audio is cut there by a filter
     (`-bsf:a noise=drop=…`): the seek lands on the video's keyframe before, and seconds of audio
     too much would take the picture of the segment before with them.
   - The runner reads the fragments as they come and puts each into the segment that its
     presentation time falls in, so segments land exactly on the playlist's boundaries whatever
     the encoder does.
   - It stores each segment once the next begins, after checking that it still holds the
     session's run token, so a stalled runner never overwrites a new one's files.
3. **Restarts when the player asks for a segment far from the run.** That is a segment behind the
   run's start, or more than 4 past what it has made. The runner waits 250 ms first, so a scrub
   settles.
4. **Pauses when it is 20 segments ahead of the player** (it stops reading, and ffmpeg blocks), and
   reads on once the player is within 10.
5. **Skips work already done.** A run that reaches 5 segments already stored in a row jumps past
   them. Once the end is made, the runner idles until a segment no run made is asked for.
6. **Ends** when the viewer goes (no request or ping for 2 minutes, or 75 s once the same person's
   new session waits on it), when the session is stopped, or when it fails. On the way out it records how it ended, tells waiting requests, and deletes the
   session's folder and keys. A replica shutting down puts the session back in the queue without
   spending an attempt.

Every minute the leader (`src/transcode/sessionDuties.ts`) looks after sessions:

- A live session whose run is gone (a replica that died) gets it back while its
  viewer is there. Once the viewer is gone too, it is stopped and its folder trashed.
- Ended sessions are forgotten after an hour.
- A trigger on the table trashes a session's folder whenever its row goes, so nothing is left
  behind. That includes a row deleted with its entry, rendition or link.

The folders are `.transcodes/<id>/` at the store's root, a dot folder apart from `media/`.

## CPU or GPU

The transcoder is jellyfin-ffmpeg, from Jellyfin's Debian package (THIRD_PARTY.md), at
`/usr/lib/jellyfin-ffmpeg/`. It brings the NVENC and VA-API encoders, the GPU scalers and tone
mappers, and its own Mesa and Intel VA-API drivers. yt-dlp's ffmpeg stays for downloads.

Each replica's `UROBOROS_TRANSCODE_HWACCEL` names its GPU, and each choice gives a chain of
pipelines (`packages/ytdlp/src/ffmpegVideo.ts`):

- **`none`**: the CPU, libx264 `veryfast` at CRF 23 under the rung's cap.
- **`nvenc`** (NVIDIA):
  1. decode, scale and tone-map on the GPU (`scale_cuda`, `tonemap_cuda`), encode with
     `h264_nvenc`;
  2. decode on the CPU and upload, encode on the GPU;
  3. the CPU.
- **`vaapi`** (AMD; Intel untested), on `UROBOROS_TRANSCODE_VAAPI_DEVICE`:
  1. decode and scale on the GPU (`scale_vaapi`), tone-map on the CPU between a download and an
     upload, encode with `h264_vaapi`;
  2. decode on the CPU and upload, encode on the GPU;
  3. the CPU.

A replica that runs sessions tries its GPU at start with a second of generated video. A GPU that
can't encode is logged, and every run on that replica uses the CPU.

A pipeline that fails before writing anything moves to the next one in the chain. Once a pipeline
below it works on that source, the replica remembers the failure for that kind of source (codec
and pixel format); for example, no GPU decodes 10-bit H.264. A failure the CPU shares (an
unreadable or corrupt file) is the file's, and is not remembered. A run that fails after writing is retried twice from the next segment it didn't make,
and then the session fails with ffmpeg's own reason (the stderr line that isn't a generic closing
line).

An HDR source (PQ or HLG) is tone-mapped to BT.709 after scaling. The encoder a session ended up on
shows in its state and on the status line.

Giving a replica a GPU in compose:

- `compose/gpu/nvidia.yaml` passes the NVIDIA GPU through the Container Device Interface
  (`nvidia-ctk cdi generate`).
- `compose/gpu/vaapi.yaml` passes the render node and the host's `render` group
  (`UROBOROS_RENDER_GID`).

`.env.example` walks through both: the host setup, and `COMPOSE_FILE` in `.env`, which adds an
overlay for `mise run docker:up`.

Safari's native HLS, and VA-API on Intel, are built to spec but untested.

## Configuration

| Variable                          | Default               | Meaning                                                  |
| --------------------------------- | --------------------- | -------------------------------------------------------- |
| `UROBOROS_TRANSCODE_CONCURRENCY`  | `10`                  | Sessions this replica runs at once; `0` runs none here   |
| `UROBOROS_TRANSCODE_HWACCEL`      | `none`                | This replica's GPU: `none` (the CPU), `nvenc` or `vaapi` |
| `UROBOROS_TRANSCODE_VAAPI_DEVICE` | `/dev/dri/renderD128` | The VA-API render node                                   |
| `UROBOROS_TRANSCODE_MAX_HEIGHT`   | `2160`                | The tallest encode, on the short side (a rung)           |

`UROBOROS_TRANSCODE_MAX_HEIGHT` is read by the replica that answers the page, which plans the
session, so set it the same on every replica. A CPU can't encode 4K in real time: a server without
a GPU should set 1080.

A paused viewer's session holds its slot while their tab is open, but its run is paused, so it
costs nothing.

Replicas that run sessions also make the hover previews (the whole video at 480p with its sound),
one at a time, with the same ffmpeg on the same pipelines ([library.md](library.md#hover-previews)):
on the GPU when the replica has one, starting from the first pipeline its sessions haven't found
broken on that kind of source. A preview whose GPU run fails before encoding anything moves on
through the chain to the CPU for itself alone, marking nothing failed, so a passing failure
(playback holding every encoder session, say) never costs playback the GPU; one that fails partway
fails that attempt, as a copy does, rather than encoding the whole video again. The same job then
makes the video's [scrub previews](library.md#scrub-previews) from the hover preview, on the CPU
(decoding 480p costs little), for videos already stored too. `UROBOROS_GENERATE_PREVIEWS=false`
turns both off. A video whose preview isn't made yet, and whose
original the browser can't play, previews through a live 480p session of its own, stopped as soon
as the preview stops.

## Saving without SponsorBlock segments

Every file keeps its SponsorBlock segments ([automation.md](automation.md#sponsorblock)), so the
file Save gives has them. Save on a file with segments its person skips is a menu: **Original
file**, or **Without sponsors**, a copy with those segments cut out, made by the server and saved
from Downloads › **Copies to save**. Cutting without re-encoding could only start each kept part
at a keyframe, which leaves part of a sponsor in or puts the sound out of step, so the copy is
re-encoded:

- **Asking** (`POST /api/library/{id}/export`, any entry the person sees) records an `exports` row
  with the cuts (the segments its person skips by their own setting, the audio choice for a file
  without video, joined as the player joins them, `src/exports/cuts.ts`), its format
  (`src/exports/formats.ts`: `mp4` for a video, an audio file's own container), and adds an
  `export` job. Asking again for the same entry and cuts, while that copy is waiting, being made or
  ready, answers with it; a failed one is reset and made again in its own row. A file with nothing
  the person skips, skipped segments that cover the whole file, or an audio file in a container a
  copy can't write is refused. Once a copy is ready, Save › Without sponsors on the item page saves
  it straight away, as long as it is `current`: cut from the version its entry plays now
  ([versions](library.md#versions)), by the segments that file has now and the setting its person
  has now. After a SponsorBlock refetch or a change of setting, the old copy
  stays under Copies to save, and Without sponsors asks for a new one with the new cuts.
- **The job for a video** (`src/worker/exportRun.ts`) runs on replicas that run sessions, one copy
  at a time. It trims each kept range from the decoded frames and samples, joins them
  (`trim`/`atrim` and `concat`, `packages/ytdlp/src/exportArgs.ts`), and encodes H.264 at the
  source's own size (its rung's cap times 1.5, the level for its size) with AAC at 192 kbit/s, into
  an MP4 with `+faststart`. The chapters are moved to the copy's timeline; a chapter the cuts
  swallow goes. The GPU encodes when the replica has one, decoding on the CPU (`nvenc-sw`,
  `vaapi-sw`) so the frames can be trimmed; a pipeline that fails before any output moves to the
  next, the CPU last, as a session's does. HDR is tone-mapped to BT.709.
- **The job for an audio file** (one with no video stream; cover art isn't one,
  `src/worker/exportAudio.ts`) trims and joins the samples the same way (`atrim` and `concat`,
  `packages/ytdlp/src/exportAudioArgs.ts`) and encodes them again with the file's own codec, into
  its own container, so MP3 stays MP3 and lossless stays lossless: MP3 with `libmp3lame` (VBR
  best), Opus with `libopus` (160 kbit/s), Vorbis with `libvorbis` (quality 6), AAC with `aac` (256
  kbit/s), FLAC, ALAC and 16-, 24- and 32-bit PCM as themselves. The file's tags come along, its
  cover where the container keeps one (MP3, M4A, MP4, FLAC, Matroska), and the chapters moved as a
  video's are. Any other codec fails the copy, saying which.
- **Progress** goes to the row every 2 s from ffmpeg's `-progress` output, and the page asks for it
  every 3 s while a copy is being made. A row deleted meanwhile (Remove) stops the run.
- **Done**, the copy is stored at `.exports/<id>.<format>`, its person gets a push ("Ready to
  save", under the downloads notification kind), and `GET /api/exports/{id}/file` serves it as
  `<title> (no sponsors).<format>`. A failure records ffmpeg's reason; a run cut for shutdown goes
  back to the queue.
- **Copies stay** until their person removes them. Deleting a row any way (Remove, or its person,
  entry or source file going) puts its file in `storage_trash` for the reaper. The leader's sweep
  (`src/exports/sweep.ts`) only fails a copy whose job is gone, so it can be asked for again.
- **Public links** offer no copies: a link's download is the original file. A clip shared on its
  own is the exception: its link's download is the clip ([sharing.md](sharing.md#clips)).

## Clips

A clip ([sharing.md](sharing.md#clips)) is a copy that keeps one range of the file rather than
cutting its SponsorBlock segments: `POST /api/library/{id}/export` with `{ "clip": { "start", "end" } }`
(seconds on the file's timeline).

- **Asking**: the range is at least a second long and inside the file (an end within a second past
  it ends at the end; a file whose length isn't known can't be clipped), rounded to milliseconds
  (`src/exports/clip.ts`). The same range answers the same copy; a clip and a copy without sponsors
  never answer for each other. Everything in the range stays, segments and all, so a clip stays
  `current` while its entry plays the version it was cut from, whatever is skipped, and a shared one
  doesn't change with its owner's settings.
- **The release before**: the row keeps the range (`clip_start`, `clip_end`) and also its
  complement as `cuts`, so a worker of the release before, which reads only `cuts`, makes the same
  clip from the job rather than the whole video.
- **The encode** (`src/worker/exportRanges.ts`): a video clip seeks the input to its start (`-ss`
  before `-i`; re-encoding, ffmpeg decodes from the keyframe before and drops the frames ahead of
  it, so the cut stays exact) and trims its length from there, skipping the decode of everything
  before. An audio clip trims its range from the start of the file, as a seek in a VBR MP3 lands on
  an estimate and decoding sound up to it is cheap. Its chapters are the ones it overlaps, on its
  timeline. Progress counts against its length.
- **Done**: its person saves it under their name for that range in Library › Clips
  ([library.md](library.md#clips)), else as `<title>.<format>`, with no times in the name
  (`clipNameFor`, `copyFilename`). Someone it is shared with saves it as `<title>.<format>`: the
  name stays its owner's. "Ready to save" says "A clip of _title_ (1:02–1:30)".
- **Off** (`UROBOROS_CLIPS_ENABLED=false`): asking for a clip is 409; clips already made still save,
  and a job already queued still runs.

## Not yet

Not built yet:

- converting a stored file to another format profile (re-download with that profile);
- adaptive bitrate (one variant per session; the viewer picks the rung);
- burned-in subtitles;
- an admin view of running sessions.

Streaming a link without saving it (live, or a video on demand) is in [streams.md](streams.md): it
copies the source into HLS parts as it is pulled, and is no playback session.
