# @uroboros/ytdlp

The typed wrapper the server's job consumers use to run yt-dlp and ffprobe. Request handlers never
spawn either program. The one exception is the subpath `@uroboros/ytdlp/flags`, the pure argument
allowlist (`normalizeExtraArgs`), which the api uses to check a format profile's extra arguments
when an admin saves it. `@uroboros/ytdlp/testing` exports the fake binary's helpers for other
packages' tests. yt-dlp is the only downloader, with no setting and no fallback.

| Export                | What it does                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `probe`               | `yt-dlp --dump-single-json` (`flat: true` adds `--flat-playlist`, `liveFromStart: true` `--live-from-start`). Returns a `VideoInfo` or a `PlaylistInfo` whose `kind` is `video`, `playlist` or `channel`.                                                                                                                                                                            |
| `download`            | Downloads into an absolute `workDir` with a format selector and output template, reports `ProgressEvent`s through `onProgress`, and resolves with each final file and its parsed `.info.json` (both must lie inside `workDir`).                                                                                                                                                      |
| `pickSubtitles`       | The tracks a video's subtitles are fetched from, for a profile's languages: the video's own subtitles in a language or a variant of it, else (automatic captions on) YouTube's `<lang>-orig`, the captions of what is spoken, stored as `<lang>`; never a machine translation (`tlang`), which YouTube rate-limits hard. `picksExpired` says when a track's signed link has run out. |
| `fetchSubtitleTracks` | Fetches the picked tracks from the `.info.json` a run just wrote: loads a copy cut down to them, without `webpage_url` (`--load-info-json`, `--ignore-errors`), so yt-dlp asks the site for nothing else. A refused track or failed run is returned as `failure` beside the tracks written.                                                                                          |
| `fetchInfoFile`       | Writes a video's `.info.json` alone (`--skip-download --write-info-json`), for a later `fetchSubtitleTracks`.                                                                                                                                                                                                                                                                        |
| `ffprobe`             | A file's container, duration and typed streams (with pixel format and color transfer).                                                                                                                                                                                                                                                                                               |
| `transcodeHls`        | Runs ffmpeg into fragmented-MP4 HLS (`index.m3u8`, `init.mp4`, `seg-00001.m4s`…) in a working directory: H.264 (libx264 or NVENC, at most 1080 lines, HDR tone-mapped), a copied H.264 video, or audio only, with AAC; reports progress from `-progress`. `hlsArgs` builds its arguments.                                                                                            |

Every call takes `binary` (the server passes `YTDLP_PATH`; this package reads no environment
itself), `jsRuntime` (an absolute path to Node, passed as `--js-runtimes node:<path>` so yt-dlp
solves sites' JavaScript challenges with the yt-dlp-ejs scripts; the server passes its own Node), `extraArgs`, `logins`, `cookies`, `timeoutMs`, `signal`, `env`, `killGraceMs` and
`stderrTailLines`. Every failure is a `YtDlpError` with a closed `kind` (`YTDLP_ERROR_KINDS`) and
`stderrTail`, the last stderr lines with signed URLs, cookies and credentials redacted.

## Behaviour worth knowing

Programs run without a shell, with the URL last behind `--`, and only http(s) URLs are accepted.
Every run passes `--ignore-config --no-update --color never`, and pins the inputs of yt-dlp's
ffmpeg post-processors to media, subtitle and image formats (`--postprocessor-args
<PP>+ffmpeg_i:…`, `src/mediaFormats.ts`); every ffmpeg and ffprobe input the wrapper builds is
pinned to the media containers the same way.

`extraArgs` goes through an allowlist (`ALLOWED_FLAGS`, defined in `src/flags.ts`), not a
block-list. yt-dlp expands shortened long options (`--exe` means `--exec`) and unbundles short
ones (`-ia FILE`), and many of its options run programs or reach files, so no block-list can be
complete. `normalizeExtraArgs` matches each token exactly: `--name`, `--name=value`,
`--name value`, or one of a few whole short spellings such as `-x`. It checks each value against
that flag's pattern and re-emits everything as `--name` or `--name=value`, so yt-dlp only ever
sees spellings the wrapper wrote. Subtitle flags (`--write-subs`, `--sub-langs`, `--embed-subs` and
the like) are refused, as a profile's own Subtitles setting: the server fetches subtitles apart from
the media; so is `--extractor-args`, whose one allowed value served them (`RETIRED_FLAGS`). `withoutRetiredFlags` drops them from what a profile saved before. Anything else fails as `invalid_arguments` before anything
spawns, including a bare `--` or a positional argument. The flags that pace a download are
bounded too (`--limit-rate` at least 100K, retries at most 50 and never `infinite`, sleeps and
`--socket-timeout` at most 300 s, and no `--throttled-rate`, whose re-extraction loop sleeps
again on every pass), so no profile can crawl a download along until the fetch times out. The basic set covers rate limits,
retries and sleeps, playlist selection and filters, format sorting and remuxing, audio
extraction, subtitle pacing, thumbnails, metadata, chapters, SponsorBlock and filename sanitising. To
allow another flag, add a row to the table. Never add one that takes a path, a URL, a binary, or
arguments for another program (`--exec`, `-o`, `--cookies`, `--downloader`, `--ffmpeg-location`,
`--postprocessor-args`, `--proxy` and the like).

A run with a person's `cookies` (a Netscape cookies file's text) keeps them to itself (`src/cookies.ts`).
yt-dlp takes cookies from a file only, so they are in a private one while it runs, in memory where
there is a `/dev/shm`. yt-dlp writes them into the `.info.json` too, which therefore goes to the same
private folder and is brought to `workDir` without them, and which `--embed-metadata` would put into an
MKV, so `--no-embed-info-json` is always passed. `--no-cache-dir` keeps the sign-in tokens some sites
give for them from other runs, and values of 8 characters or more are blanked in the kept stderr
lines. `sweepRunCookies` removes what a killed process left, once, as the next starts.

