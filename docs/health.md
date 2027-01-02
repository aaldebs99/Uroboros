# Admin › Health

Admin › Health (`GET /api/admin/health`, admins only; `apps/server/src/health/`, the page in
`apps/web/src/admin/AdminHealthPage.tsx`) shows how the server is: which replicas run and how each
is, the version, the rate limits sites put on it, and what its automated tasks did ([Events](#events)). The page reads it again every 10 s while it
is open. Every relative time on it ("2 minutes ago") shows the real date and time, in the browser's
own time zone, on hover, and swaps to it when clicked (another click swaps back).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/health-dark.webp">
  <img alt="Admin › Health: the replicas, a site's rate limit now, and the recent ones" src="screenshots/health-light.webp">
</picture>

## Replicas

Each replica checks in (`src/health/heartbeat.ts`) once it has migrated and attached its database:
at once, every 15 s, and whenever it starts or stops leading. It writes its row in `replicas`, an
unlogged table ([jobs.md](jobs.md#short-lived-state)):

- a random id for this process, its host (`os.hostname()`) and pid, which `jobs.worker` names its
  running jobs by (`host:pid`), and when it started;
- its version (`apps/server/package.json`, as `GET /api/info` reports it);
- whether it holds the leader lock (`URO_LEAD`);
- the checks of its own that fail: today `storage`, which fails when the store doesn't answer within
  2 s: S3 asked for a key that never exists, or a filesystem store whose folder is gone (not
  mounted, say).

Check-ins run one after another. Every check-in also drops the rows nobody has written for an
hour. A clean stop lets the check-in underway finish its checks without writing, then deletes the
replica's own row (within 4 s, before its connections close); a replica that died leaves its row,
which the page shows as not answering until it is dropped.

The page lists every replica in the table, the one that answered first:

| State         | When                                                          |
| ------------- | ------------------------------------------------------------- |
| Ready         | checked in within 45 s (three check-ins), no check failing    |
| Degraded      | checked in within 45 s, and a check fails (named, when known) |
| Not answering | no check-in for 45 s                                          |

Beside each are its version, whether it leads, when it started, the jobs it runs now and when it
last checked in. A replica that can't reach the database can't check in either, so it shows as not
answering; `GET /api/ready` on it says why. The tiles at the top count the replicas answering and
name the leader.

A newer replica may run a check this release has no name for; when it fails, the replica still
shows as degraded, the check unnamed. If a refresh of the page fails (a replica still starting, say)
it keeps what it read last and says when that was.

**Version.** The version shown is the answering replica's. While replicas run different versions
(a rollout underway) the page lists them. Replicas of the release before this page don't check in,
so during that one upgrade they aren't listed.

## Smart search

`GET /api/admin/smart-search` (admins only) says how [smart search](smart-search.md) stands: `off` by its
setting, `no_extension` while the database has no `vector` extension turned on, or one older than 0.7.0, `fetching_model`, or `on`, with
the videos read of those that have stills, and the extension's version here and on the server. The page
shows it unless it is off, with the statement an admin of the database runs when the extension is
missing or can be updated. While it is missing, admins also get a toast that stays until they dismiss it
(in this browser).

## Rate limits

**Rate limits now** lists every site's cooldown ([downloads.md](downloads.md#rate-limits)): the
site, whether it holds everything asked of it or only its subtitles, when it is asked again, the
limits in a row, and how many of the people's downloads and pasted links wait on it. A cooldown that
ran out stays, as "Over", until a request the site answers clears it.

**Recent rate limits** is a table of the newest 100 of the past week (`rate_limit_events`, which
`noteRateLimit` writes in the same statement that records each cooldown; the leader's sweeper drops
those older than 7 days). Each row says:

- when it happened: how long ago, counting up to the second while the page is open ("4 min 12 s
  ago", then hours and minutes, days and hours), above the time of day;
- the video, by its title (or link) to the site, when known. Subtitles fetched apart and a hover
  preview's copy are for a video already stored (`media_id`; a limit on a fetch's subtitles names
  it once the fetch stores the video): when you hold it, the link opens it in your library
  instead;
- the site, and the kind of work the limit held: a download, a pasted link's check, a search, a
  subscription check, a saved stream channel's live check, a hover preview, or subtitles;
- yt-dlp's message, its last `ERROR:` line, redacted as every stderr line is, up to 1000
  characters (a NUL, which a text column refuses, dropped);
- the cooldown it set: how long, whether the site said so or it is the estimate (and the limits in
  a row), and when the site is asked again. A longer cooldown already running stands, and then the
  wait isn't the site's.

Only a site's real answers are logged, not the passes that wait out a cooldown, so a held playlist
logs one limit, not one per video. The log names no one: a limit is on the server, not a person.
The people whose downloads, links or subtitles a limit holds are told in their bell
([push.md](push.md#the-list-in-the-app)).

## Events

**Events** lists every run of the server's automated tasks in the past week, newest first, 50 at a
time ("Show older" for the next 50), from `task_events` (`src/health/taskEvents.ts`; the leader's
sweeper drops runs older than 7 days, as it does rate limits). `GET /api/admin/task-events` serves
it, admins only, filtered by `task` and `outcome`; the page reads the first page again every 10 s
with the rest, until "Show older" is used. Each row says:

- when it ran, as the rate limits do;
- the task, and how it went: **Did something** (it changed or recorded something), **Nothing to
  do**, or **Failed**, with the failure's message when there is one, up to 1000 characters (yt-dlp's
  redacted, as every stderr line is; a database, storage or hub error as it came);
- what it did, in a line;
- whose it was: the person whose subscription or saved stream channel it ran for, and its name (as
  it was, once it is deleted), linked when it is your own subscription. A SponsorBlock re-check of a
  video names the first person to have its file in their library; a run of the server's own upkeep
  names no one. A video it was about links to your library when you hold it;
- how long it took.

| Task                  | Logged                                                                                                                                                   | Each run says                                                                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subscription check    | every check (`src/subscriptions/checkEvent.ts`)                                                                                                          | that YouTube's feed showed nothing new, or how many videos it listed and what became of the new ones (queued, new, waiting, filtered out, there when subscribed); a rate limit or failure            |
| Stream channel check  | every live check (`src/streamChannels/checkEvent.ts`)                                                                                                    | not live, still live, went live, scheduled, rescheduled, no longer scheduled, the broadcast ended; a rate limit or failure                                                                           |
| SponsorBlock re-check | each hourly pass and each video it asks about again (not a page's quiet refresh, nor Refresh SponsorBlock segments)                                      | how many it queued; whether a video's segments, or only its highlight or label, changed                                                                                                              |
| Storage cleanup       | each reaper pass, every 15 minutes                                                                                                                       | the files it deleted and the space they took, videos dropped, keys removed from storage, files marked for deletion; files the store refused to delete fail the run, and are retried on the next pass |
| Keep-last             | each hourly pass                                                                                                                                         | for each subscription, the videos it removed, even in a pass that then failed; one run saying none went when none did                                                                                |
| YouTube push          | each ask of Google's hub, and each answer it calls back with                                                                                             | subscribing, renewing, moving to a new public URL, stopping; the lease confirmed, a denial                                                                                                           |
| Automatic refetch     | each check of a subscription's new video, and each better copy it brings ([automation.md](automation.md#a-better-copy-when-youtube-finishes-processing)) | still the stored resolution, a higher one or a new encode fetched to replace it, the copy replaced and for how many entries; a failure                                                               |

A duty that wakes every few seconds or every minute only to look for due work (the due checks every
5 s, the WebSub reconciler and the live checks' scan every minute) logs the work it finds, not each
wake-up. A run cut by the replica's shutdown isn't logged: the schedule runs it again. Writing a run
never fails its task: a row that can't be written is only logged by the replica.
