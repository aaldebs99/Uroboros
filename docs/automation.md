# Automation: subscriptions, retention and the reaper

Uroboros keeps itself up to date and tidy: it follows channels and playlists, downloads what is
new, cuts sponsor segments, and clears out what nobody wants any more. Downloads and storage are
in [downloads.md](downloads.md), the library in [library.md](library.md).

## Subscribing

A subscription is made from the preview downloads already use (`src/subscriptions/`). The way in
is Subscriptions › **Add subscription**: paste a channel or playlist link and the app goes straight
to the new subscription's settings (`/subscriptions/new?request=…`), which wait there while the
link is looked at. That request is marked `intent: "subscribe"`, so a single video is refused
(`not_a_feed`) instead of downloaded. A link pasted to download shows a preview on the Downloads
page, which offers **Subscribe** beside queueing entries. The probe
records the source (a channel's id with its videos' extractor, so the subscription's channel key
matches the library's channel page; a playlist's id with its listing's extractor) and each group's
listing URL (a channel's tabs, or the playlist). A channel's main URL lists under its handle
(`@name`), so the channel id comes from the listing's `channel_id`: subscribing through the main
URL and through `/videos` is the same source.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/subscriptions-dark.webp">
  <img alt="Subscriptions: channels with their schedules and when each was last checked" src="screenshots/subscriptions-light.webp">
</picture>

`POST /api/subscriptions` takes the request id, the tabs to follow, a format profile, a check
schedule, filters, a wait, what to do with the videos already there, retention, whether to notify
and whether to download what it finds by itself. Each person follows a source once (a second is 409). `PATCH` edits everything but the
backfill choice; `DELETE` unsubscribes (below); `POST /{id}/check` checks now; several are edited,
checked or unsubscribed from at once through `/bulk/…` ([below](#editing-several-at-once)); `GET /{id}/items`
pages through what the subscription saw, newest first. Everything is the caller's own: another
person's subscription is 404, admins included.

## Checks

Each enabled subscription keeps when its next check is due (`next_check_at`). Every 5 s the leader
queues the due ones on the `automation` queue (`src/subscriptions/due.ts`). It claims
each with a conditional update that moves its next check on, so a pass racing
another queues nothing twice, and runs missed meanwhile are skipped, never replayed. A scheduled
check shares the `check|<id>` key with "check now", so one that falls due while another waits or
runs is absorbed. A subscription's schedule (`CheckSchedule`, `src/subscriptions/schedule.ts`) is
one of:

- **Every N minutes** (`interval_minutes`), from `UROBOROS_MIN_CHECK_INTERVAL_MINUTES` (default 60)
  to a week, counted from each check's due time; a new subscription's first check runs at once.
  After an edit or a resume, the next check is due an interval after the last one (or at once).
  The web app writes it as a number of
  minutes, hours or days (6 hours by default).
- **A cron** (`cron`, `cron_tz`): a standard 5-field expression (minute, hour, day of month, month,
  day of week; no seconds) in an IANA timezone, the browser's by default. It is parsed with
  `cron-parser` and refused when any two of its next 200 runs are closer than the
  minimum interval, so `0,1 9 * * *` is as refused as `*/5 * * * *`. It first runs at its next
  time.
- **Push from YouTube** (`push`, with the backup in `interval_minutes`): a YouTube channel's, on a
  server with `UROBOROS_PUBLIC_BASE_URL` set. Google's WebSub hub tells Uroboros of each new video
  within seconds, which queues a check (below); since the hub doesn't promise every notification
  arrives, a backup check also runs every N minutes the person picks (a day by default), scheduled
  like an interval. Refused (400) for a playlist, another site, or without a public URL; a
  subscription left on it after the public URL goes runs only its backup. The web app offers it
  first, and by default, where it can work, and explains the choices behind a `!` by "Check for
  new videos".
- **Manually** (neither column set): never on its own. `next_check_at` stays null (a CHECK holds
  it there), so the leader never queues it; **Check now** and **Download latest…** work as for any
  enabled subscription. A new one still checks once at once, to take stock of what is there
  (applying the backfill), so its activity starts from the day of subscribing.

Pausing clears the next check and resuming sets it again (none for Manually). The subscriptions of a disabled or
revoked account are never queued. The API's `nextCheckAt` is the column.

Every replica consumes `automation`, two checks at a time, with a queue-wide limiter of one check
start per two seconds. A check (`src/subscriptions/check.ts`):

1. Takes the subscription's 15-minute lease (an `UPDATE ... RETURNING` that only succeeds while no
   other check holds it, the subscription is enabled and its owner active), renewed between feeds
   and probes. A second check at the same time returns at once.
2. Reads YouTube's feed first, and ends there, with no yt-dlp, when it shows nothing new (below).
   Otherwise it lists each followed feed flat, capped at `UROBOROS_MAX_PLAYLIST_ENTRIES` from the top (a channel
   tab lists newest first, so the cap keeps the newest). A playlist that reaches the cap sets the
   subscription's warning: only its first N entries are followed. A playlist subscription also
   records the playlist as one of its owner's YouTube playlists, with the listed positions
   ([sharing.md](sharing.md)), so it shows under Playlists and can be shared.
3. Skips videos with a final outcome in `subscription_items`, the seen set. `waiting` ones come
   back, except those held by the wait, which are left alone until their time.
4. Primes each feed on its own first check. On the subscription's very first check the backfill
   applies: **none** records every listed video as `existing`, **newest** lets each tab's newest N
   through (channels only: a playlist's order says nothing about age), **all** lets them all
   through. A tab followed later primes with none.
5. Filters what is left (`filters.ts`, `decisions.ts`), then queues it. Under the subscription's
   row lock it first checks that the filters did not change while it ran; if they did, it records
   nothing, frees the lease and queues a check under the new filters.
6. Records how it went, frees the lease, and resets or counts the failures in a row. Priming sets
   `primedAt` in SQL on the row's own feeds, so a tab added or removed while the check ran stays as
   edited. A check cut by shutdown records nothing and frees its lease; the schedule runs it again.

### YouTube's feed first

YouTube publishes a public Atom feed of a channel tab's and an uploads playlist's 15 newest videos:
a plain request, with no key or login, which Google caches for 15 minutes
(`src/subscriptions/watch/`). A check of a YouTube subscription reads it first, a feed per followed
tab (the uploads playlist YouTube keeps for it: the channel id after its `UC` behind `UULF` for
Videos without Shorts, `UUSH` for Shorts, `UULV` for Live), and ends there, recording the check and
listing nothing, when no video in it is both unseen and out since an hour before the last full
listing (`listed_at`). That hour covers the feed and the listing seeing an upload at different
moments; a video the listing never shows (members only, say) stops counting once a listing ran an
hour after it came out. The check lists in full with yt-dlp instead:

- for another site's subscription, and a playlist (its feed is its first 15 in its own order,
  where a video added at the end never shows) or a tab with no uploads playlist (Podcasts);
- on a feed's first check (priming and the backfill need the whole listing);
- after a push or **Check now**, which clear `listed_at` (the feed may not show the video yet);
- while a video it holds back is due (a wait over, an upcoming or live one, one to check again),
  since only a listing reconsiders those;
- when the feed fails. The request goes to `www.youtube.com` over https only, follows no
  redirect, gives up after 10 s and reads at most 1 MiB; a missing feed (404: no Shorts) is empty, and any other answer that isn't an Atom
  feed (a 403, a consent or bot-challenge page, a body over 1 MiB) counts as failing, so a check
  never goes quiet on an answer it can't read.

**Push.** One hub subscription per channel serves every subscription checking it by push
(`websub_topics`, `src/websub/`). The hub must reach the public URL from the internet (https
recommended), so an install reachable only on its own network can't push; one behind a tunnel or a
forwarded port can. Every minute the leader makes the hub subscriptions match: it subscribes a
channel newly wanted, with a random callback token (`/api/public/websub/<token>`, outside sign-in,
kept out of the logs) and a random secret; renews a lease ending within a day (it asks for 10
days) or one the hub hasn't confirmed an hour after asking; subscribes again when the public URL
changed; and unsubscribes a channel no longer wanted (forgotten once the hub confirms, or a day
on). Without a public URL the rows go. The hub verifies each subscription with a GET echoing its
challenge, answered only for the topic and mode asked. A notification is taken only when its
`X-Hub-Signature` is the body's HMAC under the channel's secret (others are answered 204 and
ignored, as WebSub asks); for each subscription checking that channel by push that the video is
new to (an edited title of an old one isn't), it clears `listed_at` and queues a check. The API's
`push` says `confirming` until the hub has verified the subscription and `active` while it
stands; `GET /api/info` says whether the server can push (`websub`).

### Filters, in order

- A private entry is filtered as unavailable; an upcoming or live-now one waits ("upcoming", "live
  now") whatever the filters say, since it cannot be fetched yet.
- With **exclude live**, a finished live stream is filtered.
- **Title patterns** (include and exclude) are Postgres regular expressions, matched
  case-insensitively in one query over the batch, never in Node: a backtracking pattern would
  freeze a replica that also serves HTTP. They run under a 5 s `statement_timeout`; a pattern that
  takes longer fails the check with "a title pattern took too long". Patterns are checked by
  Postgres when saved (an invalid one is 400), and a `\b` or `\B` outside brackets is stored as
  `\y` or `\Y`, Postgres's word boundary (its `\b` is a backspace).
- **Duration** bounds, an **uploaded on or after** date, and (playlists only) **exclude Shorts** by
  a `/shorts/` URL or yt-dlp's `media_type`. A channel leaves Shorts out by not following its
  Shorts tab.

The listing decides whatever it can. When a filter needs a field the listing lacks (YouTube's
listings carry no upload date), the check probes that one video in full, at most 50 per check;
the rest are recorded `waiting` ("not checked yet") for the next check. A probe that fails for good
files the video as filtered: "unavailable" (removed, private), "age-restricted", "geo-blocked" or
"unsupported"; any other failure leaves it `waiting` ("could not be checked").

### The wait

With **wait before downloading**, a passing video waits until that many hours after Uroboros first
saw it, then queues on the first check after that. It is for SponsorBlock: segments are submitted
in the hours after a video goes up, and a brand-new video usually has none to skip. The backfill
skips it, since old videos already have their segments, and so does a subscription with
auto-download off: a video someone picks downloads when they pick it.

### Auto-download

`auto_download` (on by default; the API's `autoDownload`) is whether a check queues what passes.
With it off a check queues nothing: a passing video, backfill included, is recorded `new` (a final
outcome, like `queued`) with no download, and the person picks from **Recent activity**, where a
New row has **Download** beside it. A check that leaves videos new outside the backfill still sends
the "N new videos" notification. Turning it back on applies to what checks find from then on; the
videos already left new stay so. **Download latest…** queues whatever the setting says, since it
was asked for.

### Queueing

Passing videos go through `queueDownload` and `dispatchFor` like any other, with the
subscription's profile and id. The backfill is queued at priority 1 and everything else at 0, and
`dispatchFor` takes priority first, then age, so a backfill of hundreds never holds up a pasted link
or another subscription's new upload. An item remembers that it is backfill
(`subscription_items.backfill`), so a backfilled video decided on a later check (past the probe
budget, or after a filter edit) still queues at priority 1 and sends no notification. The fetch's settle copies the
subscription's id onto the library entry it creates. A video the person already has, or is already
getting, is recorded `queued` with no download.

Changing the filters sends the `filtered` items back to `waiting` ("filters changed") as backfill,
so the next check reconsiders those still listed under the new filters; `existing` and `queued`
items stay as they are.

### Download the latest

A subscription's page has **Download latest…**: `POST /api/subscriptions/{id}/latest {count}`
(1 to 50; a paused subscription is 409) adds a `latest` job on the `automation` queue
(`latest|<id>`, so one waiting absorbs another), since only job consumers run yt-dlp. The job
(`src/subscriptions/latest.ts`) takes the subscription's lease like a check (while a check holds it,
it tries again every 30 s), lists each followed feed signed in as the owner (a channel tab with
`--playlist-items=1:<count>`, its newest; a playlist in full, up to the cap, keeping its last
`count` entries), and queues them at priority 0, past the filters and the wait: they were asked
for. Their items become `queued` whatever they were before; a video the person already has, or is
getting, gets no new download. It sends no notification.

The **newest** backfill chosen when subscribing takes at most 50 of each tab as well.

The subscription page's **Recent activity** opens each video on its site (its title, in a new
tab), offers **Watch** for one in the library, and **Download** beside one the subscription passed
over (skipped, filtered, new or waiting): `POST /api/subscriptions/{id}/items/download {extractor,
videoId}` queues that video in the subscription's format at a pasted link's priority, from the
item's own link (no yt-dlp in the request), and the item turns `queued`. One already had or on its
way counts as skipped. Each row's pill follows the video's download while it has one (Queued,
Downloading, Downloaded, Failed or Cancelled, from the item's `downloadState`; a live change to that
download fetches the list again), since `queued` records only the decision; otherwise it shows the
decision itself (Skipped, Filtered, Waiting, New, or Queued for one already had or on its way).

## SponsorBlock

What a person's player does with SponsorBlock's segments is their own setting, Settings ›
SponsorBlock (`user_preferences`, `GET`/`PATCH /api/me/preferences`): for videos and for audio
files apart, which categories (`sponsor`, `intro`, `outro`, `selfpromo`, `preview`, `hook`,
`filler`, `interaction`, `music_offtopic`) it shows as bands on the timeline and which it skips,
either without the other. Until they choose, both show and skip `sponsor`, `selfpromo` and
`interaction`. The same page picks the color their player draws each category's bands and the
highlight in, videos and audio alike (`sponsorBlockColors`; `user_preferences.sponsorblock_colors`
keeps only the ones changed). Until they choose they are the SponsorBlock extension's own
(`DEFAULT_SPONSORBLOCK_COLORS` in the contract): sponsor `#00d400`, intro `#00ffff`, outro
`#0202ed`, self-promotion `#ffff00`, preview `#008fd6`, hook `#395699`, filler `#7300ff`,
interaction `#cc00ff`, non-music `#ff9900`, the highlight `#ff1684` and the Exclusive Access label
`#008a5c` (below; a page or replica of the release before, which knows no such color, reads and
saves it as that). A public link's viewer gets those. The page's Reset to defaults puts every choice and color back to these in one patch. The same preferences hold whether a person's Twitch live streams skip Twitch's ads (Settings ›
Twitch ads, [streams](streams.md#twitch-ads)). Format profiles carry no categories, and no file is
marked or cut for anyone:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/sponsorblock-settings-dark.webp">
  <img alt="Settings › SponsorBlock: which segments to show and which to skip, for videos and for audio" src="screenshots/sponsorblock-settings-light.webp">
</picture>

- **Every YouTube file keeps every category's segments, and its highlight.** After a download the
  fetch asks SponsorBlock's API itself (`src/sponsorblock/client.ts`, `src/worker/fetchSegments.ts`)
  for the video's segments and highlight, by the first four hex digits of its id's SHA-256 as yt-dlp does, so SponsorBlock
  never learns which video it was, fits the segments to the file's length as yt-dlp does (a start within a
  second of 0 is 0, an end within a second of the end is the end, and a segment SponsorBlock timed
  on a video of another length, an older cut of it, is dropped unless that is under a second, or
  under 5 s and under 5 % of the segment), and stores their "skip" action's segments on the rendition
  (`renditions.skip_segments`), the same for everyone who has the file. Nothing goes through yt-dlp,
  so the file has no SponsorBlock chapters and nothing cut. A lookup that fails stores none and the
  download stands; its owner can fetch them again (below). Other sites have none: SponsorBlock knows
  YouTube's alone.
- **Each route resolves them for one person** (`src/library/sponsorSegments.ts`). The item route
  hands out `sponsorSegments` by the caller's setting, their own entry or one shared with them, and
  a public link's item by its owner's, whoever opens it. A file without a video stream (cover art
  isn't one) goes by the audio choice. Each segment says whether it is shown (`show`) and skipped
  (`skip`); one neither shown nor skipped is left out.
- **The player** draws the shown ones as bands on the timeline (lighter where playback doesn't
  jump them) and jumps over a skipped one when playback runs into its start
  (`apps/web/src/library/SponsorSkip.tsx`), audio and video alike. Each jump puts a small pill in
  the player's bottom-right corner, "Skipped sponsor Unskip" (`SkipNotice.tsx`; not a page toast).
  The whole pill is the Unskip button, which goes back to the segment's start and plays it through,
  and that segment isn't skipped again unless a seek lands 5 s or more before it. The pill leaves
  after 4 s, but not while it is pointed at or focused. It rides above the control bar while that
  shows; on an upright phone the center play/pause button steps aside for it meanwhile. Only playback
  skips: a segment the viewer seeks into plays out (seeking back to a skipped one's start is how to
  watch it), and a jump of more than 2 s between two looks counts as a seek.
- **The highlight** (`poi_highlight`, SponsorBlock's `poi` action: one moment, the part most people
  are looking for) comes with the segments and is kept on the rendition
  (`renditions.sponsor_highlight`, seconds). A start within a second of 0 is 0, and one at or
  past the file's end is dropped. Unlike a segment (and unlike yt-dlp, which fits a point of
  interest as a second-long segment), it is kept whatever length of video it was marked on, as the
  SponsorBlock extension shows it: an older cut of the video can put the point a few seconds off,
  which only lands the jump a little early or late, where a segment that far off would skip the
  wrong part. When SponsorBlock has several, the most-voted wins. Every route hands it out as
  `sponsorHighlight`, whatever the person's setting. The player marks it on the timeline in its
  color and, while playback is short of it, offers Jump to highlight in its top corner, coming
  and going with the controls (`apps/web/src/library/HighlightJump.tsx`). Enter does the same,
  in the player and page-wide like its other shortcuts, except on a focused button or link (which
  Enter presses), in a field, or while the focus is in a dialog, a menu or a list.
- **The whole-video label** (SponsorBlock's `full` action, a segment at 0–0) says the video as a
  whole is a sponsor's (`sponsor`), shows off something its creator got free access to
  (`exclusive_access`, a label alone, no segment category), or is self-promotion (`selfpromo`). The
  lookup asks SponsorBlock's label endpoint for it (`/api/videoLabels/<prefix>`, by the same hash
  prefix, beside the segments), which picks one: of the labels not voted down to -2, only the
  locked ones when there are any, then the first of Sponsor, Exclusive Access and Self-promotion.
  The segments endpoint can't say: it keeps a single `full` segment of any category, by votes. A
  lookup fails when either request does, so a refetch never puts half of what SponsorBlock has on
  the file. The label is kept on the rendition (`renditions.sponsor_label`), the same for everyone
  who has the file. Every list hands it out as `sponsorLabel` (library entries, items, shared and
  group tiles, a public link's list and items), whatever the person's setting. The web app shows
  it as a pill of its icon and name ("Sponsor", "Exclusive access", "Self-promotion") in the
  top-left corner of the video's thumbnail wherever one is, the icon alone on a thumbnail under
  13rem wide (`apps/web/src/library/SponsorLabel.tsx`), and before its title on the watch page and
  a public link's page; a library tile, whose thumbnail screen readers skip, says it to them after
  its title. It is filled with the person's own color for it (Sponsor's and Self-promotion's are
  their bands' colors; a public link's viewer gets SponsorBlock's), in black or white, whichever
  contrasts more. Select mode hides it, where the checkbox takes the corner.
- **Files cut by their own profile keep none.** A profile whose extra arguments cut or trim the file
  (`--sponsorblock-remove`, `--remove-chapters`, `--download-sections`) moves its timeline, so
  SponsorBlock's times would point at the wrong moments in it: such a file stores no segments and
  can't be refetched.

Cutting a stored video by stream copy, as yt-dlp's `--sponsorblock-remove` does, would leave each
kept part to restart at the keyframe before its cut point, so up to one keyframe interval of the
removed segment (several seconds on YouTube's AV1) would come along. Those packets land before the
part's start, the muxer stacks them on one timestamp, and the browser plays their audio over the
next scene, out of sync from then on. So files stay whole, and a clean file is a copy made on
request (below). A whole file also keeps `media.chapters` on its timeline.

**Fetching them again.** The segments a download stored are SponsorBlock's at that moment, and
people keep submitting them, most of all in a video's first days, just when a subscription fetches
it. The owner of an entry whose file keeps segments (a YouTube file, video or audio, whose extra
arguments don't move its timeline; the item's `sponsorSegmentsRefetchable`) has Refresh
SponsorBlock segments in its item page's ⋮ menu: `POST /api/library/{id}/skip-segments/refetch`
(202; 404 for anyone else's entry, a shared one included; 409 when there is nothing to fetch)
queues a `skips` job on the `probe` queue, one per entry at a time (key `skips:<entryId>`, one
attempt). The job (`src/worker/refetchSkips.ts`) finds the video from the latest download that made
the file (`src/library/skipRefetch.ts`), asks SponsorBlock again (`src/sponsorblock/client.ts`, no
yt-dlp run and no request to YouTube), and puts every category's segments and the highlight on the
rendition, for everyone whose entry it is. A failed lookup keeps what the file had. Either way a `skips`
event on the live stream tells the person who asked what came of it: `found`, the segments their
own setting shows or skips, `total`, all SponsorBlock has in any category, and whether the file has
a `highlight`. The web app fetches the entry again and toasts the segments found (and the
highlight), or, when it found none, whether SponsorBlock has no segments for the video at all
(with the highlight said when there is one) or only ones in categories they neither show nor skip
(pointing at Settings › SponsorBlock), or the failure. A replica of the release before sends only
the count, which reads as no segments at all.

Opening such a video refreshes its segments quietly too: the item page posts
`POST /api/library/{id}/skip-segments/refresh` (the owner's own entry, 404 for anyone else's),
which queues a quiet `skips` job (key `skips-quiet:<entryId>`, apart from Refetch's, so a Refetch
asked meanwhile still runs and says how it went) and answers 202, or 204 when the file's segments
can't be fetched or one was asked for in the last hour. The hour is per file
(`renditions.skips_refreshed_at`), claimed by the request that queues the job, so pages opening
together queue one (`requestQuietRefresh`, `src/library/skipRefetch.ts`). The job puts what it
finds on the file as Refetch does, but its `skips` event goes out only when the segments or the
highlight changed, marked `quiet`: the page fetches the entry again and shows no toast. A failure
is only logged. A label counts as a change too.

**New videos are asked about again.** People label and mark a video most in its first days, just
when a subscription fetches it, so the general leader asks once more every day while a video is new
(`src/sponsorblock/recheck.ts`, hourly): each YouTube file made in the last 7 days, of a video
uploaded in the last 7 days or on a day nobody knows, that nobody's page asked about in the last 24
hours. A pass takes up to 50, claims each file's turn as a page's quiet refresh does
(`renditions.skips_refreshed_at`), and queues a quiet `skips` job as the file's first owner, which
puts what it finds on the file for everyone. Old videos downloaded today have had their days, and
are asked about at download alone.

To save a file to a device without the segments its person skips, the item page's Save offers a
copy re-encoded without them, cut exactly and in sync
([transcoding.md](transcoding.md#saving-without-sponsorblock-segments)). A clip picked in the player
([sharing.md](sharing.md#clips)) keeps everything in its range, the segments in it too: it is cut
by its range alone, and plays as it was cut.

Exact cuts in the stored file need a re-encode too: extra arguments `--sponsorblock-remove=…
--force-keyframes-at-cuts` do that, with ffmpeg's default encoder for the container, slowly and at
a cost in quality, and the file then keeps no segments (above). `--remove-chapters` and
`--download-sections` cut by stream copy too, with the same keyframe limit, unless
`--force-keyframes-at-cuts` comes with them.

## Unsubscribing

Deleting a subscription removes its schedule and its seen set, cancels its downloads that have not
been dispatched yet, and leaves its library entries in the library as ordinary entries.

## Editing several at once

Subscriptions' **Select** (with two or more) picks some for one action on them all: Edit, Check
now, Pause, Resume or Unsubscribe. Each goes through a bulk route that is all or nothing: every
subscription is checked first (its schedule, profile and patterns, each distinct one once), then
all are written in one transaction, so one refused item refuses the request and nothing changes.
At most 100 go in one request (`BULK_MAX`); an id that is no subscription of the caller's is 404.

- `POST /api/subscriptions/bulk/edit` takes each subscription's own patch (`{ items: [{ id, patch
  }] }`, the `PATCH` body). A refusal names the subscription it is about ("Blender: not a valid
  pattern: …"). Pause and Resume send `{ enabled }` to those it would change.
- `POST /api/subscriptions/bulk/delete` (`{ ids }`) unsubscribes from each, as `DELETE` does.
- `POST /api/subscriptions/bulk/check` (`{ ids }`) asks each for a full check now, as Check now
  does; a paused one refuses the request (409), so the web sends only the running ones.

Edit opens `/subscriptions/edit?ids=…`, the settings form over them all as they were when it
opened: a setting they share shows its value, one they differ on says **Mixed**, and changing one
marks it **Will change** with Reset. Saving sends each subscription its own patch built the way
its own form would, from its own values with only the changed settings laid over
(`src/subscriptions/bulkSettings.ts`), so changing "Exclude live streams" keeps each one's title
patterns, and a setting already as asked sends nothing. The schedule is one setting; Exclude
Shorts is a playlist's alone; the tabs followed stay each subscription's own. A shortest length
above a subscription's own longest is refused before saving, naming it. One unsubscribed from
elsewhere meanwhile leaves the form (a save naming it is 404) while the changes stay for the rest. The pieces are generic
(`lib/useSelection.ts`, `lib/bulkForm.ts`, `components/ui/selection-bar.tsx`, `bulk-mark.tsx`,
the server's `src/shared/bulk.ts` and the contract's `bulk.ts`), which the library's videos use
too ([library.md](library.md#editing-several-at-once)).

## Notifications

Through `sendNotice` ([push.md](push.md)): each notice is filed in the person's notification list
and pushed through the `notify` queue, whose consumer (`src/worker/notify.ts`) drops it while push
is off. With auto-download on, each new video a check queues outside a backfill is announced
once it is in the library: "New from <subscription>" with the video's title, opening the video
(its own tag, `subscription-video-<downloadId>`, so each stays on a device). A video already stored
for someone else is in the library at once, so it is announced at the check; the rest are
announced when their fetch settles (`noticeSettled`, `src/worker/settledNotices.ts`), and one whose
download fails for good says so, opening Downloads. The check marks such a download `announce`,
and whoever first sees it settled clears the mark and sends the notice
(`src/subscriptions/videoNotices.ts`), so it goes out once; a video picked by hand from the
subscription's page is not marked. With auto-download off, a check that left at least one video
`new` sends "N new videos from <subscription>" (one: "New from <subscription>") with the first
three titles, opening the subscription's page, where they are picked; a newer one replaces it (tag
`subscription-<id>`). The third failed check in a
row sends "<subscription>: checks are failing" at high urgency, once per failing streak. Each
subscription can turn its pushes off; its notices still reach the list. New videos and failing
checks can also be turned off for every subscription at once, in the list and on the devices apart
([push.md](push.md#choosing)).

## A better copy when YouTube finishes processing

YouTube publishes a new upload at low resolutions while it is still processing the higher ones (HD
within minutes, 4K can take hours), so a subscription that downloads at once can store a low copy.
Its push says nothing when processing finishes: it fires only for an upload and a title or
description edit, and a push for a video a subscription has seen queues nothing. So Uroboros asks
again (`src/worker/refetchCheck.ts`).

When a subscription's download of a YouTube video uploaded in the last two days lands (not an
audio-only profile's), the fetch's settle adds a `refetch-check` job on the probe queue, keyed by the
video and profile; a subscription's download that takes a copy already stored (someone's pasted
link fetched it) adds it as it is queued (`src/library/betterCopy.ts`). It runs first `UROBOROS_AUTO_REFETCH_HOURS` (default `1,6,24`; `off` for never)
after the download. At each of those hours it asks yt-dlp, with the subscription owner's logins,
what the profile's format selector and order would pick now (the probe's `format`), and compares it
with the lowest copy a subscriber's entry plays in that profile (so one subscriber removing the
video, or refetching it by hand, leaves the others' checks going on): its height, and its [source fingerprint](library.md#versions)
(other formats, or a file's size or last-modified time known to differ, is a new encode at the same
resolution, as when a creator edits a video).

- **Neither higher nor a new encode** (or nothing known either way): it waits for the next hour (put
  back on the queue, spending no attempt), until the hours run out. A lower resolution is never
  fetched, even in other files: the high formats may be missing that time, or the profile capped
  lower since, and it would replace the better copy for everyone. While YouTube cools down from a
  rate limit the check asks nothing and waits (docs/downloads.md "Rate limits"), and a limit it
  meets starts the cooldown; neither is logged as a failed round.
- **Higher, or a new encode:** it queues a download for the owner (in their Downloads, with the subscription), under
  a revision of its own like a [refetch's](library.md#versions), marked as the better copy of the one
  stored (`downloads.upgrade_of_rendition_id`). When it lands it **replaces** that copy for everyone
  whose entry plays it, owner or not, their entries carried over as they are (but for someone with
  another entry on the better copy already, whose entry stays). Its SponsorBlock segments are its
  own, looked up as it is fetched: the old copy's times may not fit it. Its download asks the site
  anew, perhaps much later (after a cooldown or a retry), so a copy that comes out lower than the
  stored one replaces nothing and is left to the reaper. The low copy is nobody's then, and the
  reaper takes it, but for an entry with a clip or a copy without sponsors cut from it: that entry keeps it as a version, so neither, nor a link sharing the clip, goes with the file, and so does an entry that keeps versions already (its person chose that copy, switching back to it, say). An
  upgrade's download schedules no checks of its own: the video's job goes on with its hours,
  against the copy now played.

It stops when no subscriber has the video in that profile any more, or its profile is gone; a subscription deleted meanwhile leaves the checks going on for the video in its person's library, naming no subscription. Each check and each
replacement is logged in Admin › Health's Events ([health.md](health.md#events)). The wait before
downloading ([The wait](#the-wait)) still helps: a video that waits a few hours is usually
processed by then.

## Retention and Keep

The leader applies retention hourly (`src/subscriptions/retention.ts`), to entries the subscription
brought, in that person's library:

- **Keep only the newest N**, by upload date, then when added.
- **Remove watched after D days**, counted from `watch_progress.watched_at`, the moment the video
  first counted as watched (unwatching clears it).

An entry marked **Keep** (`PUT /api/library/{id}/kept`; in the ⋮ menu of the item page and of its
library tile, on an entry from a subscription that has retention) neither counts toward N nor goes, and neither does one in one of its owner's
playlists or shared on its own ([sharing.md](sharing.md)); one reached only through a shared
YouTube playlist still counts. Removing means deleting the library entry (its
tags go with it); the video stays in the seen set, so it is not downloaded again, and its file is
the reaper's.

## The reaper

The leader runs the reaper every 15 minutes (`src/storage/reaper.ts`), mark and sweep:

1. A rendition no entry references is marked (`orphaned_at`), and one that gained an entry again is
   unmarked.
2. A rendition marked more than 24 hours ago is swept: under its row lock it is checked again (in
   a new statement, so an entry committed while waiting counts) for entries and for an active
   download of its fetch key, then deleted, its key moved to `storage_trash` in the same
   transaction. `library_entries.rendition_id` is `ON DELETE RESTRICT`, so a delete racing a new
   entry fails rather than taking the entry with it, and the two places that link an entry to a
   stored rendition (`queueDownload` and the fetch's settle) lock it `FOR KEY SHARE` first: they
   wait for the reaper and then see the rendition gone and fetch anew, or hold it until their
   entry is committed.
3. Media with no renditions, untouched for 24 hours and with no active download, go the same way;
   their thumbnail, info JSON and subtitle keys go to the trash. A media's thumbnail, info JSON or
   preview, or a subtitle, stored anew under another key (a video fetched again after its files
   were renamed, [downloads.md](downloads.md#storage); a replaced upload thumbnail) trashes the
   old key as well, by trigger (`trash_replaced_media_keys`, `trash_replaced_subtitle_key`). A key
   kept or cleared is left, so a fixed key never waits in the trash for a later fetch to write.
4. Trashed files are deleted, then their trash rows; a failed delete stays for the next pass. A key
   some row uses again (a video's keys repeat when it comes back) is only dropped from the
   trash, and a new file never takes a key still in the trash. On the filesystem backend a delete
   also removes the folders it leaves empty, never a top-level one
   ([downloads.md](downloads.md#storage)).

The 24 hours are an undo window: queueing a removed video again within it links the stored file
at once. Removing an entry by hand frees its file the same way.

## Configuration

`UROBOROS_MIN_CHECK_INTERVAL_MINUTES` (60): the shortest check interval a subscription may have.
`UROBOROS_AUTO_REFETCH_HOURS` (`1,6,24`): the hours after a subscription's download of a new YouTube
video at which it is asked about again for a better copy; `off` for never.
`UROBOROS_MAX_PLAYLIST_ENTRIES` (1000) also caps each feed's listing.