Each run leads its own process group. A cancel or timeout sends the group SIGTERM, then SIGKILL
after `killGraceMs` (5 s by default), so yt-dlp's ffmpeg children go too, and a stopped download
removes its `.part`, `.part-FragN`, `.ytdl` and `.temp` files from `workDir`.

Progress comes from `--progress-template` lines behind a `[uroboros]` marker. Download progress
goes to stdout and postprocessor progress (`merging` for the `Merger`, `postprocessing` for the
rest) to stderr, so both streams are scanned, and a line split across reads is held until it
completes. The finished files come from `--print after_move:`, and what yt-dlp picked, before it
fetches a byte, from `--print before_dl:` (the `size` line): its size and whether it is live.

A download passes `--live-from-start`, so a live broadcast is fetched from its start (Twitch's VOD
of it, YouTube's rewind) and followed until it ends; a probe asked `liveFromStart` fails on a site
that keeps neither (`notFromStart`). yt-dlp says nothing while it records, so once the `size` line
says the pick is live, `download` reports what `workDir` holds every `recordingEveryMs` (5 s) as
`recording` progress, and swaps `timeoutMs` for `liveTimeoutMs`. Aborting `stop`, or reaching that
limit, sends yt-dlp alone SIGINT (its process group would make ffmpeg fail the run): yt-dlp has
ffmpeg finish the file and resolves with it as with a broadcast that ended, within `stopGraceMs`
(15 min) or the run is stopped as timed out; the result's `stoppedEarly` says it was a part of the
broadcast.

Validation is lenient: unknown fields are stripped, a field that is missing or has the wrong type
becomes null, and a malformed list item is dropped. Only `id` is required, so a yt-dlp release
that adds or retypes fields does not break a job.

## Tests

No test touches the network. `fixtures/fakeBin.ts` is a node executable that stands in for yt-dlp
and ffprobe and replays a scenario: output written in arbitrary chunks, files, an exit code, a
child process in its group, or ignoring SIGTERM. The JSON fixtures are real output, recorded once
with yt-dlp 2026.08.19: the CC-BY Blender videos `aqz-KE-bpKQ`, a Blender playlist and the Blender
channel's videos tab (formats and thumbnails trimmed, signed media URLs and the recording client's
IP scrubbed), an unavailable video, and a download and ffprobe of a clip generated with ffmpeg and
served from localhost. `probe-channel-root.json` (a channel's main URL listing its Videos, Shorts and Live tabs) is
hand-built in the shape yt-dlp gives, not recorded: like the real thing, its `id` is the handle
(`@BlenderOfficial`) and only `channel_id` is the channel's id.
