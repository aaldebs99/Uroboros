# Streams

Use **Stream** to watch a link now without adding a file to your library. You can also save a
**channel** to hear when it goes live. Neither action saves the broadcast. To keep a recording,
choose [Download VOD](#download-vod) while the channel is live.

| What you want                              | Where to start                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Watch one video or live broadcast          | **Add › Stream**                                                           |
| See who's live and receive alerts          | **Streams** and [saved channels](#channels)                                |
| Keep the broadcast to watch later          | **Download VOD** or [paste the link in Downloads](downloads.md#live-links) |
| Automatically download new channel uploads | [Subscriptions](automation.md#subscribing)                                 |

## Starting

Choose **Add › Stream** (the **+** on a phone), paste a video, live broadcast or channel link and
let Uroboros check it. If you omit the scheme, it assumes HTTPS. You can also paste a link into
[quick search](library.md#search) and choose **Stream this link**, or use the Stream action on a
YouTube result.

The server starts at the best compatible quality. Playback begins when the first part is ready.
A **live** broadcast opens near the live edge. A **video on demand** has a timeline for the whole
video, even while the server is still retrieving it. Neither needs to finish downloading first.

### Checking a link

| Result                       | What you can do                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Live                         | Choose **Just watch** or **Save and watch** to follow the channel too.                                                           |
| Scheduled                    | Open the waiting page for the planned start. While it's open the server checks again within a minute, more often near the start. |
| Offline                      | Choose **Save channel** when Uroboros recognizes it. You don't have to catch it live first.                                      |
| On demand                    | Stream the video or download it. For supported sources you can also save its channel.                                            |
| Playlist or unsupported page | Open an individual video link. If there's no compatible stream, try downloading and using [library playback](transcoding.md).    |

A check is private to you and expires after an hour. Checking doesn't count against your stream
limit. Starting a stream does, even while it's loading or you're waiting for a scheduled broadcast.
When you watch a checked link, the server can reuse the format information it just retrieved
instead of making you wait for a second lookup.

### One player

Use the same [keyboard controls](library.md#player-shortcuts) as for saved videos. On a live
broadcast, clicking the picture reveals controls. Use the play/pause button, Space or `k` to pause.
The arrows move five seconds and `j` or `l` moves ten seconds. On a live stream these keys work
within the replay window. On demand they work across the whole video.

Open the player's **Stats** panel to check the quality, display size, dropped frames, buffer and
latest part download. The back link above the picture returns to the page you came from. Leaving
while playing can move the stream into the [mini player](library.md#mini-player).

## Live: the replay window

Drag the timeline to the left to watch an earlier moment. A time such as `−1:40` means you're a
minute and 40 seconds behind live. Choose **Live** or press End to catch up. Playing faster than
1× also catches up and returns to normal speed when you reach live. The player keeps a small buffer,
so “live” doesn't mean zero delay.

You can rewind only as far as the oldest part the server still has. If the first viewer joined
halfway through a broadcast, the replay window won't include the entire first half. If the broadcast
ends, you can continue watching the available replay while someone keeps it open.

The server limits replay **by storage, not time**. `UROBOROS_STREAM_REPLAY_GB` defaults to 4 GB
(decimal gigabytes) per live pull. That's roughly two hours at 4.5 Mb/s or just over an hour at
8 Mb/s. Higher bitrates leave less time. At least three complete parts remain, and old files linger
for about a minute so players with an older playlist can finish reading them.

## Low latency

**Low latency** in the player settings is on by default for live streams. Turn it **off** if you
prefer a steadier picture to being close to live, especially if Chrome pauses briefly every few
seconds. The browser remembers your choice. This changes buffering, not video quality.

Low latency plays small pieces before the server has a whole segment. That reduces delay but leaves
less time to absorb a network or storage stall. A few seconds of delay are normal. Actual delay
also depends on how often the source releases new segments. If the buffer runs dry, the player can
wait for about three seconds of media before resuming, leaving you farther behind. Choose **Live**
to catch up again.

### Apple's player

Safari and iPhones use native HLS. Apple's low-latency mode requires HTTP/2 or HTTP/3 between the
browser and the server or reverse proxy. On a plain HTTP development stack, expect normal latency
even if the switch is on.

## Switching quality

Open **Settings › Quality** in the player. The menu appears when more than one compatible choice
is available. A label like **1080p60** means a 1080-pixel short side at 60 frames per second. Choose
**Audio only** if the source offers it and you don't need the picture. There is no automatic
bandwidth-based switching.

**For a live broadcast, switching takes you back to live.** If you're watching a replay, finish
that part first. The old quality keeps playing until the new one is ready. Choosing the original
quality again cancels a pending switch. If the new quality fails, the app reports the error and
keeps the old one. You can't switch after the broadcast ends.

**For on-demand video, switching keeps your position.** A quality change or a large jump can take
a moment. Temporarily seeing the old picture doesn't mean the request failed.

The server copies the source video rather than transcoding it. It can convert audio to AAC. Live
video uses H.264. On-demand video can also use AV1 or VP9 when the browser reports smooth decoding
at the requested size. A browser using native HLS or without a suitable capability check gets
H.264. This is why the same YouTube video may offer 4K on one device and only 1080p on another.
If you open an incompatible stream from another device, choose **Start again for this browser**.

## On demand: periods and jumps

The shaded part of the timeline shows what the server has already retrieved. Seeking inside it is
usually quick. A jump outside it starts a fresh sequence of media parts, called a **period**, near
the requested time. The previous period stays available until the first new part is ready. A paused
video remains paused when you seek.

The player maps each period back to the full video's timeline. It can restart even after the source
finished transferring. On-demand playback is separate for each viewer, so jumping doesn't change
someone else's position.

## Channels

Save a channel from the link check to follow it on **Streams**. Choose a name, set **Check if it's
live** and decide whether to enable **Notify me when it goes live**. You can save an offline Twitch,
YouTube or Kick channel by its channel URL. For other sites, the server generally needs a live or
scheduled broadcast link to identify the channel.

Live channels appear first. Select the tile to watch, or use **⋮** for **Check now**, **Edit**,
**Remove** or, while live, **Download VOD**. The time shown as live can reflect when Uroboros first
observed the broadcast. A channel initial instead of a picture can mean the source hasn't provided a
usable thumbnail yet.

### Show a live channel in the library

By default, a live channel also appears above your saved videos in **Library › Videos** when no
search, tag or watched filter is active. Choose **Hide from Library** on that tile to remove it
from the feed without unfollowing. To restore it, edit the channel on **Streams** and enable
**Show in Library while it's live**. This is separate from [hiding a downloaded channel](library.md#hiding-from-the-library).

### Check frequency and alerts

The default interval is five minutes. The form offers intervals from a minute to an hour. Frequent
checks can contribute to a [site cooldown](downloads.md#rate-limits) that affects downloads too.
The first periodic check can fall anywhere in the first interval. Use **Check now** for an
immediate check.

Choose **When I look** to avoid background checks. Opening Streams, viewing the unfiltered Videos
page or watching the channel checks for stale information. Visible pages refresh roughly every five
minutes. This mode **doesn't send live or failed-check alerts**.

With background checks enabled, a new broadcast can generate one live notice. A channel that's
already live when you save it won't announce that same broadcast. A brief reconnect doesn't usually
produce another alert. A schedule alone doesn't trigger a live notification. For device alerts,
check the channel's switch and [Settings › Notifications](push.md#choosing). The bell has its own
setting. A notice can remain in the bell after the channel goes offline.

A failed check keeps the last known status. Three consecutive failures can trigger one alert.
Rate limits wait without counting as failures. Administrators can see schedule changes and check
results in [Health › Events](health.md#events).

### How the server identifies channels

Twitch uses the login, Kick the channel slug and YouTube the channel ID with the handle as an alias.
A channel saved by handle can learn its permanent ID on a later check. The server rejects duplicates
on the same account. Each person's checks run separately using their own saved site logins, never
exported cookies.

For live or scheduled Twitch, YouTube and Kick broadcasts, the server caches the source thumbnail
in shared storage. It checks only the supported image hosts, over HTTPS, without redirects. A
failed image request doesn't fail the live check. The tile can reuse the previous image until a
later check or the channel goes offline.

## Download VOD

On a live broadcast page, choose **Download VOD** to save a video of the broadcast. You can also
use the live channel's **⋮** menu on Streams or in the library. If the action is disabled, check
**Downloads**: you may already be recording or waiting for that broadcast to end.

The recording is a **separate download from the site**, not a copy of the replay window. The
server asks for the start even if you joined late. If the site doesn't provide it yet, the request
may wait for an archive. You can close the player without canceling this request. See
[Live links](downloads.md#live-links) for what **Stop** keeps, how long Uroboros waits and what
happens if no archive appears.

<a id="not-yet"></a>

### Saving later

Uroboros can't turn a previous viewing session's temporary parts into a library entry. For an
on-demand video, download the original URL while it remains available. For a broadcast you want
to keep, request the recording rather than relying on the replay window.

## Twitch ads

**Settings › Twitch ads** applies only to Twitch live playback. Skipping is on by default using
two third-party TTV LOL PRO proxies. A volunteer runs these proxies and retains IP addresses for
up to 24 hours. A proxy can see the connecting server's address and destination host. It doesn't
carry the video segments.

**Turn skipping off before watching** if you don't want your stream to use those proxies. Your
choice applies to streams you start or join afterward, not one already playing.

You can configure up to ten HTTP CONNECT proxies as `host:port`, in order. Authenticated proxies
aren't supported. **Reset to defaults** re-enables skipping and restores the default pair.
Inspect the current addresses in Settings before using them.

The server uses a proxy for session setup and the first playlist request, then retrieves video
segments directly from Twitch. It can switch sessions at an ad break. This is best effort: setup
can take longer, switching can stall, and ads can still play if no alternative is available.
Viewers who enable skipping share a separate live pull using the list from the person who started
that pull. Viewers who disable it use the regular pull.

## Watching and stopping

Leave the watch page while playback continues and the mini player can keep the stream active.
To stop watching, close the mini player or pause before leaving. Each viewer has a separate
**view**. People watching the same live source at the same quality can share a **pull**, the
server's connection to the site. Leaving your view doesn't stop playback for everyone else.

A closed view stays active for about 15 seconds to allow a reload. A tab that disappears without
signaling can take two minutes to expire. The last viewer leaving stops the pull and triggers
cleanup. If you've reached the stream limit, close unused players and allow time for this cleanup.
Closing a stream doesn't delete a saved channel or a recording.

## How fast it starts

The server checks the link and prepares a playable part. It can reuse a recent format lookup,
but the source may delay access, for example during a YouTube pre-roll. Startup depends on the
site, network, storage and how many jobs are ahead of yours. These checks share the probe queue
with download requests. There isn't a guaranteed startup time.

| Symptom                             | What to check                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| Channel isn't live                  | Choose **Check now**. A saved thumbnail or notice can outlast the broadcast.          |
| No playable version                 | Try another browser or [download](downloads.md) the video for server-side conversion. |
| Regular short pauses near live      | Turn off **Low latency**, then try a lower quality.                                   |
| Many viewers stall at the same time | Check the upstream site, server network and [storage](#when-the-store-stalls).        |
| Stream waits in the queue           | Check active views, worker capacity and whether any replica can pull streams.         |

## The pull

For operators, three settings control capacity:

| Variable                        | Default | What it limits                                                             |
| ------------------------------- | ------- | -------------------------------------------------------------------------- |
| `UROBOROS_MAX_STREAMS_PER_USER` | `5`     | Simultaneous streams per person across the server. An extra view gets 429. |
| `UROBOROS_STREAM_CONCURRENCY`   | `4`     | Pulls per replica. Zero means this replica won't run pulls.                |
| `UROBOROS_STREAM_REPLAY_GB`     | `4`     | Decimal GB of replay per live pull. Fractional values are allowed.         |

The stream queue is separate from download and transcoding slots. Allow room for **each active
quality** of a live source. An on-demand pull can run at network speed and temporarily store the
whole file, even if the viewer has only watched the first minute. The replay limit doesn't cap
on-demand storage. **Admin › Stats** isn't a measure of temporary stream usage.

### How the server delivers media

The worker pipes yt-dlp's ffmpeg output into a second ffmpeg process. H.264 travels through MPEG-TS;
AV1 and VP9 use Matroska. The second process packages fragmented MP4 for HLS playback. Video isn't
re-encoded. The server chooses compatible SDR sources, prefers stereo and converts unsupported
audio to AAC. A live pull starts several source segments behind the edge so the worker has data to
send immediately.

The worker stores initialization files and segments under `.streams/<id>/`. Every replica can serve
them. A run token prevents an old worker from overwriting its replacement's files. Segments normally
start on keyframes. The target is six seconds, with shorter initial on-demand segments. A restart
can reuse an identical initialization file. The live timeline corrects timestamp jumps, for example
when the source changes between an ad and the broadcast.

### Low-latency playlists

Live playback can start using subsecond pieces before a complete segment is ready. The playlist
with `?latency=low` includes recent pieces, a hint for the next piece and a target delay based on
how frequently new data arrives. Native Apple playback uses a stable delay for that playback and
a minimum of three seconds. The server can hold playlist or preload requests for up to three
seconds while waiting for the requested piece. Keep query parameters intact through proxies.

A media file becomes available to readers only after the writer records it in the database. This
avoids a second replica looking up a nonexistent path too early on NFS and caching the negative
result. For code-level details see `apps/server/src/streams/playlist.ts`, `growingSegmenter.ts`
and `liveTimeline.ts`.

### When the store stalls

All viewers of a pull depend on the shared store. A slow write can stop playback, then release
several parts at once. Look for **storing a stream's part failed; trying again** in worker logs.
Temporary connection failures, timeouts, 429s and server errors retry after half a second, doubling
up to eight seconds, for at most a minute. A missing bucket or denied access fails immediately.
Check [storage configuration](downloads.md#storage) and [replica health](health.md#replicas).

### Recovery and cleanup

A source that stops sending bytes for 30 seconds can trigger a restart. Time spent retrying storage
writes doesn't count as silence from the source. A live worker checks whether the broadcast has
ended before reconnecting. Three consecutive runs that store nothing fail the stream. If the
browser stops making progress, the player can reload the media without closing fullscreen.

A clean shutdown returns the pull to the queue. After a crash, another worker can reclaim it in
roughly 35 seconds. Every minute the leader checks for missing jobs, abandoned views and ended
streams. It forgets stopped streams after an hour, unused views after a day and link checks after
an hour. These records aren't an archive. See [job recovery](jobs.md#what-happens-after-a-restart).

## Routes

Stream views, link checks and saved channels are private to their owner. Other accounts receive 404.
A [read-only token](auth.md#api-tokens) gets 403 for all POST, PATCH and DELETE requests here.
That includes checking a link, starting or leaving a stream, jumping, changing quality, and saving,
checking, refreshing, editing or removing channels.
Use the [API reference](sharing.md#the-api-document) for the full schemas.

| Request                                            | Purpose                                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /api/stream-checks`                          | Inspect `url` with the browser's `videoCodecs`. Read `GET /api/stream-checks/{id}` for the result.         |
| `POST /api/stream-checks/{id}/watch`               | Start from a check. A result without playable media can return 409.                                        |
| `POST /api/streams`                                | Start a view directly. Optional `from` is in seconds and only applies on demand.                           |
| `GET /api/streams/{id}`                            | Read the state, current period and available formats. This keeps the view active.                          |
| `DELETE /api/streams/{id}`                         | Leave this view.                                                                                           |
| `POST /api/streams/{id}/jump`                      | Jump to `at` seconds in an on-demand video. Live streams return 409.                                       |
| `POST /api/streams/{id}/quality`                   | Request a quality, codecs and current position. An unavailable choice returns 409.                         |
| `GET /api/streams/{id}/master.m3u8`                | Start HLS playback. The playlist isn't available before the first part.                                    |
| `GET` or `POST /api/stream-channels`               | List channels or save one from a `checkId`. `checkMinutes` accepts 1–1,440 or `null` for on-demand checks. |
| `PATCH` or `DELETE /api/stream-channels/{id}`      | Edit or remove a saved channel.                                                                            |
| `POST /api/stream-channels/{id}/check` or `/watch` | Check now or start watching that channel.                                                                  |
| `POST /api/stream-channels/refresh`                | Refresh stale channels set to **When I look**.                                                             |
| `GET /api/stream-channels/{id}/thumbnail`          | Read the saved thumbnail, or 404 if unavailable.                                                           |

## What a stream can reach

The server, not your browser, requests the pasted URL. As with [downloads](downloads.md#what-a-download-can-reach),
it can reach services on the server's network. Restrict outbound access at the network boundary if
users shouldn't be able to reach internal services. Allow for proxy connections if Twitch ad
skipping is enabled.

[All guides](README.md)
