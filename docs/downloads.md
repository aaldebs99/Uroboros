# Downloads and storage

How a pasted link becomes a stored file in someone's library. Every replica serves HTTP and also
consumes the probe and download queues; yt-dlp runs only in those job consumers, never in a
request handler.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/downloads-dark.webp">
  <img alt="Downloads: a playlist ready to pick, and downloads queued, running, waiting out a rate limit, held for size and failed" src="screenshots/downloads-light.webp">
</picture>

## Flow

1. `POST /api/downloads {url, profileId?, intent?}` records a `download_requests` row (`probing`)
   and adds `probe|<requestId>` to the `probe` queue. Without `profileId` the default format
   profile is used. `intent: "subscribe"` (Subscriptions › Add subscription) makes a single video
   fail as `not_a_feed` rather than download: the link was for a subscription. A link typed
   without a scheme is read as https (`twitch.tv/channel` is `https://twitch.tv/channel`,
   `WebLink` in the contract), and a scheme other than http or https is refused; yt-dlp follows the
   site's redirects from there, and a video keeps the address it ended up at.
2. A replica's probe consumer probes the link with `--flat-playlist` (`src/worker/probe.ts`):
   - a **video** upserts its `media` row, creates one `downloads` row and dispatches it; the
     request becomes `queued`. A media row is keyed by extractor and video id, and a stored
     rendition is reused by anyone who asks for that video with that profile. A site's own
     extractor reports the site's id, but yt-dlp's generic extractor (a link it has no extractor
     for) reports the file or page name, which anyone can give a file of their own. So a generic
     video's id also carries a hash of its link (`meeting~<16 hex>`, `src/library/mediaKey.ts`),
     in previews and subscription listings too, and a generic page's playlist (`sources`) the
     same way: two people's `…/meeting.mp4` links never share a file, two `…/videos.html` pages
     never share a playlist, and the same link is still the same video;
   - a **playlist** becomes `choosing`, with one preview group, every entry ticked;
   - a **channel's main URL** lists its tabs, each becoming a group (Videos ticked, Shorts and
     Live unticked): current yt-dlp nests every tab's entries in the root listing, which is then
     used as it is; a tab without them (an older yt-dlp's stub) is listed on its own;
   - a group is cut at `UROBOROS_MAX_PLAYLIST_ENTRIES` (1000), and says so. Every preview listing
     passes `--playlist-items=1:<that + 1>` (the cap applies to a root's nested tabs as well), so
     a channel with thousands of videos lists in seconds instead of paging through all of them;
   - a failure marks the request `failed` with its error kind and yt-dlp's redacted stderr tail,
     which the web shows collapsed ("yt-dlp output") under the error's plain words, as it does
     for a failed download. A site that wants a signed-in account (yt-dlp's login wall: Vimeo's
     own video pages need one with current yt-dlp) is `login_required`, and a saved login the
     site refused is `login_failed`; both point to Settings › Logins ([site logins](#site-logins)).
     Credentials are always a person's own: the server has no account of its own to sign in with.
     Someone who saved cookies for the site can have the link looked at again with them
     ([Cookies](#cookies)). The Downloads page lists a failed link beside the downloads for a day
     (longer while a toast still asks about cookies for it), or
     until it is removed (`DELETE /api/downloads/requests/{id}`), as it does one waiting out a rate limit
     or looked at with cookies (`GET /api/downloads/links`, `downloads/stuckLinks.ts`): otherwise
     nothing would show it once its panel or toast is gone.
3. `POST /api/downloads/requests/{id}/queue {entryIds}` turns the ticked entries into downloads.
   Entries the person already has, or is already getting, are skipped and counted. Until then the
   preview **waits for its pick**, held a day from when it was ready (the probe sets `expires_at`
   when it writes `choosing`, so a long probe doesn't eat into it):
   - the picker saves the person's ticks as they change (`PUT /api/downloads/requests/{id}/selection
     {entryIds}`, into `selected`; null until anything changed, when the groups' own ticks stand),
     so the preview opens with them again from another tab or device;
   - a pasted playlist or channel (`intent: "download"`, not a search's results or a link to
     subscribe to) is listed by `GET /api/downloads/requests` with how many entries it has, how
     many are picked and when it goes, and the bell shows it under "Ready to pick", counted on its
     badge, until it is queued or its day is up; so does the Downloads page, whose Pick opens it
     in the picker there. The probe, a saved pick and queueing publish
     `{ kind: "requests", userId }` on `uroboros_downloads`, and the person's open tabs fetch the
     list again. This is how a playlist added from the Ctrl+K palette (or the Download a link
     dialog, which close while the link is still being looked at) is found again;
   - past its day it reads as gone at once (404, so the picker says it expired), and the leader's
     sweeper deletes it within the hour;
   - the picker's **Cancel playlist** (or Cancel channel) throws it away at once, after asking
     (`DELETE /api/downloads/requests/{id}`, `discardRequest` in `src/downloads/batches.ts`): only
     the person's own, and only while it waits for its pick (409 otherwise, since a probe still
     looking at the link would write into a missing row). Nothing of it was queued; it leaves Ready
     to pick and the bell with one `requests` event.
4. Queueing a download (`queueDownload` in `src/downloads/dispatch.ts`) snapshots the profile's
   arguments and revision on the row. If the rendition is already stored, the download is `done`
   at once and a library entry is added; otherwise it waits as `queued`.
5. **Dispatch** (`dispatchFor`): under a per-user transaction lock, a person's oldest waiting
   downloads are dispatched until `UROBOROS_MAX_ACTIVE_DOWNLOADS_PER_USER` (3) of theirs are
   dispatched and active. Dispatching adds the fetch job ([jobs.md](jobs.md)) in the same
   transaction, keyed by the **fetch key** `fetch|<extractor>|<videoId>|<profileId>|<revision>`
   (each part URI-encoded). A second add of a live key does nothing, so two people asking for the
   same video and profile at once share one fetch. Whenever a download settles, its owner's next one is dispatched.
6. **Fetch** (`src/worker/fetch.ts`): in a scratch folder of the run's own ([Scratch
   space](#scratch-space)), yt-dlp downloads with the snapshot's arguments (plus a jpg thumbnail
   and the `.info.json`), ffprobe reads the codecs, and the file and its sidecars are moved to the
   store. ffmpeg picks a demuxer by a
   file's contents, not its name, so a link serving a DASH or HLS playlist as `video/mp4` would
   make it open whatever files or URLs the playlist names (another person's stored video, an
   internal address). Every ffmpeg and ffprobe input of a downloaded or stored file (this probe,
   playback, keyframes, hover previews, cut copies) is held to the media containers
   (`-format_whitelist`, `MEDIA_FORMATS` in `packages/ytdlp/src/mediaFormats.ts`) and to its
   protocols (the file protocol for a path). yt-dlp's own ffmpeg post-processors (merge, remux,
   embed, convert, cut) get the same through `--postprocessor-args <PP>+ffmpeg_i:…` for each of
   them, plus the subtitle, image and metadata formats they read (and `concat` for the two that
   cut or join through a concat list it writes). Then one transaction records
   the rendition (`ON CONFLICT DO NOTHING`), marks every download waiting on the fetch key `done`
   and adds their library entries. The scratch folder is removed whatever happens.
7. **Failures**: `network`, `timed_out`, `unknown` and `storage` retry up to 3 attempts with
   exponential backoff (the downloads stay `running`, `attempts` counts); every other kind, or the
   last attempt, marks them `failed` with a server message and the redacted stderr tail. A
   `rate_limited` one is never a failure: it waits out the site's cooldown ([Rate
   limits](#rate-limits)). A stalled job (a replica that died mid-job) runs again; one cut by a
   replica's shutdown goes back to the queue without spending an attempt; storage keys are deterministic and the rendition
   and library inserts are idempotent, so a rerun never duplicates anything.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/pick-videos-dark.webp">
  <img alt="A pasted playlist's preview: its videos, five of seven picked" src="screenshots/pick-videos-light.webp">
</picture>

**Searching YouTube** (the web's Ctrl+K palette) is a request too: `POST /api/downloads/search
{query}` records one with `intent: "search"` whose URL is YouTube's results page for the query,
videos only (`/results?search_query=…&sp=EgIQAQ%3D%3D`, which yt-dlp lists as a playlist). The
probe lists its top `YOUTUBE_SEARCH_RESULTS` (10) with `--playlist-items=1:10` and no saved logins,
into one unticked `YouTube` group, recording no playlist (`sources`). Queueing its entries leaves it
`choosing`, so the results download one by one from the same search; it expires like any preview.

A job can also vanish while downloads still wait on it: dropped after stalling too often, or when a cancel
or a finished fetch races someone else's dispatch of the same key. The api leader's reconciler
(`src/downloads/reconcile.ts`, every minute) adds the job back, from the row's snapshot, for every
active download dispatched more than two minutes ago whose job is gone, so nobody's slots are held
by work nobody will do. An aborted fetch that someone started waiting on during the cancel retries
instead of finishing quietly.

## Rate limits

A site that answers yt-dlp with a rate limit (`rate_limited`: an HTTP 429, "Too Many Requests",
YouTube's "rate-limited", its bot check, its captcha challenge, which yt-dlp words "requiring a
captcha", or its IP block, "Your IP is likely being blocked"; no other site's captcha, since a site
that always asks for one would wait forever) puts
the site in a **cooldown** (`site_cooldowns`, by the
link's host without `www.`, `m.`, `mobile.` or `music.`; youtu.be is youtube.com;
`src/downloads/rateLimits.ts`). It lasts as long as the site said, when its message says
(`cooldownHintMs` in `@uroboros/ytdlp`: YouTube's "for up to an hour", or its "isn't available,
try again later", which means the same and which yt-dlp leaves as it is beside a captcha, "try
again in 30 seconds",
a quoted Retry-After; yt-dlp never prints the response's headers), and otherwise an estimate that
doubles with each limit in a row: 5, 10, 20… minutes, up to 2 hours, and for subtitles (which nobody
waits on to watch) 15, 30, 60… minutes, up to 6 hours. A cooldown already running longer stands,
and the first run the site answers after it ends clears the count.

While a site cools down, nothing asks it anything: a fetch, a pasted link's probe, a
subscription check and a hover preview's download ([library.md](library.md#hover-previews)) each go
back to their queue for just after the cooldown (spread over 15 s), without spending an attempt,
and a run the site limits does the same. That includes the probe a subscription check runs on a
video a filter needs (`probed` in `src/subscriptions/decisions.ts`): the check records the cooldown
and waits it out, recording nothing, rather than probing the next video. A waiting download is
`queued` with `errorKind: "rate_limited"` and `retryAt`, and a waiting link stays `probing` with
the same two; the web says "The site is limiting requests. Trying again at 14:05." A rate limit
never fails anything, however long it lasts; a person can cancel a waiting download.

Each waiting download, and each waiting pasted link or search, gets one entry in its person's bell
("Waiting: <title>", `<site> is limiting requests. It will try again on its own.`), never pushed
(`src/downloads/waitNotices.ts`). Someone who turned rate limits off in the bell gets no entry
([push.md](push.md#choosing)). It is told when the item starts waiting (its `error_kind`
becomes `rate_limited`), and tagged by the item (`rate-limit:download:<id>`,
`rate-limit:request:<id>`) and filed only if that tag isn't there, so the passes that wait out the
cooldown never file it again or mark it unread, even for someone who cleared their bell meanwhile;
a fetch several people wait on tells each of them. A download stored without its subtitles, which
the site limited (or whose cooldown was running), tells each of its people once too ("Subtitles
waiting: <title>", opening the video in their library; tag `rate-limit:subtitles:<id>`).
Subscription checks and hover previews hold nobody's item, so they tell no one.

Every limit a site answers with is also logged for the admin (`rate_limit_events`, kept a week):
the kind of work it held, yt-dlp's message, the video and the cooldown it set. Admin › Health shows
the log and the cooldowns ([health.md](health.md#rate-limits)).

**Subtitles** have a cooldown of their own (`subtitles`), since YouTube limits its caption files
apart from its videos. They are fetched apart from the media anyway (a fetch's subtitle step,
[library.md](library.md#subtitles-and-chapters)), so a limit on them never costs the video: the
video is stored at once, with whatever tracks came before the limit; while that cooldown lasts,
fetches ask for none (a video with no track its profile wants holds nothing back); and each such
video gets a `subtitles` job on the probe queue for just after the cooldown, one per choice of
languages (key `subtitles:<media id>:<languages>:<auto|own>`, `src/worker/subtitlesJob.ts`), so two
profiles' languages wait apart. The job carries the fetch's choice and pacing (one queued before
profiles had subtitles fetches English with automatic captions); it asks for the video's details
anew (`fetchInfoFile`, at most 2 minutes, signed in as the fetch's earliest waiter), picks the
tracks still missing from them as the fetch would, fetches them from those details, and stores and
indexes them. A shutdown that cuts a fetch's subtitles short stores the video all the same and
queues their job at once, telling nobody, rather than download the video again elsewhere. A limit on the details is the site's (`site` cooldown), one on a track the
subtitles'. yt-dlp asks YouTube for subtitles while impersonating a browser, through curl_cffi,
which the image carries beside it (`scripts/image/requirements.txt`). Without it yt-dlp warns that
no impersonate target is available and asks as a plain client, which YouTube answered with a 429
every time. Its machine translations (`tlang`) are never asked for: YouTube refused them with a 429
for days on end (2026-12), and the subtitle cooldown they kept at its cap held back every video's
subtitles.

## Large downloads

A download yt-dlp expects to be larger than `UROBOROS_LARGE_DOWNLOAD_BYTES` (30 GiB; 0 never asks)
waits for its owner's OK before it is fetched, however it started: a pasted link, entries ticked
in a preview, a subscription, MCP or a retry.

The size is yt-dlp's own, at the one moment it is known for every way in: a fetch's run prints it
(`--print before_dl:`, the `size` line in `@uroboros/ytdlp`'s progress protocol) once it has picked
the profile's formats and before it downloads a byte of them. It is `filesize` for one file and
otherwise `filesize_approx`, which for a merged pick (`bv+ba`) is the parts' sum. A link's probe
can't say it: it runs without the profile's `--format`, and a preview's or a subscription's
entries carry no formats at all. A video yt-dlp can't size (a live stream, some HLS) goes ahead.
A download held for its broadcast's end ([Live links](#live-links)) is held the same way.

When the size is over the limit and nobody waiting on the fetch has said yes, the run is stopped
there (as a cancel stops one: the process group killed, the partial files removed) and every
download waiting on it is **held** (`src/worker/sizeHold.ts`): back to `queued`, undispatched,
with `size_held_bytes` and `size_held_at`. The job ends without failing or spending an attempt,
each owner's freed slot goes to their next download, and each owner is told: a `downloads`
notice, "Large download needs your OK" ("Video is about 34.2 GB, over the 30 GB limit"), filed in
their list and pushed, unless they turned large downloads off there ([push.md](push.md#choosing)),
whatever a subscription's own switch says, since the download waits on them. Dispatch passes held
downloads by. Every open page of theirs also asks in a toast that stays until they answer or dismiss
it, on whichever device ([push.md](push.md#asking)). Someone already held is asked and told once:
another person wanting the same video runs the fetch again, which leaves their hold as it was.

The Downloads page shows a held download as "Needs your OK" with the estimate, the limit (its
`sizeHold` in the contract), Download anyway and Cancel. Download anyway
(`POST /api/downloads/{id}/confirm`, MCP's `confirm_download`; 409 for a download not held) sets
`size_ok_at` and dispatches it, and a fetch with a confirmed download waiting on it is never held,
so everyone else waiting on that file gets it too. Retrying a held download that was cancelled
asks again, unless it was confirmed before. Raising the limit, or setting it to 0, lets go of the
holds it no longer makes: the leader's reconcile (`releaseHolds` in
`src/downloads/reconcile.ts`, at once when it starts and then every minute) dispatches them, and
their fetch asks yt-dlp the size anew.

## Live links

A link to a live broadcast is saved whole: from the broadcast's start, though nobody watched it,
until it ends. The stream page's **Download VOD** ([streams.md](streams.md#download-vod)) pastes
the stream's link; a live link pasted on Downloads, by MCP or anywhere else goes the same way.

**From its start.** A pasted link's probe passes yt-dlp `--live-from-start`, and so does every
fetch (yt-dlp ignores it for a video that isn't live). Twitch answers with the broadcast's VOD,
which it records while live (the channel's newest video published since the broadcast began; its
link, `twitch.tv/videos/…`, is what is queued, under its own id), and ffmpeg reads it from its
first segment as it grows; YouTube answers with the broadcast's rewind (at most its last 120
hours: a 24/7 stream reaches that far back). The fetch follows the broadcast until it ends, then
files it as any download. Its title loses the time yt-dlp adds to a live one
(`broadcastTitle`).

**Recording.** yt-dlp says a pick is live on its `size` line (`live_status`), and then nothing
until the end, so `@uroboros/ytdlp` reports what the run's folder holds every 5 s as `recording`
progress; the Downloads page shows "Recording" and "2.4 GB so far". A recording's time limit is 48
hours (`LIVE_TIMEOUT_MS` in `src/worker/fetchLive.ts`), not a download's 6; reached, it stops as
**Stop** does. Stop (`POST /api/downloads/{id}/stop`; 409 unless the download's progress says
`recording`) asks the replica running the fetch, over `uroboros_cancel` with `keep`, to stop it:
yt-dlp alone is sent SIGINT (as Ctrl+C; its process group would make ffmpeg fail the run), finishes
the file, and the fetch stores and files it as if the broadcast had ended, for everyone waiting on
it. Cancel still throws a recording away. A recording stopped early (by Stop or its limit) is a
part of its broadcast, not its VOD, so its rendition is kept under a revision of its own
(`stoppedRevision` in `src/worker/fetchLive.ts`), which no download's fetch key names: a later
download of the broadcast (Download VOD again, someone else's, a retry) records it anew instead of
taking the part for the whole, and once that copy is stored it takes the place of each person's
entry for the stopped one (`supersedeStopped`: their tags and progress carried over, one entry
left). A stopped one nobody keeps is reaped as any rendition without entries. A recording counts
against its owner's active downloads while it runs. A shutdown cuts it as any fetch (back to the
queue, no attempt spent), and the next run records again from the start, fetching the past anew.

**Details.** yt-dlp writes a video's details (its `.info.json`) before it fetches a byte, so a
recording's are its broadcast's as the recording began: its length and chapters so far, a live
title ending in the time it was asked, and on Twitch no thumbnail, which it makes only once the
broadcast is over. Once a recording ends, or is stopped, the fetch asks its site for the details
again (`finishedDetails` in `src/worker/filedDetails.ts`: `--skip-download`, with its thumbnail,
signed in as the fetch is) and files the media from that answer, which its subtitles are picked
from too. Its length is its file's, which is what was recorded, and its chapters are those that
begin before the file ends, the last ending there; a live title loses the time
(`broadcastTitle`). When the site can't answer (a failure, a rate limit, two minutes gone, a
shutdown) or answers for another video (the link a channel's, live again with a new broadcast),
the details it began with stand, held to the same length and chapters; a recording
still without a thumbnail gets a frame of the file ([library.md](library.md#subtitles-and-chapters)).

**When it can't be fetched from its start.** A site that keeps no VOD or rewind of the broadcast
(Kick never does; a Twitch channel whose VODs are off, or whose VOD isn't made yet) fails the
probe (`notFromStart`); and yt-dlp sometimes answers a live Twitch channel with another, finished
video of it, a highlight published since the broadcast began (`wrongVod`). Either way the request
**waits** for the broadcast to end (`src/worker/liveRequest.ts`): `waiting`, with the broadcast's
own link (`watch?v=…` rather than a channel's `/live`) and when it began (`live_since`), its probe
job back in the queue every 5 minutes without spending an attempt. Each look asks for the start
again (a VOD that has appeared since is recorded from the start after all); once the link says the
broadcast is over, a video's own link is downloaded as it is, and a channel's (Twitch, Kick) finds
the broadcast's VOD as the newest of its channel's (Twitch's past broadcasts, Kick's videos),
dated at most a minute before the broadcast began. With none, or still live after two days, the
request fails ("the broadcast left no VOD") and its person is told. Downloads lists the waiting
links under "Waiting for broadcasts to end" (`GET /api/downloads/broadcasts`); Discard
(`DELETE /api/downloads/requests/{id}`) stops waiting.

**When a recording fails.** A live fetch's last failed attempt doesn't fail its downloads: they are
held for the broadcast's end (`holdForEnd`), as a large download is held: `queued`, undispatched,
with `end_wait_since`, their slots freed and each owner told ("Recording stopped"). An `end-check`
job on the probe queue asks every 5 minutes whether the broadcast is still on; once it is over (or
after two days) it lets them go, and their next dispatch fetches the VOD as a new fetch, with every
attempt. Dispatch passes held downloads by.

**Storage.** A recording's file grows in the fetch's scratch folder until the end, so under S3 it
sits on a tmpfs in compose ([Scratch space](#scratch-space)) and a file over about 48 GiB can't
reach S3 at all (5 MiB parts, 10,000 of them); a filesystem library holds it on its own disk.

## Refetch

A video already stored is fetched again only by **Refetch** ([library.md](library.md#versions)) or,
for a subscription's new YouTube video, by the automatic check for a better copy
([automation.md](automation.md#a-better-copy-when-youtube-finishes-processing)): asking for it
again otherwise takes the stored copy. Each fetch records its copy's source
fingerprint as it stores it (the formats yt-dlp chose, their exact sizes, YouTube's `lmt`, and a
single-file format's ETag and Last-Modified, asked of its server with yt-dlp's headers for the
first byte, while the links are fresh); a refetch compares it with what the site would hand over now
and fetches only when that differs. A refetch's download is queued under a revision
of its own (`<revision>~v-<time>`) and a fetch key no other download shares, carries the entry it is
for (`downloads.version_for_entry_id`), and settles as that entry's new version rather than an entry
of its own. A later download of the same profile revision takes the newest copy stored under it or
its versions (`storedRendition`, the fetch's `storedCopy`).

## Cancel and retry

Cancelling marks that person's download `cancelled`. Only when no other active download waits on
the fetch key is the fetch stopped: a waiting job is removed, a running one gets a message on the
`uroboros_cancel` channel ([jobs.md](jobs.md)), and the replica running it aborts (yt-dlp's process
group is killed and its partial files removed). Retrying a failed or cancelled download queues it again from scratch.
Members act on their own downloads; admins on anyone's.

### Cancelling a playlist

A queued playlist or channel whose videos still wait or download is listed on Downloads, under
"Downloading from playlists" (`GET /api/downloads/batches`, `listBatches`: the person's own
requests in `queued`, not a single video nor a search's results, with how many wait, are done and
failed). **Cancel the rest** cancels every one of its videos still queued or running together,
after asking (`POST /api/downloads/requests/{id}/cancel`, `cancelBatch`): one statement, then each
fetch nobody else waits on is stopped as above, the person's next downloads are dispatched, and
one `requests` event refreshes their open tabs (rather than one per video). What already downloaded
stays, a failed one stays failed, and each cancelled one can be retried on its own. Like a single
cancel, it sends no "ready" notice for the videos that finished.

## Live progress

The replica running a fetch publishes progress and state changes on the `uroboros_downloads`
channel ([jobs.md](jobs.md)).

- **How often.** Progress goes out at most twice a second per fetch, plus at every phase change
  (downloading, merging, postprocessing, storing). Only one write is in flight at a time, and a
  newer value replaces any still waiting.
- **What the video is.** yt-dlp has written the `.info.json` and the thumbnail by its first progress
  line for the video itself, so the fetch files them then (`src/worker/earlyDetails.ts`), without another request to the
  site, and tells the people waiting: a `Download`'s `video` has the channel, length and thumbnail
  (`GET /api/downloads/{id}/thumbnail`, its owner's alone) for the Library's tile
  ([library.md](library.md#videos-and-audio)). A video that has its thumbnail keeps it. This is best
  effort: the finished fetch files them again, and the reaper takes those of one that never finishes.
- **For page loads.** The latest progress is kept for a minute in the unlogged `download_progress`
  table, which the leader sweeps.
- **The stream.** Every replica's listener feeds `GET /api/downloads/events` (`src/downloads/sse.ts`),
  which streams `DownloadEvent`s for the caller's downloads (`?all=true`: everyone's, admins only),
  a `notice` event whenever the caller's notification list changes, a `previews` event whenever
  their hover previews being made change ([push.md](push.md#the-list-in-the-app)), and a `library`
  event when an upload of theirs is filed ([uploads.md](uploads.md)).
- **The library keeps up.** A download reaching `done`, or a `library` event, fetches the library's
  lists again (the grid, a channel's videos, the search palette, the channels), so a new video
  shows up where the person is looking without a reload. Only the lists on screen fetch at once,
  and one already fetching starts over, since its answer may predate the change.
- **One stream per browser.** The web app follows the caller's stream from the shell, for the bell
  and the Downloads page alike, and only in one tab: a browser allows about six HTTP/1.1
  connections to one origin, so the tab holding a Web Lock streams and passes every message to the
  others over a BroadcastChannel, and the next tab takes over when it closes
  (`apps/web/src/api/liveEvents.ts`). The admin's everyone view opens a stream of its own.
- **Dropped streams.** When the listener reconnects, every open stream ends, since events may have
  been lost meanwhile. The web app refetches whenever its stream drops, or another tab takes it
  over.
- **What is active.** `GET /api/downloads?active=true` lists only the queued and running downloads,
  which the bell starts from.

## Format profiles

yt-dlp presets (`format_profiles`, `src/downloads/profiles.ts`): a format selector, a container to
merge into and a preferred video codec, or audio-only with an audio format, and extra arguments from the wrapper's allowlist (each value checked against its flag's pattern, and the pacing ones
bounded: `--limit-rate` at least 100K, retries at most 50, sleeps at most 300 s, and no
`--throttled-rate`, whose re-extraction loop sleeps again on every pass. The floor still lets a
download of more than about 2 GB, or one from a slow server, run into the 6-hour fetch timeout,
holding one of its owner's slots until then; checked by the
server with `@uroboros/ytdlp/flags` when saved, and
again when the job runs), and its subtitles. Subtitle flags are not among the extra arguments
(`--write-subs`, `--sub-langs`, `--embed-subs` and the like are refused with "subtitles are set in
the profile's Subtitles settings", and `--extractor-args`, whose one allowed value served them, as
not allowed; `RETIRED_FLAGS`): the server fetches subtitles apart from the media, and a media run
asking for them would turn a refused subtitle into a failed download.
A profile saved with one before still runs and edits, without it (`withoutRetiredFlags`).
`revision` hashes the file-shaping arguments, and renditions are keyed by
profile and revision, so editing a profile makes new downloads fetch a fresh file instead of
reusing one made with the old arguments; files already in libraries stay.

Settings › Profiles shows a profile as plain choices (`apps/web/src/settings/profileShape.ts`), and
writes the selector from them:

- **Quality**: best available (`bv*+ba/b`) or up to 4K, 1440p, 1080p, 720p, 480p or 360p
  (`bv*[height<=N]+ba/b[height<=N]`). A selector the form doesn't write stays under Advanced, in
  place of the quality, beside the extra arguments.
- **Video codec** (`video_codec`): any, AV1, VP9, H.265 or H.264, preferred among copies of the same
  resolution. The highest resolution still comes first, and a video without the codec gets the
  closest one yt-dlp ranks: the profile restates yt-dlp's own order with its codec in it,
  `--format-sort=lang,quality,res,fps,hdr:12,vcodec:<codec>,channels,acodec[:<audio>]`. YouTube
  offers AV1 and VP9 up to 4K and H.264 only up to 1080p, and no H.265 at all, so an uncapped H.264
  profile still gets VP9 at 4K there.
- **Container** (`merge_format`): any, MP4, MKV or WebM, the format the video and audio are merged
  into; a site that serves one ready-made file keeps its container. MP4 prefers AAC audio, which
  plays wherever MP4 does, and WebM Opus, the only one it holds besides Vorbis. WebM holds only AV1
  or VP9 video, so the server refuses H.264 or H.265 with it, and the form doesn't offer them.
- **Audio only**: the audio format (Opus, M4A, MP3, FLAC or WAV). The lossy ones take stereo first:
  yt-dlp ranks a format's channels above its codec, so a bare `ba/b` takes a 5.1 track where one
  is offered (YouTube's AAC 5.1), and converts it. Opus and M4A take the site's own when it has
  one, so nothing is converted (`ba[acodec=opus]/ba[audio_channels<=2]/ba/b`,
  `ba[ext=m4a][audio_channels<=2]/ba[ext=m4a]/ba/b`), and MP3 the best stereo
  (`ba[audio_channels<=2]/ba/b`). FLAC and WAV, which hold surround, take the best audio (`ba/b`).
  A profile saved with another selector keeps it, shown under Advanced.
- **Subtitles** (`subtitles_enabled`, `subtitle_langs`, `auto_captions`; `ProfileSubtitles` in the
  contract): download them or not; the languages, picked by name from those YouTube captions in
  and shown as chips (a code each, 1 to 16, which takes its regional variants: `en` takes
  `en-GB`); and whether a language without the video's own subtitles takes the captions of what is
  spoken in it (automatic captions). New profiles and the built-ins take English with automatic
  captions, the defaults of the server-wide `UROBOROS_SUBTITLE_LANGS` and `UROBOROS_AUTO_SUBTITLES`
  they replaced (a server that set those keeps them no more). Which tracks that fetches is in
  [library.md](library.md#subtitles-and-chapters). Subtitles are the video's, not the file's, so
  they stay out of `revision`: changing them applies to later downloads and fetches no file
  again. A download queued with them keeps the choice it was queued with (`args`), and one queued
  before profiles had them fetches English with automatic captions.

- **Built-ins** (`user_id` null) are everyone's to start with. None of them marks or cuts
  SponsorBlock segments: what a person's player shows and skips is their own setting, Settings ›
  SponsorBlock ([automation.md](automation.md#sponsorblock)):
  - "Best available" (the default), "Best up to 1080p (MP4)" and "Up to 720p (MP4)", the smaller
    one for phones and tight storage, each AV1 in MP4 with AAC audio at the height its name says
    (AV1 is yt-dlp's own first choice; the MP4 makes the file play outside browsers too);
  - "Audio only (Opus)": the site's own Opus, kept as it is when there is one;
  - "Music (MP3)": VBR best (`--audio-quality=0`) with metadata and cover art embedded;
  - "Podcasts (M4A)": AAC with metadata and chapters embedded.

  The three audio ones write the form's selectors above, so they take stereo first, since 0.1.6
  (`20261128022852_audio_presets_stereo.sql`). Nobody edits a built-in in place, an admin included:
  an edit makes a person's own copy (below), which keeps the selector it had. So that migration's
  check of each row's seeded revision only spares a built-in changed by hand in SQL; its comment's
  "an admin has edited" means that.

  A person may change them, for themselves alone (`src/downloads/profileEdits.ts`): editing one
  makes it a profile of their own (copy-on-write: a new row, the built-in hidden from them in
  `hidden_profiles`, their subscriptions and default moved to the copy), and deleting one hides it
  from them. Everyone who keeps a built-in shares its fetches and files.

- **Personal profiles** belong to one person, who alone sees and uses them (Settings › Profiles);
  anyone else's, or a built-in someone hid, is 404 on the profile routes and 400 as a download's or
  subscription's profile. A name is unique among the profiles a person sees; two people may share
  one. A profile of one's own that downloads, subscriptions or library files use cannot be deleted,
  nor a built-in the person's subscriptions follow, nor anyone's last profile.
- **A default per person**: `PUT /api/format-profiles/default {profileId}` picks any profile they
  see (`user_default_profiles`); without one, the built-in default if they kept it, else their
  first. A download or request without a profile uses it, and `GET /api/format-profiles` marks it
  `isDefault` for the caller.
- **Reset to defaults** (Settings › Profiles, `POST /api/format-profiles/reset`, answering the list
  as `GET` does) brings back every built-in the person deleted or edited and the built-in default,
  deleting their `hidden_profiles` and `user_default_profiles` rows. Their own profiles stay, and
  their subscriptions with them; one that shares a built-in's name (an edited copy that kept it) is
  renamed `<name> (yours)`, or `(yours 2)` and on, within 64 characters, so names stay unique.

Fetches and files are shared by profile and revision, so people on a built-in share them; a
personal profile's files are its owner's. Deleting an account removes its profiles with its
downloads and subscriptions; its files keep no profile (`renditions.profile_id` is set null) and,
referenced by nobody, go to the reaper.

## Storage

`UROBOROS_STORAGE` picks the backend (`src/storage/`); both pass one contract test suite and
store every file under the same key, made from its ids alone (`src/storage/keys.ts`,
`src/uploads/keys.ts`): `media/<mediaId>/<profileId>-<revision>.<ext>`, with `thumbnail.jpg`,
`info.json` and `subs/<lang>.vtt` beside it, and an upload's `upload.<ext>` and
`thumbnail-<tag>.<ext>`. A video's title or channel, the site renaming either, or a person's own
details ([library.md](library.md#your-own-details)) never move a file, and a library copies
between the backends unchanged ([below](#moving-between-s3-and-a-filesystem)). A key the reaper has yet to delete is never given to a new file,
which its pending delete would take: a rendition fetched again within the reaper's grace goes to
`<profileId>-<revision>.2.<ext>`, and on (`freeKey`).

- **s3**: any S3-compatible service (RustFS locally and in tests, never MinIO). The bucket must
  exist (compose's `rustfs-init` creates it).
- **filesystem**: the keys as relative paths under `UROBOROS_STORAGE_ROOT`, on a volume the
  replicas share. Writes go to a temp file and are renamed into place, and a delete removes the
  folders it leaves empty, never a top-level one (`media/`, `.streams/`, `.transcodes/`). Those
  would otherwise come back with whichever replica writes next, and over NFS a replica that found
  one missing keeps missing it, and every file under it, for up to a minute (its client's negative
  lookup cache): the first stream or playback after a quiet spell would be 404 there. An earlier
  release's top-level channel folder stays too, empty. Earlier releases named files from each
  video's details
  (`UROBOROS_STORAGE_LAYOUT`); a library from one keeps those files where they are, since every
  row stores its file's path, and only new files take the keys above. A video fetched again
  stores its thumbnail, `.info.json` and subtitles under those keys, and its old ones go to the
  reaper ([automation.md](automation.md#the-reaper)).

`GET /api/library/{id}/file` streams the file with range support, named
`<title>.<ext>` (not its stored key); with `UROBOROS_S3_PUBLIC_URL` set it redirects to a URL presigned
against that endpoint for 15 minutes instead. `GET /api/library/{id}/thumbnail` serves the
thumbnail. Removing a library entry deletes the row only; the reaper deletes a file once no entry
has referenced it for a day ([automation.md](automation.md#the-reaper)). Every stored file's size
is recorded beside its key, for Admin › Stats ([library.md](library.md#stats)).

Pasted links and new uploads dispatch before a subscription's backfill (`downloads.priority`), and
every YouTube download keeps its SponsorBlock segments for each person's player to show or skip by
their own setting ([automation.md](automation.md#sponsorblock)).

### Moving between S3 and a filesystem

`storage copy` (`src/storage/copyMain.ts`, `/app/storage.mjs` in the image) copies every file a
row points at from the store this process's settings name to the store a settings file names,
under the same keys: renditions, thumbnails, `.info.json` files, hover previews and their scrub
previews' grids, subtitles, uploads being filed, saved copies and live channels' thumbnails
(`referencedKeys`, `src/storage/copy.ts`). A stream's parts and playback segments are left, being
short-lived and in no row. The settings file holds the target's lines as `.env` would (`UROBOROS_STORAGE=filesystem`
and `UROBOROS_STORAGE_ROOT`, or `UROBOROS_STORAGE=s3` and the `UROBOROS_S3_…` ones). A file the
target already holds at the same size is left, so a second run copies only what came since; each
copy is checked for its size. A file from S3 passes through the target's work dir, so on a
filesystem it is renamed into place. `--dry-run` only counts what would be copied, and
`--concurrency N` copies N files at once (4). It never deletes from either store, and refuses a
target that is the source, or a target folder that isn't there (in a `compose run`, most likely
one not mounted). A key a row points at that the source doesn't hold is listed, not a failure.
Exit codes: 0 done, 1 a file failed (each is named) or the database or a store couldn't be
reached, 2 usage or settings.

To move a library:

1. Write the target's storage settings to a file. With compose, whose `uroboros` always has the
   bundled RustFS and the `media-data` volume at `/media`, S3 to the volume is
   `UROBOROS_STORAGE=filesystem` and `UROBOROS_STORAGE_ROOT=/media`; the volume to RustFS is
   compose's `UROBOROS_S3_*` lines with `UROBOROS_STORAGE=s3`.
2. Copy while Uroboros runs, from the same image (with compose below; elsewhere a Kubernetes Job,
   or `kubectl exec` into a replica). A folder target must be mounted where its
   `UROBOROS_STORAGE_ROOT` says, writable by uid 65532.

   ```sh
   docker compose run --rm -v ./target.env:/target.env:ro uroboros \
     node /app/storage.mjs copy --to /target.env
   ```

3. Let uploads in progress finish (or cancel them), then stop Uroboros
   (`docker compose stop uroboros`): streams being watched end there.
4. Run the same command again. It copies only the files stored since the first run.
5. Put the target's settings in `.env` in place of the old ones, and start Uroboros.

The old store keeps every file until you delete it, so going back before anything new is stored
is only putting the old settings back; later, it is the same steps the other way. A file the
reaper deleted from the source during the first run stays in the target with no row pointing at
it. A file over about 48 GiB can't reach S3, here as for a download: `put` sends 5 MiB parts and
S3 takes at most 10,000.

### Saving a file

Save is a plain download link to the file (`GET /api/library/{id}/file`, a copy's `GET
/api/exports/{id}/file`, a public link's file) everywhere but the installed iPhone or iPad app.
There, following a link to a file hands the app's only page to iOS's file view ("Open in…"), and
a home-screen app has no browser chrome to leave it by: the person must force-quit the app (WebKit
bug 290847; the `download` attribute doesn't stop it for a video). A window the app opens is no
way out either: iOS shows it as an in-app Safari sheet, which can't download a file and shows a
blank page. So in that app (`savesInWindow`, `apps/web/src/library/saveInWindow.ts`) Save hands
the file to Safari itself, through its `x-safari-https:` scheme (iOS 17 and later; undocumented,
so it may change), where Safari's downloader saves it to Files › Downloads and the app stays as it
was. An app still in front 1.5 s later (an older iOS) says it couldn't open Safari. iOS has no
`x-safari-http:`, so on an http address (a LAN install) Save stays the plain download link, and
iOS's file view takes the app over as before.

Safari doesn't have the app's cookies (iOS gives a home-screen app its own storage), so what it gets
is a **save link**, which needs none. `POST /api/library/{id}/save-link` (an entry the caller sees,
own or shared) and `POST /api/exports/{id}/save-link` (a finished copy of theirs) answer 201 with
`{ url, expiresAt }`, a URL under `/api/public/saves/{token}` that works for an hour, for any
number of requests (the downloader resumes with ranges). The app chooses the token itself (`{
token }`, 32 random bytes in base64url; 409 if it is taken), so it knows the link inside the tap
and hands it to Safari at once, registering it alongside with a request kept alive as Safari puts
the app away; a link Safari asks for before it is registered is waited for up to 1.5 s. Without a
body the server picks the token. Only the token's SHA-256 is stored (`save_links`); every use
checks access again as its person, so a share revoked since stops it, and serves exactly what the
file route would (ranges, or the presigned redirect). The leader's sweeper deletes expired links. A
public link's file needs no session, so it is handed to Safari as it is.

A clip ([sharing.md](sharing.md#clips)) saves from Copies to save like any copy, and a clip shared
on its own from `GET /api/clips/{id}/file` (or its link's `…/clip/file`). In the installed iPhone app
a clip shared with someone saves through a plain link: save links resolve a copy as its own
person's, so a recipient's Save hits iOS's file view, as on an http address.

## Scratch space

yt-dlp and ffmpeg need a real folder for a download's parts, their merge and any post-processing:
a bucket can't hold a file still being written. Every job that downloads or encodes (a fetch,
held-back subtitles, a hover preview, a copy without sponsors) works in a folder of its own run in
the work dir, `<label>.<12 hex>` (`src/worker/scratch.ts`), removed when the run ends, however it
ends.

`UROBOROS_WORK_DIR` names the work dir. Unset, it is `.uroboros-work` in the storage root with
filesystem storage: on the library's own disk, a finished file is renamed into place
(`MediaStore.move`) rather than copied, so it is written once, and scratch has the volume's room
rather than memory. With S3 it is `$TMPDIR/uroboros-work` (a tmpfs in compose), and the file is
uploaded to the bucket. A work dir on another disk than the library works too; its files are
copied.

The work dir may be shared by every replica and outlive a restart, so no two runs share a folder:
a run that lost its job to another ([jobs.md](jobs.md)) may still be writing in its own. An open
run touches its folder every 5 minutes, and every replica, as it starts and every 15 minutes,
removes the run folders untouched for an hour, which only a replica that died mid-job leaves.
Saved logins' `.netrc` and the cookie copies never go there; they stay in the process's own temp
folder.

## JavaScript challenges

YouTube serves some formats only after a JavaScript challenge. The image installs yt-dlp's
`[default]` extras, which include the yt-dlp-ejs solver scripts, and every probe and download runs
with `--js-runtimes node:<the server's own node>`, so the solver runs on the Node 24 already in the
image (no Deno needed).

## Site logins

People save a username and password for any site yt-dlp can sign in to, under Settings › Logins
(`/api/me/site-logins`, cookie sessions only: an API token is refused). The sites are the pinned
yt-dlp's netrc machine names, generated into `packages/contract/src/generated/loginSites.ts` by
`mise run gen:login-sites`; the image smoke test fails while the committed list differs from the
image's yt-dlp, so a yt-dlp bump regenerates it. Two sites with a machine name are left out:
YouTube, which takes cookies only, and Twitch, whose password sign-in is gone. yt-dlp posts a
saved Twitch login to `passport.twitch.tv/login` before every Twitch extraction, that endpoint
answers 502 to every request, and so a saved Twitch login failed every Twitch link (yt-dlp's
Twitch extractor takes an account only as its `auth-token` cookie, which Uroboros doesn't keep).
The saved ones were deleted (`20261201060508_drop_twitch_logins.sql`), and a login saved for a
site the list no longer has is ignored: never listed, never handed to yt-dlp.

- **At rest:** one `site_logins` row per person and site. The password is sealed with AES-256-GCM
  (`src/secrets/seal.ts`; nonce, ciphertext and tag, with the owner and site as additional data)
  and never leaves the server. Without `UROBOROS_SECRETS_KEY` saving is off (409) and the jobs use
  no logins; a changed key leaves old rows unreadable, listed as such for their owner to enter
  again. There is no key rotation.
- **The key:** `UROBOROS_SECRETS_KEY` is any passphrase of 8 or more characters, stretched into the
  32-byte key with argon2id (19 MiB, 2 passes, a fixed salt; `src/secrets/key.ts`) once when a
  process starts. The stretching makes each guess slow, but a short passphrase is still only as
  safe as it is hard to guess for someone holding a copy of the database, so use
  `openssl rand -hex 32`. A value in the older form, 32 bytes of standard base64 (44 characters
  ending in `=`), is used as the key itself, so the logins saved under it keep opening.
- **Whose logins a run uses:** a probe signs in with the requester's logins (a channel's tab
  probes too), and a subscription's listing and full probes with its owner's (`withLoginsOf`,
  `src/worker/logins.ts`). A fetch is shared, so right before each attempt it takes, per site, the
  login of the earliest-waiting person on its fetch key who has one (`loginsForFetch`). Like a
  shared rendition, the file then serves everyone waiting.
- **How yt-dlp gets them:** the wrapper writes the run's logins to a private `.netrc` (mode 0600,
  in a fresh temporary directory removed afterwards) and passes `--netrc --netrc-location`, so
  each extractor looks up its own site and no password is on the command line. Values are quoted
  netrc tokens (no control characters allowed), and each saved password is scrubbed from the kept
  stderr lines.
- **A refused login** (`login_failed`: "bad username or password" and its kin) fails at once, with
  no retry.

## Cookies

Some videos need an account at a site that takes no password from yt-dlp (YouTube's age-restricted,
private and members-only ones), and an account has a rate limit of its own. For these a person can
save their own cookies, under Settings › Logins › Cookies. It is **discouraged**, and the page says so
first: a site may ban an account used with yt-dlp, and cookies are a way in without a password. So
nothing ever uses them by itself, and nothing mentions them to someone who saved none.

- **What is kept.** `yt-dlp --cookies-from-browser … --cookies cookies.txt` writes the cookies of
  every site the browser knows. The page reads that file in the browser (`readCookiesFile`,
  `@uroboros/contract/cookies`) and lists its sites, none ticked; only the ticked ones' cookies are
  sent, and the server reads them again and keeps that site's alone. A site is its registered name by
  the public suffix list (`cookieSite`, tldts), its other names under the first (youtu.be, twitter.com).
  When a cookie ends is written anew in seconds: yt-dlp exports a Chromium browser's as the browser
  has them, in microseconds since 1601.
- **At rest:** one `site_cookies` row per person and site, sealed as a [site login](#site-logins)'s
  password is, never sent back; `/api/me/site-cookies` lists the sites, and when each was last used.
  They stay until their owner removes them, or their account goes.
- **Only at their word.** A run has cookies only for a download, or a pasted link, whose
  `cookies_ok_at` its owner set, with `POST /api/me/site-cookies/use` (`downloads/withCookies.ts`): one
  that failed in a way an account could change (`cookiesMayHelp`), or waits out a rate limit; or with
  `useCookies` as they queue a playlist opened with them (`POST /api/downloads/requests/{id}/queue`).
  An API token never reaches the routes under `/api/me/site-cookies`; it does reach the queue route,
  whose own check refuses it `useCookies` (403). None takes another person's download, an admin's
  request included. The web asks each time, saying what it risks. Neither a yes nor a Retry starts a
  video that another download of theirs is getting already, with cookies or without
  (`downloads_one_active_video`).
- **What a yes covers.** That download, with its retries after a dropped connection (never after the
  site's own refusal), until it ends;
  Retry goes without them. Being held for its size doesn't end it: whoever lets it go on, it is the
  same download. For a link: looking at it and, when it is one video of that same site, downloading it;
  a video it leads to elsewhere (an article's YouTube one) is tried without, and asks for its own. A
  playlist opened with them says so (`withCookies`), and its picker has a tick, off to begin with, to
  download the picked videos with them too (`useCookies`); otherwise each is tried without, and asks if
  it fails.
- **What never has them:** whatever the server asks a site by itself or again and again. Subscriptions
  and their better copies, stream channels, streams, searches, hover previews, Refetch, subtitles
  fetched later, and a broadcast looked at until it ends. `takeCookies` is the one way to open them,
  called from a fetch and a link's probe alone, each after checking for the yes
  (`siteCookies/callers.test.ts`).
- **A copy of one's own.** What a person can see signed in, others here may not. So a download with
  cookies goes under a revision of its own (`<revision>~mine-<user id>`, `downloads/ownCopy.ts`): its
  own fetch, which nobody else waits on, and its own stored file, which nobody else's download takes.
  Its owner can share it as any other. What is kept per video and not per copy (its details, thumbnail,
  subtitles and hover preview) is shared as ever, among those who have that video themselves. A copy everyone's downloads take is used first, when there is
  one, and the site isn't asked.
- **Rate limits.** A run with cookies doesn't wait out the site's cooldown, and neither starts nor
  clears one: it is the account that is asked. When the account is limited too, that ends the yes: the
  download waits again as it did, without them, while the server is limited, and fails otherwise. Such
  downloads go one at a time per person, beside the usual
  `UROBOROS_MAX_ACTIVE_DOWNLOADS_PER_USER`, so none waits behind those a cooldown holds.
- **How yt-dlp gets them:** those of the link's own site alone, in place of the person's saved logins,
  from a private file (`packages/ytdlp/src/cookies.ts`; mode 0600, in memory where there is a
  `/dev/shm`), gone when the run ends; what a process killed outright left goes when the next starts.
  yt-dlp also writes the cookies into a video's `.info.json`, and with `--embed-metadata` puts that in
  an MKV: such a run writes it into the private folder, never into the video, and it is stored without
  them, and without any request header that might be a token. Its cache, where some sites' sign-in tokens go for the next run to find, is off
  (`--no-cache-dir`), and their values are scrubbed from the kept stderr lines.

When a download or link fails so, or starts to wait, and its owner has cookies for the site, a toast
asks on all their devices ([push.md](push.md#asking)), and its row on the Downloads page has the same
button, for as long as it is there. A try that had them and failed asks in no second toast: the row
says the cookies didn't get it either, or that the site no longer accepts them, which yt-dlp says in a
warning alone (a probe with cookies runs without `--no-warnings` for it), and the bell tells of it, for a link as for a download.

## What a download can reach

(A stream, [streams.md](streams.md), reaches the same.)

yt-dlp fetches whatever http or https link a person pastes, follows its redirects, and does so
from the server's own network. Nothing holds it to public addresses, so anyone who can download
can make the server request an internal one: another container, a machine on the LAN, a cloud
provider's metadata address. What yt-dlp can read there as a video is downloaded and stored like
any other, and a failed request shows yt-dlp's error output, which says whether the host
answered. Uroboros treats the people it has accounts for as trusted to fetch from its network (a
NAS on the LAN is a fair source). An operator who doesn't trust them that far restricts what the
containers can reach at the network: a firewall rule, or an egress proxy. ffmpeg never reads
another file or URL into anything stored or played: its inputs are pinned to media containers (the
fetch, step 6). yt-dlp's own ffprobe calls take no arguments and still open what a fake playlist
names, but only to read it and throw the answer away, so they add blind requests and nothing more.

## Not yet

Subscriptions,
retention and the reaper are in [automation.md](automation.md).
