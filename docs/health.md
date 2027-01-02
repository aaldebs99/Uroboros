# Admin › Health

Open **Admin › Health** to see whether the server is responding, why downloads are waiting and
what background checks did. If a subscription missed an upload, start with [Events](#events).
If several downloads from the same site stopped together, check [Rate limits](#rate-limits).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/health-dark.webp">
  <img alt="Health page showing a ready replica, a YouTube rate limit, previous limits and recent background tasks" src="screenshots/health-light.webp">
</picture>

The page refreshes every ten seconds. If a refresh fails, it keeps the last successful result and
shows its age. Hover over a relative time to see the exact date and time in your browser's time
zone. Select it to switch between the two formats.

## Replicas

A replica is one running copy of Uroboros. Each can serve requests and process jobs. One replica,
the **leader**, also schedules work such as subscription checks and storage cleanup. The first row
is the replica that answered this request. Its version appears at the top. Different versions can
be normal during a rolling upgrade.

| State         | What it means                                       | What to check                                                                                                 |
| ------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Ready         | Checked in within 45 seconds with no failed checks. | Compare the number answering with the number you expect.                                                      |
| Degraded      | Checked in, but at least one check failed.          | For **Storage**, check the mount or S3 connectivity from this replica. The check times out after two seconds. |
| Not answering | Missed three 15-second check-ins.                   | Check the process and its database connection. A stopped replica may leave a stale row.                       |

The storage check tests reachability, not free space or the integrity of every file. The filesystem
check looks for the storage directory; the S3 check asks about a deliberately absent key. During
an upgrade an older replica may not recognize a newer check's name.

For monitoring, `GET /api/health` tests whether the HTTP process is alive. `GET /api/ready` tests
whether it can serve database-backed requests. A healthy process can still return 503 on readiness
while it connects or migrates. A replica appears here only **after** it attaches to the database.
It checks in immediately, every 15 seconds and on leadership changes. A clean stop removes the row;
a crashed replica's row expires after an hour. Match the host and process ID to `jobs.worker` when
[tracing a job](jobs.md#the-job-queue).

## Smart search

This section is hidden when [smart search](smart-search.md) is off. If the extension is missing
or too old, follow [the database instructions](smart-search.md#the-extension). Dismissing the
warning only hides it in that browser. A model download can take time. After it finishes, compare
the videos processed with the videos that have scrub previews, not the total size of the library.
Text search remains available while processing catches up.

## Rate limits

**Rate limits now** tells you which site asked the server to slow down. Look at the scope first:
a subtitle limit can leave downloads working. Then check the next attempt, consecutive limits and
how many downloads or links are waiting. **Over** means the wait has expired but no successful
request has cleared the record yet. There's no need to re-add the links.

**Recent rate limits** shows up to 100 actual limits from the last seven days. Waiting out a
[site cooldown](downloads.md#rate-limits) doesn't generate more rows. The log identifies the work,
not the user, because a limit affects the whole server. The people affected can get a notification
in [the bell](push.md#the-list-in-the-app).

Use the last error line, cooldown and retry time to distinguish a delay specified by the site
from Uroboros's estimate. An existing longer delay wins. For stored videos you have access to,
the link can open your library entry rather than the source site.

## Events

Select a **Task** and, optionally, an **Outcome**. **Did something** means the task made or recorded
a change. **Nothing to do** means it ran but didn't need to act. **Failed** includes details when
available. For example, if a check succeeded but didn't download a video, clear the outcome filter
and look for a wait, a filter, or a video that was already present when you subscribed.

| Task                  | What to look for                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subscription check    | Feed or full listing, new items, queued downloads, waits and exclusions.                                                                             |
| Stream channel check  | Live status, schedule changes, recordings and broadcast endings.                                                                                     |
| SponsorBlock re-check | The hourly pass and individual automatic checks, including segment, highlight or label changes. Manual and page-triggered refreshes aren't included. |
| Storage cleanup       | Files marked, files removed, bytes freed and failed deletions. The next 15-minute pass retries deletions.                                            |
| Keep-last             | Removals by subscription, including work completed before a failure. A quiet hourly pass gets one row.                                               |
| YouTube push          | Requests to the hub and its replies, including renewals, URL changes and denials.                                                                    |
| Automatic refetch     | Each [quality check](automation.md#a-better-copy-when-youtube-finishes-processing) and the outcome of a replacement.                                 |

Rows show the time, duration, summary and, where relevant, owner, subscription or channel and video.
A deleted source can still appear by its old name. Links open your own subscriptions and library
items, not someone else's library. Automatic SponsorBlock checks name the first person who had the
file. Server maintenance has no individual owner.

**Show older** loads another 50 rows and pauses automatic refresh of the event list so you don't
lose your place. The server keeps seven days. It logs work, not every scan for due jobs. A job cut
short by shutdown can run again without a row for the interruption. A failure to record an event
goes to the replica's log and doesn't stop the job.

**Before sharing diagnostics**, review the message. Error details are limited to 1,000 characters.
Uroboros redacts yt-dlp output, but database, storage and hub errors can include internal details.

The page uses `GET /api/admin/health`, `GET /api/admin/smart-search` and
`GET /api/admin/task-events` (filters `task` and `outcome`, pagination by `cursor`). These require
an administrator's browser session, not an API token.

[All guides](README.md)
