# Subscriptions and automatic cleanup

A subscription checks a channel or playlist for new videos. You can download matching videos
automatically or review them first. If you only want a few existing videos, use the
[playlist picker](downloads.md#download-a-video-or-playlist) instead. To get alerts when a channel goes live, see
[stream channels](streams.md#channels).

## Subscribing

1. Open **Subscriptions › Add subscription** and paste a channel or playlist URL. You can also
   choose **Subscribe** from a playlist preview on Downloads. A single video isn't a feed.
2. Choose the channel tabs to follow and a [format profile](downloads.md#format-profiles). For a
   channel, leave the Shorts tab unchecked if you don't want Shorts.
3. Choose [when to check](#watching-for-new-videos) and any [filters](#filters-in-order). Leave
   **Download new videos automatically** on to save matches, or turn it off to review them in
   **Recent activity**.
4. Decide what to do with existing videos **before you save**. This is a one-time choice. Check
   your [retention settings](#retention-and-keep) too, especially for a large channel.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/subscriptions-dark.webp">
  <img alt="Subscriptions with each channel's format, schedule, last check and paused status" src="screenshots/subscriptions-light.webp">
</picture>

**Download existing videos** controls the first check, sometimes called the backfill. Choose **None, only new uploads**
to start with future uploads, **All of them** to consider everything listed, or, for a channel, the newest
1–50 **per selected tab**. Asking for ten from Videos and Shorts can therefore consider twenty.
Playlists don't offer newest-by-date because their order is chosen by the playlist owner. Filters
still apply. A tab added later starts without a backfill.

You can follow a source once per account. For example, a YouTube channel's main URL and its
`/videos` URL identify the same channel. Edit an existing subscription rather than adding it again.
Your subscriptions are private to you, even on a server with several administrators.

## Watching for new videos

| Schedule               | When to use it                                                                                                                      | First check                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Push from YouTube**  | A YouTube channel and a server reachable from the internet. A backup interval catches missed notifications; the default is one day. | Immediately, then on notifications and the backup schedule.          |
| **Every**              | Regular checks without a public callback. Choose minutes, hours or days. The form defaults to six hours.                            | Immediately.                                                         |
| **On a cron schedule** | Specific times, for example `0 9 * * 1-5` for 9 a.m. on weekdays in the selected time zone.                                         | At the next scheduled time.                                          |
| **Manually**           | You only want to check on demand.                                                                                                   | Once immediately, including any backfill downloads, then on request. |

The default minimum interval is one hour and the longest interval is a week. Cron uses five
fields without seconds and an IANA time zone, initially your browser's. The server checks the next
200 runs against its minimum interval. For example, `0,1 9 * * *` runs twice one minute apart and
won't pass with the default minimum.

**Push from YouTube** tells the server to check a channel. It's separate from the
[notifications your devices receive](push.md#choosing). It doesn't work for playlists, other sites
or a server reachable only on your local network. Administrators need to set
`UROBOROS_PUBLIC_BASE_URL` and allow Google's hub to reach the callback. If that setting goes away,
existing push subscriptions continue on their backup schedule.

## Checks

Choose **Check now** on an enabled subscription to request a full listing. It still respects your
filters, wait and auto-download choice. **Download latest…** deliberately bypasses those rules.
Pausing stops scheduled checks. Resuming restores the schedule, except for manual subscriptions.
Pausing doesn't turn off retention or remove anything already downloaded.

Open **Recent activity** to see why a particular video did or didn't arrive. Select the title to
open the source site, **Watch** to play a library copy, or **Download** to request an individual
skipped, filtered, waiting or new video immediately.

| Status   | What happened                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Skipped  | The video was already present when you started following the source.                                                            |
| Filtered | It failed a rule or isn't available. Changing a filter lets the next check reconsider listed items.                             |
| Waiting  | The broadcast hasn't ended, your delay hasn't elapsed, or the server needs more information. Check the reason next to the item. |
| New      | The video passed, but automatic downloading is off. Choose **Download** to save it.                                             |
| Queued   | The subscription requested the video. If you already have it or it's already in progress, no second download is needed.         |

When an item has a download, the status follows it through downloading, completion, failure or
cancellation. Check **Downloads** for details. Administrators can also filter
[Health › Events](health.md#events) by subscription check to see what the server found.

### YouTube's feed first

For regular checks of YouTube's Videos, Shorts and Live tabs, the server first reads a public feed
of the latest 15 uploads per tab. It doesn't need an API key or login. The feed can lag behind the
site. When it shows no relevant unseen upload, the check can finish without running yt-dlp. An
hour of overlap with the last full listing helps catch delayed updates.

A first check, **Check now**, a push notification about an unseen video, a due waiting item or an
unreadable feed triggers a full listing. A missing feed (404) counts as empty. Playlists, tabs
without a suitable feed and other sites use full listings. Each listing reads at most
`UROBOROS_MAX_PLAYLIST_ENTRIES` from the start. A playlist that hits the cap shows a warning;
items beyond that point may never appear in checks.

For push, one WebSub registration serves everyone watching the same channel. **Confirming** means
the hub hasn't verified the callback yet. **Active** means the lease is valid, not that every
notification will arrive. The leader reconciles registrations every minute and renews leases with
less than a day left. Verify that the public `/api/public/websub/` path reaches the server without
an extra sign-in page. The server checks the hub's challenge and signature. Title edits on videos
already seen don't queue duplicate downloads.

### Filters, in order

Private videos are unavailable. Upcoming and currently live broadcasts wait for another check.
**Exclude live streams** filters finished broadcasts. Title include and exclude patterns run next,
then duration and upload-date limits. A playlist can also exclude Shorts. A channel uses its tabs
instead.

Title patterns are case-insensitive PostgreSQL regular expressions. For example, `^Review:` matches
titles starting with “Review:”. The server validates patterns when you save. It converts `\b` and
`\B` outside character classes to PostgreSQL word boundaries. If a check reports that a title
pattern took too long, simplify it. The query limit is five seconds.

A listing may omit a field a filter needs, such as upload date. The worker inspects up to 50
individual videos per check. **Not checked yet** means the next check can process the rest. A
temporary lookup failure also leaves the video waiting. Permanent failures, such as a removed,
age-restricted, region-blocked or unsupported video, are recorded as filtered.

Changing filters returns previously filtered videos to the waiting list. The next check can
reconsider those still listed. They count as backfill: automatic downloads skip the delay, queue
behind new uploads and don't trigger new-video notifications. Editing filters doesn't reconsider
videos skipped when you first subscribed or remove videos already queued.

### The wait

**Wait before downloading** starts when Uroboros first sees a video, not when the creator posted
it. If the delay is two hours and checks run every six hours, the download can start at the next
six-hour check. The delay gives YouTube time to finish HD processing and contributors time to add
SponsorBlock segments. It doesn't delay backfills or videos you request manually. With automatic
downloads off, the delay has no effect: matches appear as **New** as soon as the check finds them.

### Auto-download

With automatic downloads off, matches appear as **New**, including backfill matches. Turning the
switch back on only affects future discoveries. Use **Download** for items already marked New.

### Queueing

New uploads and links you paste take priority over the initial backfill. Backfill items keep that
lower priority even if they need another check first. The server checks the schedule every five
seconds, combines duplicate requests for the same check and skips missed schedule slots rather
than replaying them. Replicas run up to two automation jobs each, with a shared limit of one new
start every two seconds. Disabled or revoked accounts don't run checks.

A subscription has a renewable 15-minute lock while being checked. If you change filters mid-check,
the server schedules another check instead of applying the old filters. A shutdown releases the
lock. See [background jobs](jobs.md) for recovery after a worker stops.

### Download the latest

Choose **Download latest…** and enter 1–50. For channels this requests that many newest entries
from **each** followed tab. For playlists it takes the last entries in the portion listed, not the
most recently published videos. The server skips files you already have or are getting. It ignores
filters, the delay and the auto-download switch and doesn't send a new-video notification. Resume a
paused subscription first.

## Editing several at once

Use **Select** on the subscriptions page to choose subscriptions, then **Edit**, **Check now**,
**Pause**, **Resume** or **Unsubscribe**. A bulk edit shows **Mixed** for values that differ.
Only fields marked **Will change** are saved. Choose **Reset** to leave a field alone. For example,
changing the minimum length keeps each channel's title patterns and followed tabs.

The schedule counts as one setting. Excluding Shorts applies only to playlists. A request can
contain up to 100 subscriptions. If one would be invalid, none of that batch changes. Read the
named subscription's error, correct it and save again.

## Unsubscribing

Unsubscribe to remove the schedule and its record of previously seen videos. Downloads not yet
dispatched are canceled. Videos already in your library stay there as ordinary entries. If you
might want to continue later without reconsidering old videos, **Pause** instead.

## Notifications

With automatic downloading on, you get a notice for each new video when it's ready, not merely
when the check finds it. A final failure opens Downloads instead. With automatic downloading off,
one summary lists up to three titles and opens the subscription. The next summary replaces it.
Initial backfills and manual selections don't generate new-video notices.

Three failed checks in a row trigger one warning per failure streak. You can turn off push for
one subscription or adjust new-video and failure notices separately in
[Settings › Notifications](push.md#choosing).

## A better copy when YouTube finishes processing

YouTube may publish a video before HD or 4K is ready. Its upload notification doesn't tell
Uroboros when higher resolutions become available. By default, the server checks again **1, 6 and
24 hours after the download**. It uses the subscription's format profile, so a profile capped at
720p won't automatically upgrade to 1080p.

This applies to subscription downloads of recent YouTube videos, including ones that reuse a
stored file. The cutoff is based on the upload date (today or the previous two days); an unknown
date counts as new. Audio-only profiles don't qualify. Automated checks never use your exported
browser cookies.

The server compares the lowest eligible copy for that video and profile with what the site now
offers. It fetches a higher resolution or a same-resolution encode when the
[source information](library.md#versions) shows it changed. Uncertain results don't trigger a
same-resolution replacement. A site cooldown postpones the check. If the file that arrives is
actually lower resolution, Uroboros keeps the better file.

**An automatic upgrade replaces the current copy** for everyone using that file, except when the
account already has another entry on the replacement. Entries with other versions or a clip or
export made from the old file keep it as a version. Otherwise cleanup can reclaim it. The new copy
gets its own SponsorBlock timings. A [manual refetch](downloads.md#refetch) keeps the previous
version for you instead.

Checks are shared per video and profile. One person removing or manually refetching a video doesn't
cancel the other subscribers' checks. Unsubscribing doesn't necessarily cancel checks already
scheduled for a copy you kept. The remaining checks stop if no eligible entry or profile remains.
Administrators can review checks and replacements in [Events](health.md#events).

## SponsorBlock

In **Settings › SponsorBlock**, choose which categories to **Show** on the timeline and which to
**Skip** automatically. You can show an intro without skipping it or skip a sponsor without showing
its band. Video and audio have separate choices. The defaults show and skip sponsors,
self-promotion and interaction reminders. You can change the colors and use **Reset to defaults**
to restore both colors and choices. [Twitch ads](streams.md#twitch-ads) have a separate setting.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/sponsorblock-settings-dark.webp">
  <img alt="SponsorBlock settings with independent Show and Skip switches for each video and audio category" src="screenshots/sponsorblock-settings-light.webp">
</picture>

### While watching

The player skips a marked segment when playback reaches it. **Unskip** takes you back and plays
through it. The button stays for four seconds, longer while hovered or focused. You can also seek
straight into the segment. Seeking at least five seconds before it enables skipping again.

**Jump to highlight** or Enter moves to the most popular marked moment when it's still ahead.
The highlight is a point, not a segment to skip. A thumbnail label such as **Sponsor**, **Exclusive
access** or **Self-promotion** describes the whole video. It doesn't mean the player will skip the
whole file.

### Missing or outdated segments

On an eligible YouTube video you own, choose **⋮ › Refresh SponsorBlock segments**. The result
distinguishes a video with no submitted segments from one whose categories you neither show nor
skip. This asks SponsorBlock, not YouTube, and doesn't download the file again. A failed refresh
keeps the previous data. The file's timings are shared, but signed-in viewers apply their own
choices. Public links use the owner's **Show** and **Skip** choices.

Opening your video can refresh the data quietly at most once per file per hour. An hourly job also
selects up to 50 eligible files not checked in the last day. It covers files made in the last week
whose upload date is in that week or unknown. This catches contributions made after publication.

Uroboros queries SponsorBlock using a short hash prefix rather than the full video ID. It rejects
segment timings that don't fit the stored cut. Files trimmed by profile options such as
`--download-sections`, `--remove-chapters` or `--sponsorblock-remove` don't use these timings.
Normal playback never cuts the stored file. To keep a file with skipped sections removed, choose
[Save › Without sponsors](transcoding.md#saving-without-sponsorblock-segments). A clip keeps every
part of the selected range.

## Retention and Keep

Leave the retention fields empty to keep all downloads. Every hour the server applies both rules
to entries that subscription added to your library. **Keep only the newest** ranks by upload date,
then date added. **Remove watched after (days)** counts from the first time an entry became watched.
Marking it unwatched clears that date. Either rule can remove an eligible entry.

To protect a video, choose **⋮ › Keep**. A video in one of your manual playlists, shared individually
or with a shared clip is protected too. These videos don't count toward the newest limit. For
example, a limit of five plus two protected videos can leave seven in the library. Membership in a
shared YouTube playlist alone doesn't protect a video.

Removing an entry deletes its tags, but the subscription remembers seeing it and won't fetch it
again automatically. Pausing checks isn't a way to stop cleanup. Clear the retention rules if you
want the subscription to keep everything.

## The reaper

Deleting a library entry and reclaiming space are separate steps. Every 15 minutes the storage
cleanup job marks files no longer used by any current entry or saved version. If another person
still has the file, their copy stays available. If you request the same file again during the
24-hour grace period, the server may reuse it. That doesn't restore the old entry or tags.

Before deleting a marked file, the job checks again for references and active downloads. It records
storage keys in `storage_trash` in the same transaction. Unused media metadata, thumbnails,
subtitles and previews are cleaned up separately. The job retries failed storage deletions on the
next pass and skips keys in use again. Check **Admin › Health › Events › Storage cleanup** if space
isn't being released.

## Configuration

| Server setting                        | Default  | Effect                                                                                                                   |
| ------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `UROBOROS_MIN_CHECK_INTERVAL_MINUTES` | `60`     | Shortest allowed interval between checks.                                                                                |
| `UROBOROS_MAX_PLAYLIST_ENTRIES`       | `1000`   | Maximum entries per listing, including each followed tab.                                                                |
| `UROBOROS_AUTO_REFETCH_HOURS`         | `1,6,24` | Increasing positive hours after download, not delays between rounds. Fractional hours are allowed. Use `off` to disable. |
| `UROBOROS_PUBLIC_BASE_URL`            | Unset    | Required for YouTube push. The hub must be able to reach the URL.                                                        |

For scripts, start with a channel or playlist preview and use `POST /api/subscriptions`. Under
`/api/subscriptions/{id}`, use `PATCH` to edit, `GET /items` to page through activity, `POST /check`
to check now, `POST /latest` with `count` to request recent entries or `POST /items/download` with
`extractor` and `videoId` to choose one. `DELETE` on the subscription unsubscribes. For bulk operations, post to `edit`, `check` or `delete` under `/api/subscriptions/bulk/`. See [the API document](sharing.md#the-api-document) for request bodies.

[All guides](README.md)
