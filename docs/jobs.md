# Jobs and messages on Postgres

Uroboros doesn't need a separate queue service. Each replica serves HTTP requests and picks up
background jobs from the same Postgres database. If you run several replicas, a job can start on
one and resume on another. They need access to the same [media storage](downloads.md#storage).

For an individual download, check **Downloads** first. For a missed schedule, a site cooldown or
an unresponsive replica, start with [Admin › Health](health.md). The queue contains **current work,
not a history**. A missing row can mean the job finished or exhausted its retries. Check the
feature's own records, events and server logs to tell which.

## The job queue

A queued job becomes eligible at `run_at`. A future time can indicate a scheduled check or retry,
not a stuck worker. A running job has a worker and a **lease**, the deadline by which the worker
must renew its claim. A lease isn't a limit on how long a download can take.

| Queue        | Work                                                                                            | Lease | Stalls allowed |
| ------------ | ----------------------------------------------------------------------------------------------- | ----- | -------------- |
| `probe`      | Inspect links, check streams and broadcasts, refresh subtitles or SponsorBlock, check refetches | 30 s  | 1              |
| `download`   | Fetch a file for one or more waiting downloads                                                  | 60 s  | 2              |
| `notify`     | Deliver push notifications                                                                      | 30 s  | 1              |
| `playback`   | Prepare playback segments                                                                       | 60 s  | 1              |
| `automation` | Check subscriptions or download the latest items                                                | 30 s  | 1              |
| `upload`     | Assemble and inspect an upload                                                                  | 60 s  | 2              |
| `export`     | Create a clip or a copy with segments removed                                                   | 60 s  | 1              |
| `preview`    | Generate hover and timeline previews                                                            | 60 s  | 1              |
| `stream`     | Pull media while someone watches                                                                | 20 s  | 1              |
| `live`       | Check saved channels for live broadcasts                                                        | 30 s  | 1              |
| `pictures`   | Fetch the smart search model or process preview frames                                          | 60 s  | 2              |

Two queues space out starts across **all** replicas. `automation` starts at most one job every two
seconds; `live` starts at most one every 250 ms. Adding replicas doesn't raise those limits.

### From request to result

`JobQueue.add` in `apps/server/src/jobs/queues.ts` inserts the job and wakes the queue. An optional
key prevents a second live job with the same key. For example, several people requesting the same
file can share a fetch. Once the row goes away the key is available again. Pass a transaction when
the job must commit with the request that created it. A rollback then discards both the row and the
wake-up.

Each runner claims the oldest due work up to its free capacity. `FOR UPDATE SKIP LOCKED` keeps
replicas from claiming the same row. Claiming counts an attempt and records a random token in
`locked_by` with a deadline in `locked_until`. The transaction ends immediately; the worker doesn't
hold the claim connection during the job. It renews leases halfway through each lease period.
Queue updates check the claim token so a previous worker can't finish a job it no longer owns.

Success deletes the row. A normal error retries after a fixed or exponentially increasing delay
until attempts run out. `UnrecoverableError` drops the job immediately. `RequeueError` returns it
without spending an attempt, for example when shutdown interrupts a download. Idle runners sleep
until work is due, at most five seconds. A notification, reconnect or free slot wakes them sooner.

### What happens after a restart

Every 15 seconds the leader checks for expired leases. Each recovery counts a stall, returns the
attempt and makes the job available again. **Stalls and ordinary failures have separate limits.**
For example, a stream can be reclaimed in roughly 35 seconds: up to 20 seconds for the lease and
15 for the sweep. If the next stall exceeds the allowance, the queue drops the job. Reconcilers
can recreate missing jobs for downloads, playback sessions and streams that still have viewers.

On a clean shutdown a replica stops taking jobs and returns stream pulls immediately. Other jobs
get time to finish. The replica interrupts fetches and playback runs five seconds before its worker
grace period ends so they can requeue. Jobs left after the deadline count as stalls.

## Messages between replicas

Postgres `LISTEN`/`NOTIFY` signals that something changed. **A notification isn't durable.** Use a
row for state that must survive a disconnect. A transaction sends its messages only on commit.
Standalone sends don't wait for a WAL flush. Keep each payload under 8,000 bytes.

| Channel              | What it signals                                                   |
| -------------------- | ----------------------------------------------------------------- |
| `uroboros_jobs`      | A queue should look for work.                                     |
| `uroboros_downloads` | Download state, progress and other live UI updates.               |
| `uroboros_cancel`    | A worker should cancel a fetch or stop and keep a recording.      |
| `uroboros_playback`  | A player needs segments, segments are ready, or playback stopped. |
| `uroboros_streams`   | A viewer jumped or new stream data became available.              |

Each process keeps one dedicated `uroboros:listen` connection outside the pool. It receives its own
messages too, but only in the same database. It pings every ten seconds and reconnects with delays
from one to 30 seconds. Postgres doesn't replay missed messages. On reconnect, job runners check
the queue and live download connections close so browsers reconnect and refresh their data. See
`apps/server/src/db/notifications.ts` for the resync hooks.

## Short-lived state

Some shared tables are **unlogged**. A Postgres crash can empty them; restarting an application
replica alone does not. Saved files aren't affected. If a playback session is lost, the watch page
tries to start a new one at the current position. If that fails or the session is lost again within
30 seconds, choose **Try again**.

| Tables                                               | What can reset                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `job_limits`, `signin_failures`                      | The next allowed job start and sign-in failure windows.                 |
| `download_progress`                                  | The latest progress sample. A running worker reports again.             |
| `playback_live`, `playback_segments`                 | Session ownership, viewer deadlines and the list of available segments. |
| `stream_live`, `stream_view_live`, `stream_partials` | Active pull and viewer state and partial stream data.                   |
| `replicas`                                           | Health check-ins. Live replicas report again within 15 seconds.         |

Readers ignore expired state. The leader sweeps expired records, session state follows its parent
record, and each health check-in clears replica rows more than an hour old.

[All guides](README.md)
