# Streams

A stream is a link watched while the server pulls it, without saving it to the library. Someone
picks Stream in the Add menu (the top bar's pill, or the phone's "+") and pastes a link. Every
stream starts at the best available, and the player's Quality menu switches it to another height
the source offers, or to the audio alone, while it plays ([Switching quality](#switching-quality)).
The link is checked first ([Checking a link](#checking-a-link)): a live stream is watched, its
channel saved or not, and a saved channel is checked in the background so its person hears when it
goes live ([Channels](#channels)). Or they paste the link into the Ctrl+K palette and pick "Stream
this link", or stream one of the palette's YouTube results (its Stream button, or Ctrl+S;
[library.md](library.md#search)). A link typed without a scheme is read as https, as a download's is (`WebLink`). The
stream's page (`/stream/<id>`) plays it as soon as its first part is stored. Nothing is kept once
nobody watches.

A stream is one of two things, and yt-dlp's probe tells which before anything plays:

- **Live** (`live_status: is_live`): followed at its live edge, with a replay window of the parts it
  keeps, shared by everyone watching it at one height.
- **On demand** (anything else: `not_live`, `was_live`, `post_live`): watched start to finish, one
  pull per person, jumping anywhere in it.

The page (`stream/StreamPage.tsx`) is laid out like a video's watch page:

- **The back link** above the player goes to the page the stream was opened from (`WatchBack`).
- **The player** is a video's own (`library/Player.tsx`, [one player](#one-player)): it takes 65%
  of the page's width and runs edge to edge on phones, as a watch page's does, the library's videos
  beside it. While the link is checked or the first part comes, the watch page's placeholder stands
  where it will be.
- **The settings menu** has a Quality submenu where the source offers more than one, and a Stats
  row. The panel says how the stream plays (live or on demand, at the quality it plays: `1080p60`)
  and, read off the player, its size on screen, the frames dropped, the buffer ahead and the newest
  part's download (`StreamStats`), as a library video's does.

### One player

Videos, live streams and videos on demand all play in the same `Player`, on Video.js's video skin,
with the same controls, settings menu (Speed, Captions, Audio track and the page's own rows), keys,
gestures, title, volume memory and error handling. What differs is only what a stream needs:

- **A live stream** (`live`): its store also knows where live begins (`library/playerStore.ts`, the
  video preset's features plus Video.js's live feature); the Live button sits just before the
  settings button; the replay bar takes the time slider's place and how far behind live
  (`−1:40`, nothing at live) the time's; and a click on the picture only shows the controls, its
  play button and the keys (Space, `k`) pausing it (`patches/@videojs__react.patch`,
  `VideoLiveMode`). Speed above 1× catches up through the replay and goes back to 1× at the live
  edge (`LiveSpeed`). A reload, after it stalls, fails or moves to another pull, swaps the video
  element alone (`mediaKey`), so fullscreen stays; a player that keeps failing is reloaded after
  2 s, doubling up to 30 s, and from 2 s again once it plays.
- **A video on demand**: its own timeline and time, the whole video's (below). A seek, a key's or
  the timeline's, leaves a paused video paused, as a video's does.
- **The keys that seek** (the arrows 5 s, `j`/`l` 10 s, `0`-`9`, Home/End, the frame steps) go
  through each one's seek policy (`library/PlayerHotkeys.tsx`): a video's own length; a live
  stream's replay window, a seek landing within a second of where live plays, or past it, going
  live (`liveSeeks`), so End goes live; a video on demand's whole video, seeking inside what is
  pulled and jumping anywhere else, as its timeline does. They work page-wide, as a video's do.
- **Both stream timelines** share one slider (`stream/streamSlider.tsx`) in the skin timeline's
  look, with its hover preview: the time there, or how far behind live.

## Starting

`POST /api/streams {url, videoCodecs}` makes a person's **view** of the link and queues
its probe, a `stream` job on the `probe` queue (`src/worker/streamProbe.ts`) that carries
`videoCodecs`. A person watches at most `UROBOROS_MAX_STREAMS_PER_USER` streams at once (5 by
default; 429 beyond, which `GET /api/info`'s `maxStreamsPerUser` lets the web app say); a view whose
stream stopped doesn't count.

`from` starts a video on demand that many seconds in, as a jump would (one gone on with from another
device, docs/library.md "Mini player"); a live stream ignores it.

Video is copied, never encoded, so a stream takes only a codec the viewer's browser plays: H.264,
which every browser does, and AV1 or VP9 where the browser says it decodes them smoothly. YouTube
has H.264 only up to 1080p; its 1440p and 4K are AV1 or VP9. The page asks before it starts a
stream (`stream/videoCodecs.ts`): `navigator.mediaCapabilities.decodingInfo` for MSE, at 2160p
(the best available, where every stream starts; a switch asks at its own height) and 60 fps, with a
codec string and bitrate
like YouTube's, keeping each that is `supported` and `smooth`. A browser without MediaCapabilities,
or Apple's own HLS player (Safari, iPhones: not MSE, and untried with AV1 and VP9), says none, as
does a client that sends nothing: H.264 alone, today's choice.

The probe asks yt-dlp for the one video (`--no-playlist`) at the formats a stream takes (`-f
bv*[vcodec~=?'^(avc1|h264|av01|vp0?9)'][dynamic_range=SDR]+ba[audio_channels<=2]/…+ba/b` for the
codecs allowed, `--format-sort=res,fps,vcodec,acodec:aac` for the best available, or
`res:<height>` for a height a switch picked; audio alone `-f ba[audio_channels<=2]/ba/b`). The
tallest wins, and at one height
yt-dlp's own order picks AV1, then VP9, then H.264. Only SDR: YouTube's HDR (10-bit AV1, `vp09.02`)
shows washed out on most screens, and a video whose AV1 is HDR alone gets its VP9. A format whose
codec yt-dlp doesn't know counts too (`~=?`), as a site's often has none. Stereo audio comes first,
as yt-dlp otherwise ranks YouTube's AAC 5.1 above it. `--ignore-no-formats-error` lets a scheduled
stream answer too, and the person's saved logins go with it (`src/streams/plan.ts` decides). A live
stream is H.264, shared by everyone at its height whatever their browsers decode: one whose answer
picked another codec is asked again for H.264 alone (no live source tried offers any other).

The probe also keeps what the source offers, from yt-dlp's whole list of formats (`streams.offers`,
`src/streams/offers.ts`), without their signed URLs: each height (its shorter side, as yt-dlp's
`res` counts it, so a portrait video's 1080×1920 is 1080p) with its best variant in each codec a
stream copies (the highest frame rate, then bitrate; SDR, no DRM; a live stream's H.264 alone),
whether a variant carries its own audio (a Twitch rendition's AAC), and whether there is audio
alone. The view lists it as `offers`, the Quality menu's choices.

| yt-dlp says                              | The view                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| a playlist, or a channel that isn't live | fails as `not_a_stream`; a channel that isn't live says "This channel isn't live right now."                           |
| `is_upcoming`                            | waits, showing when it starts; the probe asks again within a minute (sooner as the start nears) while the page is open |
| no video in an allowed codec             | fails as `unsupported_stream` ("no H.264 version at any quality", naming what the browser decodes)                     |
| anything else                            | links to its pull, live or on demand                                                                                   |

Audio that isn't AAC (or whose codec yt-dlp doesn't know, like YouTube's live audio) is encoded to
AAC, which is cheap. A live view links to the one pull for its key,
`stream|live|<extractor>|<video id>|<height>` (the height the best available came to, or `audio`, so
a viewer who started at the best and one who switched to that height share it), made under the
stream row's lock, so a pull that
stops for want of viewers (it holds the row too) either sees the new view or is over before it; a
video on demand gets a pull of its own (`stream|on_demand|<view id>`). Linking queues the pull, a
job on the `stream` queue, which carries the probe's answer to the pull (`streamReplay`, [How
fast it starts](#how-fast-it-starts)).

## The pull

A pull (`src/worker/streamPull.ts`, `streamRun.ts`) runs yt-dlp with its ffmpeg downloader (`-o -
--downloader ffmpeg`), which writes MPEG-TS on stdout, piped into an ffmpeg that reads only that
from the pipe and copies it into fragmented MP4 (`packages/ytdlp/src/pull.ts`, `pullArgs.ts`). On
demand the container is named (`-f mpegts` at the end of the one `ffmpeg_o`, after yt-dlp's own
`-f`, which it takes from the format's extension; a second `ffmpeg_o` would replace the first):
YouTube's AAC alone is an m4a, whose muxer can't write to a pipe. AV1 and VP9 come as Matroska
instead (`-f matroska`): ffmpeg writes them into MPEG-TS as unreadable data. H.264 stays on
MPEG-TS, as a Twitch VOD's ADTS audio can't start a Matroska file. A pull asks
yt-dlp only for the codec its plan names (`videoCodecOf`), so an extraction without the probe's
answer can't hand over another its pipe can't carry. The copy is `-c:v copy`, the audio copied (with
`-bsf:a aac_adtstoasc` from MPEG-TS) or encoded, a fragment at every keyframe and between them every
second on demand (every 2 s of audio alone), every 0.9 s live, its low-latency pieces ([Low
latency](#low-latency)), bit-exact so a restarted pull's init comes out the same. ffmpeg writes a
fragment out only once the next one starts, so a part's end shows as soon as its keyframe does, not
one keyframe later. The init waits for the first packets (`delay_moov`): copied AAC's config comes
from its first ADTS packet, and browsers refuse an init without it. A video on demand's audio from
before zero (an encoder's priming, 0.1 s of Instagram's HE-AAC) is dropped (`-bsf:a noise=drop=…`,
ahead of `aac_adtstoasc`): moved to 0, it would overlap the audio after it, and Chrome then shows no
video until the next keyframe. A video on demand is read in 10
MB ranges (`ffmpeg_i:-request_size`, as yt-dlp's own downloader asks): YouTube holds one open-ended
request to about twice the video's bitrate but sends each range at once, so a pull runs at the
network's speed, an hour of 1080p in well under a minute. Each replica runs
`UROBOROS_STREAM_CONCURRENCY` pulls at once on a queue of their own: they last hours and wait on the
network, so they neither starve downloads nor take transcoding slots.

The fMP4 is cut into parts as it comes (`src/streams/growingSegmenter.ts`): a part starts at a
keyframe and ends at the first one at least 6 s in (2 s keyframes make 6 s parts, YouTube live's
5 s ones 10 s), finished as soon as that keyframe's fragment comes. A live stream's part also ends
at the first keyframe after a short piece (**Pieces** in "Low latency" below), so Twitch's 2 s
keyframes make 2 s parts there. None lasts more than ten
targets: past that a part ends without a keyframe, so none is held in memory for good, and the next
goes on from there. Which fragments start on a keyframe their first sample's flags say
(`isKeyframe`). In H.264, YouTube flags its scene cuts' I-frames as sync samples too, with a
recovery point SEI, though the frames after them refer to frames before: a browser that starts
decoding at one (to seek) fails. So an intra keyframe within 12 s of an IDR is demoted
(`src/streams/trueKeyframes.ts`): its flag cleared, and its recovery point made an unspecified NAL
type decoders skip, since Chrome takes one for a keyframe on its own. A stream with no IDR that
recent, or none yet (an open GOP, whose only IDR is its first picture), keeps its intra keyframes,
its only places to cut and seek from; another codec is left as it is. A video on demand's period
starts on shorter parts, each the double of the last (1, 2, 4, then 6 s), so it plays sooner while
the pull, faster than playback, gets ahead of it. Each part is stored under
`.streams/<id>/seg-<n>.m4s` (`src/worker/streamWriter.ts`), every write fenced by the pull's token
(`stream_live.run_id`) so a pull that lost the stream never writes over the next, and recorded in
`stream_segments` with where it starts on the stream's timeline and how long it lasts. A run's
first part opens its **period** (`stream_periods`): the stream's first, a live restart, or a jump.
A period reuses the last init when the bytes match, else stores its own (`init-<period>.mp4`), and
the codecs the master playlist names are read with ffprobe from the first part under each new
init, before that part is listed: yt-dlp's guess can be wrong, and the browser builds its decoders
from them. AAC whose profile ffprobe can't tell is named `mp4a.40.2`. YouTube's WebM VP9 is named
just `vp9`, which hls.js refuses as fatal: the plan names it `vp09.00.<level>.08` by its height
until ffprobe names it exactly.

A live source's timestamps can jump (Twitch switching from an ad to the broadcast). A player places
each part by the times inside it, so a live pull keeps its timeline continuous
(`src/streams/liveTimeline.ts`). A fragment more than 10 s from the last is held, with those that
carry on from it: an outlier (one keyframe interval or so, which comes as up to three fragments) is
dropped once a fragment carries on from before it; a run spanning more than 2.5 s is a real jump,
moved with everything after it to carry on the timeline (its fragments' decode times rewritten in
their bytes, `shiftFragment`), its first where the last fragment's frames end (`steadyDuration`:
ffmpeg times a fragment's last sample by the next packet, so the one before a jump claims to last
until it). A restarted run carries on exactly where the stored
parts end: ffmpeg's `-output_ts_offset` only comes near it (the source's lead-in differs on every
run), so its first fragment is moved onto that end, and a player meets no hole there. Its init comes
out the same as the stored one too: the bitrates an init states (esds, btrt), which `delay_moov`
measures on the first fragment, are zeroed (`steadyInit`), so a restart keeps its period's init
rather than starting a window of its own.

How a run ends decides what follows:

- **The source ended.** On demand, the stream is `ended`. Live, yt-dlp is asked again: still live
  means starting again on the timeline (`-output_ts_offset` at the end of the parts) after a short
  wait; otherwise `ended`, its replay still there to watch. A channel that went offline (yt-dlp
  failing with "not currently live" or the like, `src/streams/offline.ts`) is over too.
- **It broke** (yt-dlp's or ffmpeg's failure, or 30 s without a byte). A live one is asked about
  first, and ends if its broadcast is over. Otherwise it starts again (live on its timeline, on
  demand where it got to, or at a jump still to be made); three runs in a row that store nothing
  fail the stream.
- **A jump** (on demand): the pull starts again where it lands.
- **Nobody watches.** The stream is `stopped` and its parts deleted.
- **The replica shuts down.** The job goes back to the queue as it was, as soon as the shutdown
  starts, for another replica (or this one, restarted). A stream with parts stays `running`
  meanwhile, so its pages keep their players, which play on from what they buffered; one without
  goes back to `queued`. A replica that dies instead leaves its pull's 20 s lease to lapse, and the
  leader puts it back within about 35 s.

### When the store stalls

A run stores its init, pieces and parts in the media store as they come, and every replica serves
them from there, so a store that stalls stalls the stream: the run waits on the write, what follows
backs up behind it, and comes in a burst once the write goes through. A store out of reach for a
while (an S3 server restarting, or one whose disk stalls: refused or reset connections, timeouts, a
5xx or 429) doesn't break the run. Each write is tried again after 0.5 s, and twice as long each
time up to 8 s, for up to a minute (`src/worker/storeRetry.ts`, `StreamTimings.storeRetryMs`), each
try logged ("storing a stream's part failed; trying again"). The watchdog doesn't count the wait (it
hears the source's silence, not the run's own work), and a shutdown or a lost job stops it. A write
the store refuses outright (access denied, no such bucket) breaks the run at once, as does one still
failing after the minute.

## How fast it starts

What a person waits through, and what cuts it short (each run logs its first bytes and its first
part, the probe how long it took):

- **One extraction.** The probe's answer (`streamReplay`: the formats it picked and those a quality
  switch may pick, tens of KB of the 170 of a YouTube answer, without any cookie) goes to the pull
  in its job, and the pull loads it with `--load-info-json` rather than extracting the link again:
  for a video on demand's every run while it lasts, its jumps and switches included, and a live
  stream's first. It lasts until its URLs' own
  expiry less five minutes (YouTube's are six hours), else half an hour, at most six hours; a run
  that loaded it and broke drops it and goes on at once from the link, failing nothing. The
  stream's row still keeps no signed URL.
- **A live stream starts five segments behind its edge** (ffmpeg's `-live_start_index -5`, 10 s
  on Twitch and Kick), which arrive at once: its first parts and the keyframe that ends them are
  there without waiting on the broadcast, and the player starts as far behind live as before.
- **A video on demand's first parts are short**, and its fragments come every second, so its first
  part shows a second of video after its keyframe rather than one keyframe interval later
  (YouTube's are 4 to 5 s apart).
- **Stereo audio:** ffmpeg read seconds of YouTube's AAC 5.1 before writing anything.
- **Nothing waits on a poll:** the pull hears a jump on the bus, and the page asks four times a
  second while a stream gets ready.
- **A video on demand comes at the network's speed** (its 10 MB ranges, [The pull](#the-pull)):
  a jump's keyframes are there at once, and the pull is soon far enough ahead that most seeks need
  no jump at all.

**YouTube's ads hold a start back.** A video YouTube shows a pre-roll ad before has its formats
refused (403) until the ad would have played or been skippable: yt-dlp reads when from the ad
(`available_at`) and waits that out before downloading. Nothing in the app can shorten it; a jump
later finds the time long past.

Measured on 2026-11-30 (a throwaway stack): a YouTube video started in 2.5 s without an ad and in
about 8 s with one (13.8 s before), and jumped in about 0.9 s (10.1 s before); a seek inside what
was pulled played in 0.1 to 0.7 s. Twitch and Kick live streams started in 1 to 4 s and 2.0 s (6.7 s
and 5.8 s before). What is left is the probe's extraction (about 2 s on YouTube, with its JS
challenge solved) and any ad's wait.

## Live: the replay window

A live stream keeps `UROBOROS_STREAM_REPLAY_GB` of parts (gigabytes of 10⁹ bytes, 4 by default):
after each part the oldest past it are marked dropped (`evicted_at`), at least three always kept,
and deleted a minute later, once no player still holds a playlist naming them, with any init no
part left uses (`src/streams/evict.ts`). 4 GB is about two hours of 1080p YouTube (≈4.5 Mbit/s), one
of 1080p60 Twitch (8 Mbit/s).

Its media playlist (`GET /api/streams/{id}/index.m3u8`, `src/streams/playlist.ts`) is a sliding
window: no playlist type, so players follow its live edge, the media sequence moving on as parts go,
`ENDLIST` once the broadcast ends. A window that spans an init change lists from the newest init on,
one init per playlist. The page plays it in the [one player](#one-player), whose Live button goes
back to live ([Low latency](#low-latency)), with a replay bar in place of the time slider
(`LiveTimeline`, in the video skin's timeline slot). A live stream has no length to show, so the
whole bar is the replay window, from the oldest part kept to the newest, and full while playback
counts as live (Video.js's Live button's rule: within 5 s of where the player says live begins).
Dragging back seeks within the window, and the time beside the buttons says how far behind live
playback is (`LiveTime`).

Both kinds of stream play through hls.js, like every HLS the app plays, except on Safari and
iPhones, which play HLS themselves (`hasNativeHls`; [transcoding.md](transcoding.md#sessions) says
why). Chrome and Android claim HLS too, but Chrome's own player refuses a live stream's first part
and gives a live stream no seekable range.

## Low latency

A live stream plays a few seconds behind its newest piece rather than three parts behind its newest
part: it aims for 3 s on Twitch, and stalls (below) leave it about 5 s behind on average, 8–12 s
behind the broadcast, instead of 18 s; about 3 s on YouTube live, instead of 30. The player's
settings menu has a Low latency row, on unless the viewer turns it off (remembered on this browser,
`@/lib/playerPrefs`), which loads the other playlist at once. Apple's own player (Safari, iPhones)
gets one of its own (`player=native`, **Apple's player** below), which it plays at low latency only
over HTTP/2 or HTTP/3.

**Pieces.** Each live fragment kept in a part (under 0.9 s, or shorter where a keyframe cuts it) is
stored as it comes, a piece (`GrowingSegmenter`'s `lastPiece`). HLS (and Apple's player, which
refuses the playlist otherwise) allows a piece under 85% of the part target only where it starts on
a keyframe or is the last of its part (draft-pantos-hls-rfc8216bis 4.4.4.9), and a keyframe
interval that doesn't split into whole pieces ends on a short one (Twitch's 2 s come as 0.917,
0.917 and 0.166 s). So a live part ends at the first keyframe after a short piece
(`pieceTarget`), however short the part: Twitch's parts are 2 s, while 0.9 s pieces of 1.8 s
keyframes keep parts of 6 s and more. Each piece is stored as `.streams/<id>/part-<n>.<p>.m4s`
and a `stream_partials` row (unlogged), announced on `uroboros_streams` (`{stored, n, p}`), as each
finished part is (`{stored, n}`). Its part's number is the next a finished part takes. A run's
first piece opens its period, as its first part does without them. A run that follows one broken
mid-part drops that part's pieces and takes its number again, so a playlist's numbers go on without
a hole; pieces of parts three behind the newest are swept a minute after they were stored. A video
on demand stores none.

**The playlist.** `index.m3u8?latency=low` (the master playlist `?latency=low` names it) lists each
of the last three parts' pieces before the part (`EXT-X-PART`, `INDEPENDENT=YES` where one starts on
a keyframe) and the pieces of the part being filled after the last, with
`EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=…` and `EXT-X-PART-INF:PART-TARGET=1`,
then a preload hint for the next piece, which only Apple's player asks for (**Apple's player**
below); no delta updates. **The hold-back** comes from when the newest 30 pieces were stored
(`holdBackFor`): a source's segments come whole (Twitch's every 2 s, about three pieces at once), so
a player closer than the spacing of those bursts runs dry before the next. That spacing (its 80th
percentile, so one late burst doesn't move it) and a part target: 3 s on Twitch, 2 s for a source of
1 s segments, never under the two part targets HLS requires (three for Apple's player), and 3 s
until there are bursts to say. hls.js doesn't speed up to catch up (its default): it takes a
playlist's age for the edge moving on, so it would speed up just before a burst, when the least is
buffered.

**Held requests.** hls.js asks for the playlist with `_HLS_msn` and `_HLS_part`: the request waits
until that piece (or anything after it) is stored on any replica (`waitForStored`,
`src/streams/bus.ts`: the replica's listener first, then a look, and a look every 500 ms should a
message be lost; no database connection held), at most 3 s (inside hls.js's own cut-off), then
answers with the playlist as it stands. One more than two parts past the newest is refused (400).
About 1.4 playlists and 1.4 pieces a second for each viewer, against 0.17 of each normally.

**Apple's player.** Apple holds a low-latency stream to the HLS draft's low-latency server profile
(its Appendix B.1), so the playlist also carries what that asks:

- **When each part began** (`EXT-X-PROGRAM-DATE-TIME`, normal live playlists too): when the first
  period under its init opened, plus how far into the timeline the part starts
  (`playlistParts`). Restarts under one init carry the timeline on, so a part's date stays the same
  across reloads and as older parts leave.
- **The next piece** (`EXT-X-PRELOAD-HINT`) of the part being filled, or after a short piece (which
  ends its part) the next part's first: the pull stores a part's short last piece a moment before
  it finishes the part, and a playlist between the two would otherwise hint a piece that never
  comes, whose 404 throws Apple's player out of low latency for 10 to 15 s. None once the stream
  has ended, nor where that part opened under another init. A request for a piece not stored yet, of
  the part being filled or the next, is held like a playlist's (`waitForStored`, at most 3 s) and
  then served whole; one that never came (its part finished with fewer pieces) is 404, as HLS
  allows, and any other missing piece is 404 at once. Whether a piece is stored is its row's to
  say, never its file's (`src/streams/files.ts`): over a shared filesystem (NFS), a replica that
  looked for a file before the pull's replica stored it keeps missing it for up to a minute (its
  client's negative lookup cache), and its 404s threw Apple's player out of low latency and made
  hls.js skip the piece. The file is renamed into place before its row is written, so it is
  looked for only once it is there.
- **At least 3 s behind** for `player=native`: Apple's minimum is three part targets, where others
  keep the two HLS asks.
- **One hold-back for a playback.** Apple's player stops for good on a playlist whose
  PART-HOLD-BACK changes between reloads (CoreMedia -12642), and `holdBackFor` moves with the bursts
  (3 and 3.25 s on Twitch). So the master's `?latency=low&player=native` works it out once
  (`holdBackOf`) and names `index.m3u8?latency=low&player=native&holdBack=<s>`, which keeps it; a
  new playback gets the bursts' latest. Until two burst spacings are known it is 6 s, enough for a
  source of 5 s segments, as Apple's player has no refill (below) to wait with: a playback begun in
  a stream's first seconds sits about 7 s behind on Twitch, a later one about 4 to 5 s.
- **Pieces in time.** A held request answers with the playlist as it stands after 3 s, the piece or
  not; Twitch's bursts come every 2 s, but a source of longer segments can leave Apple's player
  waiting on a playlist without the piece it asked for.

It needs no rendition reports, having one variant. Apple's player plays at low latency only when
the playlists and pieces come over HTTP/2 or HTTP/3, so from whatever terminates TLS in front of
Uroboros; over plain HTTP (the dev and compose stacks) it falls back to normal latency on the same
playlist. Delta updates (`CAN-SKIP-UNTIL`), which Apple recommends for a window over two minutes,
are not offered yet.

**Running dry.** A late burst runs a player that close dry, and going on the moment the next arrives
would leave it as dry before the one after, stalling every burst: the page holds it instead (at rate
0, so the controls still say it plays) until 3 s are buffered (`LiveRefill`,
`stream/liveRefill.ts`), a wait of a burst or two, after which it plays that much further behind. A
player making no progress at all for 8 s is reloaded: hls.js gives up on loading pieces when the
server goes away a moment (a replica restarted), though its playlist goes on. So is one that loaded
nothing at all (a reload while the server was still away, whose playlist hls.js gave up on), paused
only because its autoplay waits on data; a pause with data loaded is the viewer's, or the
browser's blocking autoplay, and left be. A reload, like a Quality switch's, swaps the video element
alone inside the same player, so fullscreen (the player's container), an open menu and the Stats
panel stay. Measured over two
minutes on Twitch: a stall or two a minute, most a burst's wait (about 2 s), the refill's longer.

**Going back to live** lands on the player's target behind the newest piece, not the newest second
(which leaves nothing buffered): the replay bar let go or a key's seek landing within a second of
it or past it (`liveTarget`), and the Live button
(`patches/@videojs__core.patch`). The Live button sits on the right, just before the settings
button (`patches/@videojs__react.patch`): its dot in the live color while playback is at live,
grey and the button muted once the replay bar took it back. The video skin's sheet has no rules
for it, so its look, the live skin's pill, is in `library/player.css`.

**Known:** in Chrome, playback sometimes pauses for 0.1–0.5 s just before a burst arrives, though
seconds are buffered, a few times in a row about once a minute; hls.js only reports it ("stalling
due to low buffer"), and the refill can't help, as nothing ran dry. The normal playlist doesn't.
Twitch's own low-latency feed (segments it lists before they are finished) would come smoother than
2 s bursts, but ffmpeg doesn't read it.

## On demand: periods and jumps

A video on demand keeps the source's timestamps, counted from its start (`ffmpeg_o:-copyts
-start_at_zero -muxdelay 0 -muxpreload 0` for yt-dlp's ffmpeg, `-copyts` and `frag_discont` for
ours), so a part's start is where it sits in the video: a Twitch VOD's clock is its broadcast's, a
minute in or more, and would label every part that late. Its playlist is an EVENT playlist of its
current period, growing until the pull ends, which is all the player knows: hls.js takes it for
live, with no length, and its time counts from the period's start. The playlist says where to start
(`EXT-X-START`): the period's start, or a jump's spot, whose audio starts there while its video
starts at the keyframe before (seconds without sound otherwise). Video.js's hls.js adapter seeks a
playlist with no end to its newest parts on the first play, ignoring that; a patch
(`patches/@videojs__hlsjs-video.patch`) leaves one that says where to start there. The view says
where the period plays from (`period.fromS`), and what is pulled counts from there. So the page
puts its own timeline and time in the player's controls in place of Video.js's (`StreamTimeline`
and `StreamTime`, in a timeline slot the Video.js patch adds to the video skin): the video's whole
length, what has been pulled shaded. A spot inside it seeks; any
other spot jumps (`POST /api/streams/{id}/jump {at}`), announced on the `uroboros_streams` channel
so the pull hears of it at once. The pull starts again there (`--download-sections "*<at>-inf"`,
starting at the keyframe before it, its kept answer loaded) as a new period. The old period plays
on until the new one's first part is stored, and only then are its parts dropped. The page asks
four times a second until the new period plays, then reloads its player on the new playlist,
mapping the player's time onto the video's through the period's start. hls.js reads a playlist with
no end only once a part, so a seek to a spot pulled since the player last read it reloads the
player there rather than seeking (the browser would hold it at the playlist's end). Either reload
is a new source (`?p=<period>&r=<reload>`, which the server ignores) in the same player and video
element, so fullscreen, the player's own, stays; the player starts a later source once that
source's metadata is in, not the old one's. A jump the
server refuses says why in a toast. A jump on a pull that had ended starts it again. Each period
records the start it answers (`wanted_s`), so a jump asked for while no pull ran, or whose first
run broke before a part, is still made when the pull goes on.

## Switching quality

The player's settings menu has a Quality submenu (`stream/streamQualities.ts`) where the source
offers more than one choice: each height it offers that this browser plays, tallest first, named as
YouTube names them (`2160p60`, `720p`: the frame rate above 30), then Audio only. A height offered
only in AV1 or VP9 shows where the browser decodes that smoothly there (asked as at the start, at
that height). Picking one sends `POST /api/streams/{id}/quality {quality, videoCodecs, at}` (`at`
where a video on demand plays now), and the page says "Switching to 720p…" until it plays. The
switch's plan comes from the stored offers (`planForSwitch`): at that height AV1, then VP9, then
H.264 of what the browser decodes there, with the variant's own audio or else the stream's; one the
source doesn't offer in a codec the browser plays is refused (409, said in a toast).

There is no Auto. Video is copied, never encoded, so a quality is a pull of that format: adapting
between them would mean pulling every one at once.

**On demand**, the person's own pull goes on where they are at the new quality, as a jump does: the
stream's quality and plan change with `wanted_from`, the pull hears it on the bus (its look compares
the quality too, so a switch at the very spot it began still moves it), and its next run asks yt-dlp
for the new height and codec from the kept answer, as a new period. The old period plays until the
new one's first part is stored, then the page loads the player on it: on YouTube 0.7 to 3 s from
the pick to playing, where it was (measured on 2026-11-30). The pull's ffprobe names the new init's
codecs exactly.

**Live**, everyone at one height shares a pull, so a switch moves the view to the pull at the new
height (`src/streams/switch.ts`), made from the current one's facts and offers when nobody watches
that height (it extracts the link afresh: a live answer's URLs don't keep). Someone already
watching there: the view moves at once. Otherwise it waits on the new pull (`next_stream_id`)
while the old one plays on, both counting it as watched, and the page asks four times a second;
asking moves it once the new pull has a part (`settleSwitch`), and the page loads the player on that
pull (`streamId`) at its live edge: about 3 s after the pick on YouTube live, the old one playing
until then, and 0.2 s where someone already watches that height. The old pull stops once nobody
watches it. A new pull that fails gives the switch up, its error on the view (`switchError`, said in
a toast), and the old one plays on. Switching back to what plays drops a switch that waits;
a broadcast that ended can't switch (409).

## Twitch ads

Twitch stitches its ads into a live stream's media playlist, so a plain pull carries them to
everyone watching it. Settings › Twitch ads (`twitchAds` in `GET`/`PATCH /api/me/preferences`;
`user_preferences.twitch_ads_skip` and `twitch_ads_proxies`, null meaning the default) has each
person choose whether their Twitch live streams skip them and through which proxy servers
(`host:port`, at most ten, tried in order). Until they choose, they skip them through TTV LOL PRO's
`chromium.api.cdn-perfprod.com:2023` and `firefox.api.cdn-perfprod.com:2023`. A Twitch live
stream (`twitch:stream`) whose person skips the ads links to an ad-free pull of its own (its key
ends in `|noads`), made with the proxies of whoever started it (`streams.ad_relay_proxies`), which
everyone joining it uses and a live quality switch keeps; someone who doesn't skip them shares the
plain pull. Other sites and videos on demand ignore the setting, and a change applies to the
streams a person starts or joins after it. The page's Reset to defaults turns skipping back on
through TTV LOL PRO's two.

Twitch decides on ads by where a session's playlists are asked from, so an ad-free pull's every run
starts a relay first (`src/twitchAds/`):

- **A clean session** (`session.ts`): yt-dlp asks for one through a proxy (`--proxy`), as Twitch's
  web player (`--extractor-args twitch:client_id=…` and a fresh `X-Device-Id`; yt-dlp's own client
  id got an ad every time, even through a proxy), and the session's first playlist fetch goes
  through the same proxy too, over an HTTP CONNECT tunnel (`proxyFetch.ts`; the proxy sees only
  the host). An ad there (a `#EXT-X-DATERANGE` of `CLASS="twitch-stitched-ad"`, or a segment titled
  other than `live`) means another try through the next proxy, three in all, then one direct (the
  web player's request sometimes has no ad without a proxy). With none clean it takes the last
  session it got, ad and all.
- **The relay** (`relay.ts`): the server polls the session's playlist directly every second and
  serves ffmpeg a playlist of its own (`relayServer.ts`: on 127.0.0.1 at a random port and an
  unguessable path, never the API's address), the broadcast's segments under its own media
  sequence, the newest 20. yt-dlp loads an answer whose one format is that playlist
  (`--load-info-json`), so ffmpeg reads the relay and fetches every segment from Twitch itself.
  The proxies carry a few playlist requests, never video, which they refuse anyway. A channel
  Twitch sends as fMP4 rather than MPEG-TS (ohnePixel's was, in December 2026) names its init
  segment (`#EXT-X-MAP`), without which ffmpeg can read none of its segments: the relay names it
  at the top of its playlist (version 6), wherever it changes, and after each discontinuity, so a
  session swapped in brings its own.
- **A swap** when a new segment is an ad (a streamer's break): the relay lists nothing more, finds
  a fresh clean session the same way and carries on from its segment after the last broadcast one
  (by `PROGRAM-DATE-TIME`), an `#EXT-X-DISCONTINUITY` between; `liveTimeline.ts` absorbs any jump
  in the timestamps. With none clean it lists the ad as Twitch sends it and searches again ten
  seconds on. An ended broadcast (`#EXT-X-ENDLIST`) ends the relayed playlist, and a run's end
  stops its relay: the next run finds a session again.

Measured on 2026-11-30 from a US connection: through the proxies with the web player's request, 9
of 10 first fetches were clean. In an hour on seven channels, 15 breaks reached a clean session; a
fresh one was found for each in 3.4 to 6.1 s (14 on the first try), clean through the whole break
13 times (twice the ad reached it a few seconds later, which a second swap handles), each still
holding the broadcast from where the break began. On the dev stack a run through the relay took 5.5
to 10 s to its first part rather than about 3, for the proxy's hops and the check, and a break's swap
took 6.5 s, playback going on. It rests on the proxies (TTV LOL
PRO's are run by a volunteer, keep IP addresses for up to 24 hours, and failed about one try in 16) and on Twitch not changing how it serves ads: when it fails the ads come back, and the stream
plays on. Proxy servers that need a login aren't supported yet.

## Watching and stopping

A view is watched while its page asks about it: `GET /api/streams/{id}` (polled four times a second
while the stream gets ready, every 2 s while a video on demand's pull runs so its timeline knows
what is pulled, every 20 s otherwise once it plays) and every playlist and part request push its
deadline two minutes on (`stream_view_live`). A poll that fails once the stream shows (a replica
restarting, the network away a moment) leaves the page and its player as they are, and the next asks
again; only one answering that the view is gone (404) ends the page. The player does the asking, on its
page and in the mini player (docs/library.md "Mini player"); as it closes it sends `DELETE` with
keepalive, which leaves it watched 15 s more, for a reload. A pull checks every 2 s whether any linked view (or one
waiting on it for a live switch) is still watched, and stops once none is.

A stream's view says its video (`video: {codec, height}`). Opened in a browser that can't play an
AV1 or VP9 stream smoothly (started on another), the page asks it as it asked at the start and
shows a notice in place of the player, "This stream is AV1, which this browser can't play
smoothly.", with Start again for this browser: a new stream with this browser's codecs.

The leader's duty (`src/streams/duties.ts`, every minute) gives a watched stream whose pull job went
missing (a replica that died) its job back and stops an unwatched one; stops an ended live stream
once nobody watches its replay; fails a view whose probe went missing as `lost`; and forgets streams
stopped an hour ago (a trigger trashes each one's `.streams/<id>/` for the reaper) and views nobody
has watched for a day.

## Checking a link

Add › Stream checks a pasted link before anything plays. `POST /api/stream-checks {url,
videoCodecs}` makes a `stream_checks` row and queues a `stream-check` job on the `probe` queue
(`src/worker/streamCheck.ts`), and the dialog asks `GET /api/stream-checks/{id}` four times a
second until it says. The job asks yt-dlp as a stream's probe does (`src/worker/streamAsk.ts`: the
person's logins, the codecs their browser decodes), a channel's page at its live link
(`probeTarget`: a YouTube channel's `/live`, a Twitch channel's own page), and records what the link
is, with the channel it belongs to:

| The check                                 | The dialog offers                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| `live`, `upcoming`                        | Just watch, or Save and watch its channel (a name, how often to check it, notify or not) |
| `offline`: a channel that isn't live      | Save channel                                                                             |
| `on_demand`                               | Download, Stream it, and Save its channel (Twitch, YouTube and Kick)                     |
| `not_a_stream`, `unsupported` or `failed` | why, and another link; saving its channel when one is known                              |

A live stream or a video on demand keeps the pull it found and yt-dlp's answer: `POST
/api/stream-checks/{id}/watch` makes a view linked to that pull at once and queues the pull with the
answer, so watching asks the site nothing more (about 2 s less on YouTube). A scheduled stream's
watch makes a probing view, which waits as any does. The limit of streams at once counts at watch,
never at check. A check answers only its person (404 for anyone else) and is forgotten after
an hour; the streams duty fails one whose probe went missing as `lost`.

Who a channel is (`src/streamChannels/identity.ts`), so saving it once covers every link to it:

| Site         | Key                                                                  | Its live link                               |
| ------------ | -------------------------------------------------------------------- | ------------------------------------------- |
| Twitch       | `twitch:<login>`, yt-dlp's `uploader_id`                             | `https://www.twitch.tv/<login>`             |
| YouTube      | `youtube:<channel id>`, its `@handle` kept as another key            | `https://www.youtube.com/channel/<id>/live` |
| Kick         | `kick:<slug>`, from the link                                         | `https://kick.com/<slug>`                   |
| another site | `url:<host and path>`, only when the link itself is live, due or not | the link                                    |

A channel's link that isn't live (yt-dlp says "not currently live") is read from the link alone: a
Twitch login, a Kick slug, or a YouTube `@handle`, `/channel/<id>`, `/c/<name>` or `/user/<name>`.
A YouTube channel saved by its handle learns its lasting id from the first check that names it,
unless its person saved that id too. A broadcast's watch link (`watch?v=`) names no channel; its
answer does.

## Channels

A person's saved channels (`stream_channels`; Streams in the side navigation, `/streams`), each
checked in the background so they hear when it goes live. `POST /api/stream-channels {checkId, name,
checkMinutes, notify}` saves the channel a check found (409 when the person
has it already under any of its keys, or the check found none). A channel live as it is saved counts
that broadcast as told, and one live or scheduled as it is saved is checked at once (for its
thumbnail). The page shows them as tiles, as the Library shows videos, live first: each tile's
thumbnail is the broadcast's image (below) or else the channel's initial, with what its last check
saw in the corner; its thumbnail and its name watch it, and its menu has Watch, Download VOD
while it is live ([Download VOD](#download-vod)), Check now, Edit and Remove.

**In the Library.** A channel live now also comes first on Library › Videos
([library.md](library.md#videos-and-audio)), as a video tile: the broadcast's image (or the initial)
with LIVE in the corner, the broadcast's title, the channel, and "Twitch · started 1 hour ago"; it
watches the stream, and its menu has Watch, Download VOD and Hide from Library. A channel's Edit has "Show in
Library while it's live" (`show_in_library`, on unless turned off), which Hide from Library turns
off.

**Checking.** Each channel is checked every `check_minutes` (1 to 1440; the app offers a minute to
an hour, 5 unless said), or never in the background (null, "When I look" in the app). A channel never checked in the
background is checked as its person looks (`checkLooked`): Streams and the Library (on Videos,
unnarrowed) ask `POST /api/stream-channels/refresh` as they open and every 5 minutes while visible,
and watching one asks for it too, each checking those whose last check is over 5 minutes old; so its
state and thumbnail are fresh whenever it is seen, at most one check every 5 minutes. The leader's live checks duty
(`src/streamChannels/due.ts`) looks every 5 s, claims each due channel of an active person with a
conditional update that moves `next_check_at` on, as subscriptions' checks are claimed, and queues
`check` on the `live` queue (key `live|<channel id>`, so Check now folds into a waiting one). A
channel's first check falls somewhere in its first interval, so many saved together don't reach
their sites together, and the queue starts one check every 250 ms, four at once on each replica.
The check (`src/streamChannels/check.ts`) asks yt-dlp about the live link with its person's logins,
at the best H.264 (it only needs to know whether the channel is live), its answers logged at debug:

| yt-dlp says                          | The channel                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| `is_live`                            | live: the broadcast's id, title and thumbnail, live since the first check to see it |
| `is_upcoming`                        | scheduled, and when it starts                                                       |
| anything else, or that it isn't live | offline                                                                             |
| a failure of another kind            | keeps what it last saw; the failure is counted, the third in a row told once        |

A broadcast's title is the one its site shows (`src/streams/liveTitle.ts`, for a stream's page and
a check's too): yt-dlp ends a live one with the time it was asked (" 2026-12-01 02:21"), which goes,
and Twitch's names the channel ("LofiGirl (live)"), so the stream's own title comes from its
description.

A site's rate limit is logged as a live check's (Admin › Health) and waited out without counting a
failure ([downloads.md](downloads.md#rate-limits)), and a site cooling down isn't asked. YouTube's
cooldown covers the whole site, downloads included: one reason the default is 5 minutes.

**Telling.** Going live files a "<name> is live" notice (kind `streams`, the broadcast's title below,
urgency high) that opens `/streams/<id>/watch`, pushed while the channel's notify switch is on; the
bell lists it either way, unless the person turned channels going live off there
([push.md](push.md#choosing), which covers every channel's pushes too), and the channel's next one
replaces it; a channel never checked in the
background tells nothing (no notice of going live, nor of failing checks), its person looking at it
already. Each broadcast is told once: the
check claims it with one update (`notified_video_id IS DISTINCT FROM` its id, and the channel wasn't
live already), so a broadcast that reconnects, or YouTube's `/live` moving between two at once, says
nothing. Each check that changes what a channel shows (its thumbnail too) nudges its person's
pages (`streamChannels` on the event stream).

**Thumbnails.** A live or scheduled channel's tile shows the image its site shows of the broadcast,
fetched by the check (`src/streamChannels/thumbnail.ts`; no other yt-dlp run, no frame grabbed):

| Site    | The image                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Twitch  | the preview yt-dlp names, at 1280x720 (`static-cdn.jtvnw.net/previews-ttv/live_user_<login>-1280x720.jpg`, about 140 KB, redrawn every 5 minutes) |
| YouTube | `i.ytimg.com/vi/<id>/hq720_live.jpg` (about 50 KB); a scheduled broadcast's own thumbnail                                                         |
| Kick    | `web.kick.com/api/v1/channels/<channel id>/thumbnail.jpeg?height=720` (about 64 KB): the API yt-dlp reads leaves its thumbnail empty              |
| others  | none: the tile keeps the initial                                                                                                                  |

Only those three hosts are ever asked, over https, with no redirect followed, within 5 s, and only
an answer under 1 MiB whose first bytes make it a JPEG, PNG or WebP is kept: a generic extractor's
page could name any address, one inside the server's network among them. The copy goes into the
media store at `.stream-channels/<id>/live.<ext>` (`live_thumbnail_key`, `live_thumbnail_at`), as a
stream's parts go under `.streams/<id>/`: a check runs on any replica, and the image is served by
whichever takes the request. A check fetches it for a new broadcast, or once the copy is 4 minutes
old (the sites redraw theirs every 5), and drops it once the channel is offline; a fetch that fails
keeps what there was and fails nothing. However a channel's row goes, a trigger puts its folder in
`storage_trash` for the reaper. Browsers load it from the app (`GET
/api/stream-channels/{id}/thumbnail`, at an address with `?v=` the time it was fetched, so each new
image is a new address): the CSP allows no other image host, and nobody's browser asks the site.

**Watching.** `/streams/<id>/watch` starts the channel's stream once (`POST
/api/stream-channels/{id}/watch`: a view of its live link at the best available, probing as any view does)
and puts the stream's page in its place, which says so if it isn't live after all.

## Routes

Every route answers only the view's, check's or channel's owner (404 for anyone else); a read-only
token can't start, leave or jump one, or check, save, change or remove anything.

| Route                                               |                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `POST /api/streams`                                 | start: 201 with the view, probing                                |
| `GET /api/streams/{id}`                             | the view, its stream's state, what is pulled; keeps it watched   |
| `DELETE /api/streams/{id}`                          | leave it                                                         |
| `POST /api/streams/{id}/jump`                       | a video on demand's jump (409 for a live stream)                 |
| `POST /api/streams/{id}/quality`                    | switch its quality: 202 with the view (409 for one not offered)  |
| `GET /api/streams/{id}/master.m3u8`, `index.m3u8`   | its playlists (409 before its first part); `?latency=low` live   |
| `GET /api/streams/{id}/init-<p>.mp4`, `seg-<n>.m4s` | its parts, unchanging (404 once deleted), and `part-<n>.<p>.m4s` |
| `POST /api/stream-checks`                           | check a link: 201 with the check, checking                       |
| `GET /api/stream-checks/{id}`                       | the check, its outcome once it says                              |
| `POST /api/stream-checks/{id}/watch`                | watch it: 201 with the view (409 with nothing to watch)          |
| `GET`, `POST /api/stream-channels`                  | the saved channels; save a check's channel (409 if saved)        |
| `PATCH`, `DELETE /api/stream-channels/{id}`         | change a channel's name, rate or notify; remove it               |
| `POST /api/stream-channels/{id}/check`              | check it now: 202                                                |
| `POST /api/stream-channels/refresh`                 | check those never checked in the background, unless within 5 min |
| `GET /api/stream-channels/{id}/thumbnail`           | its copy of the broadcast's image; 404 while there is none       |
| `POST /api/stream-channels/{id}/watch`              | watch it at its live link: 201 with the view, probing            |

## What a stream can reach

The same as a download ([downloads.md](downloads.md#what-a-download-can-reach)): yt-dlp fetches
the link from the server's own network. Our ffmpeg reads only MPEG-TS, or Matroska for AV1 and VP9,
from its pipe.

## Download VOD

A live broadcast's page has **Download VOD**, which saves the whole broadcast into the Library:
from its start, though nobody watched it, until it ends ([downloads.md](downloads.md#live-links)).
It pastes the stream's link as a download, not the stream's own parts: a live pull starts a few
segments behind live, keeps only the replay window and is deleted once nobody watches, and a
restart skips or repeats what it missed. yt-dlp instead fetches the broadcast from its site's own
copy (Twitch's VOD of it, YouTube's rewind) and follows it to its end; where the site keeps none
(Kick), the download waits for the broadcast to end and fetches its VOD then. It is an icon on the
right of the channel's row, as a watch page's actions are, and is grayed out while the person's
download of the broadcast is under way, its tooltip saying why: the view's `vod` (`vodUnderWay` in
`src/downloads/live.ts`, their requests for the stream's link) is `downloading` while one is looked
at, queued or recording, and `waiting` while one waits for the broadcast to end. Once it is done,
stopped or cancelled, it can be asked for again.

A saved channel live now has it in its ⋮ too, on Streams and atop the Library
(`apps/web/src/streamChannels/downloadVod.ts`): it pastes the channel's live link, the one a
watch of it plays, and toasts what that came to, a failure included. Each channel carries the same
`vod` for its live link (`vodsUnderWay`, one query for the whole list), which grays the row out
with the reason on a line under it. The row is grayed out too from the moment it is picked until
the list says so, each tile following its own request. While one of the channels is live, the list
is asked again as a download or a request moves on (`refreshLiveChannels`), so the row comes back
once the recording is over.

## Saving later

Not yet, but kept for it: a stream's row has the probe's video info (without the formats' signed
URLs) and its facts, and `stream_segments` with `stream_periods` are its ordered, timed parts, so a
saved stream (a video on demand as it was watched, say) is its init and parts joined with
`ffmpeg -c copy`, filed as a media and rendition.

## Not yet

- saving a stream's own parts into the library (a live broadcast is saved from its site instead:
  [Download VOD](#download-vod));
- Admin › Stats counting streams' storage;
- an on-demand pull pausing when it is far ahead of its viewer: it runs at the network's speed, so a
  video on demand is stored whole while it is watched (about 1.1 GB an hour of 1080p H.264, 4.9 GB
  of 4K AV1 at 30 fps, 11 GB of 4K VP9 at 60 fps), and deleted once nobody watches;
- blocking playlist reloads for a video on demand (a live stream's low-latency playlist has them),
  so the player hears of a new part the moment it is stored rather than at its next reload: a seek
  past the player's copy reloads the player today;
- finding why Chrome sometimes pauses just before a low-latency piece arrives;
- delta updates for the low-latency playlist (`CAN-SKIP-UNTIL`), which Apple recommends for a
  replay window over two minutes: each held reload lists the whole window today;
- a stream's probe on a queue of its own: it shares the `probe` queue with downloads' probes,
  SponsorBlock refreshes and subtitles, so a busy library makes it wait;
- one check of a channel several people saved: each person's is asked about apart, with their
  logins;
- a live switch to a height nobody watches from the probe's answer: its new pull extracts the link
  again (a second or two on Twitch), as a live answer's URLs don't keep;
- watching a saved channel from its last background check's answer, as a checked link is: it is
  asked about again;
- a notice when a saved channel schedules a broadcast, and taking a "<name> is live" notice back
  when the broadcast ends.
