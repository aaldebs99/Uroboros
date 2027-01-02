# Downloads and storage

**Download** saves a video from a website to your Uroboros library. **Save** copies a library file
to your device. If you already have a local file, [upload it](uploads.md). If you just want to watch
a link without keeping it, [stream it](streams.md).

For a stuck download, check the [status on Downloads](#live-progress), then look for a
[site limit](#rate-limits), [size approval](#large-downloads) or [sign-in request](#site-logins).
Administrators can jump to [storage](#storage) or [moving an existing library](#moving-between-s3-and-a-filesystem).

<a id="flow"></a>

## Download a video or playlist

1. Choose **Add › Download** (the **+** on a phone) or open **Downloads**. Paste an HTTP or HTTPS
   link. If you omit the scheme, Uroboros assumes HTTPS.
2. Choose a [format profile](#format-profiles) or keep your default. Choose **Download**.
3. A single video queues automatically. For a playlist or channel, review the selection before
   queuing. Open **Downloads** to follow progress. Completed videos appear in your library without
   a page reload.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/downloads-dark.webp">
  <img alt="Downloads showing a playlist ready to pick, a transfer in progress, a site cooldown and a large download awaiting approval" src="screenshots/downloads-light.webp">
</picture>

### Pick videos from a playlist or channel

A playlist starts with all entries selected. For a channel with multiple tabs, Videos starts
selected; Shorts and Live don't. Check the count before you confirm. A warning means the list
reached the server's limit, normally 1,000 entries per group. To follow future uploads instead,
choose **Subscribe** and set up a [subscription](automation.md#subscribing).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/pick-videos-dark.webp">
  <img alt="Playlist picker with five of seven videos selected and a button to queue those five" src="screenshots/pick-videos-light.webp">
</picture>

You can close the picker and come back. Open the bell or **Downloads › Ready to pick** and choose
**Pick**. Your selection follows you across devices. Previews expire **24 hours after they're ready**,
not 24 hours after you last edited them. Paste the link again if it expired. **Cancel playlist**
or **Cancel channel** discards a preview without queuing anything.

### Find a video without a link

Press Ctrl+K (⌘K on a Mac) and choose **Search YouTube for …**. The search checks up to ten
results without saved logins. You can download individual results from the same search. They
don't become a playlist or appear in Ready to pick. Pasting a link in the same box checks your
library first. See [search shortcuts](library.md#search).

## Live progress

| What you see                                    | What to do                                                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The link is being checked                       | Wait while the server identifies the source. A failed link can appear separately from failed videos. |
| Ready to pick                                   | Open the preview and queue your selection. Nothing will download until you confirm.                  |
| Queued                                          | Check for a retry time, approval or broadcast wait. Otherwise a download slot may need to free up.   |
| Downloading, merging, postprocessing or storing | Let the server finish. Transferring the media is only one step. You can close the browser.           |
| Recording                                       | The file is growing. Use **Stop** to keep the recording so far, not Cancel.                          |
| Needs your OK                                   | Check the expected size and available space. Approve or cancel it.                                   |
| Failed                                          | Read the reason and expand **yt-dlp output** for details. Fix the cause before retrying.             |

A failed link normally remains visible for a day, longer if a cookie decision is still pending.
A video that you already have or are getting can be skipped. If another user already downloaded a
compatible copy, your entry can be ready immediately. You don't see their library, tags or history.

The default is three active downloads per person (`UROBOROS_MAX_ACTIVE_DOWNLOADS_PER_USER`). New
items and pasted links take priority over a subscription's initial backfill. Jobs with the same
source, format profile and file settings can share a single fetch. A transfer can therefore finish
for several people at once. [Cookie-authorized downloads](#cookies) have different rules.

### Live updates and API clients

The app uses `GET /api/downloads/events` for server-sent events. One tab can relay updates to
others in the same browser. On reconnect the app reloads the lists because messages may have been
missed. Check that a reverse proxy isn't buffering the event stream if progress updates only after
a reload. Progress is published up to twice a second, plus phase changes. The database keeps the
last sample for a minute. An admin's **Everyone** view opens a separate stream (`?all=true`).

For scripts, `POST /api/downloads` accepts `url` and an optional `profileId`. A request tracks the
link; a download tracks an individual video. Check `GET /api/downloads/requests/{id}` for the
request state. For `choosing`, save `entryIds` with `PUT /api/downloads/requests/{id}/selection`
or queue them with `POST /api/downloads/requests/{id}/queue`. `GET /api/downloads/requests` lists
pending picks, `/api/downloads/links` lists problem links, and `/api/downloads?active=true` lists
queued and running downloads. See [the API document](sharing.md#the-api-document).

## Rate limits

**If a retry time is shown, you don't need to resubmit the link.** The site has asked the server
to slow down. Uroboros holds affected work, then spreads retries over about 15 seconds. Waiting
doesn't use a retry attempt. You can still cancel a waiting download.

A limit usually applies to everyone using that server for the same site. Short YouTube links and
regular YouTube links count together. Common causes include HTTP 429 and some YouTube verification
challenges. The server honors a delay the site reports. Without one, the first wait is five minutes,
doubling on repeated limits up to two hours. A longer wait already in progress wins.

**Subtitles have a separate cooldown.** A video can be ready before its captions. The server keeps
any tracks it received, stores the video and schedules missing tracks separately. Subtitle waits
start at 15 minutes and can reach six hours. See [subtitle selection](library.md#subtitles-and-chapters)
if a particular language never arrives.

A waiting download, link or subtitle request can appear in the [bell](push.md#choosing) once, not
as repeated pushes. Administrators can see actual site responses and retry times in
[Admin › Health](health.md#rate-limits).

## Large downloads

By default, a file estimated to exceed **30 GiB** waits for approval. On **Downloads**, choose
**Download anyway** to continue or **Cancel** to stop. Closing the [toast](push.md#asking) just
hides the question. The download stays in the queue without occupying an active slot.

This is an approval threshold, **not a hard size cap**. The estimate is available only after yt-dlp
chooses formats and may combine separate video and audio files. A live stream or another source
with no estimate can start without asking. Check [scratch space](#scratch-space) before recording.

The check also applies to subscriptions, retries and MCP requests. If several people are waiting
for the same fetch, one approval can let it complete for everyone. `POST /api/downloads/{id}/confirm`
or the `confirm_download` MCP tool approves a held item. An item that isn't held returns 409.

Set `UROBOROS_LARGE_DOWNLOAD_BYTES` in bytes, or `0` to disable the prompt. Raising the threshold
can release existing holds when the leader next reconciles the queue, normally within a minute.

## Cancel and retry

**Cancel** stops your request. If another person still needs the same fetch, it continues for
them. Otherwise the worker stops it and removes the partial files. **Retry** starts a failed or
canceled download from scratch. It doesn't reuse a previous decision to use cookies. Members
manage their own downloads. Admins can manage other downloads but can't authorize someone else's
cookies.

Temporary network, timeout, storage and unknown errors get up to three total attempts with
increasing delays. Permanent problems, such as a rejected username or password, need your attention.
A worker interrupted by a deployment can restart without spending an attempt.

<a id="cancelling-a-playlist"></a>

### Canceling a playlist

After queuing, find **Downloads › Downloading from playlists** and choose **Cancel the rest**.
This stops the queued and running items in that batch. Completed files stay in your library.
Failed items keep their status. You can retry individual canceled videos. This is different from
canceling the preview before selection.

## Live links

Paste the broadcast URL or choose [Download VOD](streams.md#download-vod) while watching. Uroboros
tries to record from the **start of the broadcast**, not from when you joined. It depends on the
site making a rewind or recording available. For example, Twitch may provide a growing recording;
YouTube rewind can cover up to the previous 120 hours. There is no guarantee the start is available.

| Situation                        | What happens                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Recording is in progress         | Downloads shows bytes so far, updated about every five seconds. The recording uses one active slot.                                      |
| You choose **Stop**              | The worker finishes and saves the partial recording for everyone waiting on that fetch. The same happens at the 48-hour recording limit. |
| You choose **Cancel**            | You give up your request without saving a partial copy.                                                                                  |
| No replay is available yet       | Look under **Waiting for broadcasts to end**. The server checks again every five minutes. **Discard** stops waiting.                     |
| A recording exhausts its retries | It releases the slot and waits for the broadcast to finish before trying the archived video with fresh attempts.                         |

If the source only offers a recording after the event, the server looks for the archived broadcast,
not an unrelated highlight. Waiting for a broadcast is limited to two days. If no matching recording
is available, the request can fail. A deployment interrupting an active recording can cause it to
start over from the beginning.

After recording, Uroboros tries to refresh the title, chapters and thumbnail. It uses the recorded
file's actual length. A stopped recording isn't mistaken for the complete video. Requesting the
broadcast again can replace that partial copy with the complete recording while preserving your
tags and progress.

## Refetch

Pasting the same URL with the same profile normally reuses a stored file. To check for a change,
choose **⋮ › Refetch** on your own eligible video. Uroboros compares the site's format IDs and
available size or modification information. This is **not a byte-for-byte comparison**. When the
available information matches, you can choose **Fetch anyway**. When it differs or the result is
inconclusive, a manual refetch can download a new version.

The new version becomes current for your entry. You can [switch back](library.md#versions). A
subscription's [automatic quality checks](automation.md#a-better-copy-when-youtube-finishes-processing)
use stricter rules and can replace the old file. Neither type of refetch uses exported cookies.

## Format profiles

Choose a default in **Settings › Profiles**. It applies when you submit a request without choosing
another profile. Changing playback quality in the player won't change the download profile.

| Built-in profile           | Good for                                                       |
| -------------------------- | -------------------------------------------------------------- |
| **Best available**         | The highest available resolution. This is the initial default. |
| **Best up to 1080p (MP4)** | A smaller video for everyday viewing.                          |
| **Up to 720p (MP4)**       | Smaller screens or limited storage.                            |
| **Audio only (Opus)**      | Keeping the site's Opus audio when available.                  |
| **Music (MP3)**            | MP3 with metadata and cover art.                               |
| **Podcasts (M4A)**         | AAC audio with metadata and chapters.                          |

### Choose the output

**Quality** caps resolution at 4K, 1440p, 1080p, 720p, 480p or 360p, or lets the site offer its
best. **Video codec** is a preference, not a requirement. For example, preferring H.264 doesn't
prevent a higher-resolution VP9 file from winning. The built-in video profiles favor AV1 and MP4
with AAC. The server can [convert incompatible files during playback](transcoding.md).

**Container** controls how separate video and audio streams are merged. A ready-made file from
the site can keep its original container. MP4 favors AAC and WebM favors Opus. WebM doesn't accept
H.264 or H.265 in these profiles. Audio-only profiles offer Opus, M4A, MP3, FLAC or WAV. Lossy
presets favor stereo; FLAC and WAV can keep surround sound. Converting a lossy source to FLAC
won't recover missing detail.

**Subtitles** controls whether to fetch tracks, which languages to request (up to 16), and whether
to use automatic captions when human captions are unavailable. New profiles and built-ins default
to English with automatic captions enabled. Changing this setting doesn't redownload existing
files. See [Subtitles and chapters](library.md#subtitles-and-chapters).

**Advanced** shows custom selectors and allowed yt-dlp arguments. Use the Subtitles controls
instead of subtitle flags. The server checks flags and values both when saving and running a
profile. Rate limits must be at least `100K`, retries at most 50 and sleeps at most 300 seconds.
Very slow transfers can hit the six-hour download timeout. Cutting a file with profile arguments
can invalidate [SponsorBlock timings](automation.md#sponsorblock).

### Change or reset a profile

Editing a built-in creates a **personal copy**. Your default and subscriptions using that built-in
move to your copy. Other accounts keep the original. Deleting a built-in hides it for you, but
only after you switch any subscriptions that use it to another profile.

You can't remove your last profile. You also can't delete a personal profile while a download,
subscription or library file uses it. Changing your default alone doesn't remove those references.

**Reset to defaults** restores built-ins and the original default. Your personal profiles and their
subscriptions remain. If a personal name conflicts, the app adds “(yours)” or a numbered variant.
Queued downloads keep the settings they had when queued. Changing file-producing settings creates
a new profile revision for future downloads; existing files aren't converted.

## Site logins

A login for another site is separate from your Uroboros password. Open **Settings › Logins** and
choose a supported site. If a link says sign-in is required, add your own credentials and try it
again. If sign-in failed, verify the saved username and password first. YouTube and Twitch aren't
available for password sign-in.

**Saved passwords and cookies have different sharing rules.** A link check uses the requester's
saved logins. Subscription checks use the subscriber's logins. A normal shared download can use
the earliest waiting user's available login for each site, and its file can be reused by others
requesting the same video and profile. There is no administrator-supplied site account.

### Server setup for credentials

Set the same `UROBOROS_SECRETS_KEY` on every replica and back it up separately from the database.
Generate a strong random value, for example with `openssl rand -hex 32`. The server accepts a
passphrase of at least eight characters and derives a key with Argon2id. It also accepts a legacy
32-byte key encoded in standard base64. **Replacing the key does not rotate existing records.**
Without the original key, owners must enter their credentials again. With no key, saving is disabled.

Passwords and cookies are encrypted separately per owner and site. A worker passes passwords to
yt-dlp in a private temporary `.netrc` rather than on the command line. Only a signed-in browser
can manage its owner's saved credentials. API tokens can't manage them.

## Cookies

**Avoid exporting cookies unless you understand the risk.** A cookie can grant access to an account
without its password. Using it with a downloader may cause a site to restrict or ban the account.
An exported file may contain sessions for unrelated sites. Don't send it to another person, include
it in a support request or put it in source control.

If you decide to use your own cookies, open **Settings › Logins › Cookies › Add cookies**. Review
the warning and choose a `cookies.txt` file in Netscape format (up to 20 MiB). The dialog explains
how to export it. Some sites, particularly YouTube, can expire exported sessions quickly. The
browser lists sites with none selected. Select only
the site you intend to use and choose **Save**. Only those cookies are sent, and the server filters them again. Protect
or remove the local export afterward. The app lists sites and last-use times, not the saved secrets.
Remove a site's cookies when you no longer need them.

### What you authorize

Saving cookies **doesn't start using them**. On **Downloads**, look for **Try with my cookies**
next to a failed link or download that might need a login, or one waiting on a site limit. Choose
it, then confirm **Use my cookies** for that item only. Only the owner can approve, never an
administrator acting for them or an API token.

If you save cookies after a failure, the button can appear on eligible rows still listed. Only
new failures or waits can trigger a [toast](push.md#asking) on your devices.

For a single link, approval covers inspection and a resulting video on the same site. A video
hosted elsewhere needs separate approval. A playlist opened with cookies has a separate unchecked
option to use them for selected downloads. Without that choice, downloads try without cookies.
A size hold or automatic network retry is still the same download. A new **Retry** starts without
cookies. A refusal from the site ends the authorization. If the site no longer accepts the cookies,
check the account and export before trying again.

Subscriptions, automatic upgrades, streams, channel checks, searches, hover previews, Refetch,
later subtitle jobs and repeated broadcast checks **never use your saved cookies**. A cookie run
uses that site's cookies instead of saved passwords. It runs separately from the normal site
cooldown and doesn't change that cooldown. Only one cookie download per person runs at a time,
in addition to regular slots.

If an ordinary stored copy is available, Uroboros can use it without contacting the site. A file
actually fetched with cookies belongs to that account and isn't reused by other users' downloads.
You can still share it deliberately. Details, thumbnails, subtitles and hover previews are common
to people who already have the same video. The worker uses a private temporary cookie file, disables
yt-dlp's cache and strips cookies and sensitive request headers from stored metadata.

## Saving a file

On a video, choose **Save** to download the current version as `<title>.<ext>`. When applicable,
choose **Original file**, [Without sponsors](transcoding.md#saving-without-sponsorblock-segments)
or [This clip](transcoding.md#clips). The last two can take time to prepare. Check **Downloads ›
Copies to save**. A public link offers a download only if the owner enabled it.

In the installed iPhone or iPad app on HTTPS, Uroboros tries to hand the download to Safari so
the file viewer doesn't replace the app. Check **Files › Downloads**. The handoff depends on an
iOS 17 or later Safari feature. If it fails, try opening Uroboros in Safari directly. HTTP sites
and clips shared with you may still open the iOS file viewer.

Safari doesn't share the installed app's session cookies. The app can create an hour-long save link
for a visible entry or your own finished export. It supports repeated range requests and rechecks
access each time. Treat it as a secret. Public links use their own download URLs instead.

The file endpoint is `GET /api/library/{id}/file` for the current version or
`GET /api/exports/{id}/file` for a ready copy. The corresponding `POST` endpoints end in
`/save-link` instead of `/file` and return `url` and `expiresAt`.

## Storage

The database records **which files belong to which entries**. The storage backend holds the bytes.
Back up both. All replicas must see the same store. Changing `UROBOROS_STORAGE` by itself doesn't
move any files.

| Backend      | What to configure                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `s3`         | An existing bucket, endpoint, region and credentials. The supplied Compose stack uses RustFS and initializes the bucket. Check path-style addressing for your provider. |
| `filesystem` | `UROBOROS_STORAGE_ROOT` on a shared, writable volume. Compose mounts `media-data` at `/media`. Mount a host directory there if you want files outside the named volume. |

The [configuration table](../README.md#configuration) lists all S3 settings. If you set
`UROBOROS_S3_PUBLIC_URL`, browsers must be able to reach it. File requests can redirect to a
presigned URL valid for 15 minutes. Without it, the server serves the file with range support.

Keys use IDs rather than titles, for example `media/<mediaId>/<profileId>-<revision>.<ext>`.
Thumbnails, metadata and subtitle tracks have separate keys. Renaming an item doesn't move it.
Older installations may contain paths based on titles; leave those in place. Removing a library
entry doesn't immediately free its file. [Cleanup](automation.md#the-reaper) checks other entries
and saved versions first. Keep top-level directories in place, especially on NFS where a client can
cache a missing directory and briefly miss new files beneath it.

### Moving between S3 and a filesystem

`storage copy` reads the current database and source settings, then copies referenced files to the
store described in a separate settings file. It keeps the same keys and doesn't delete from either
store. It includes saved files, metadata, thumbnails, subtitles, previews and completed exports,
not temporary stream or playback segments. It isn't a database backup or a general bucket mirror.

1. Back up the database and source store. Prepare the destination. For a filesystem, mount the
   directory in the container and make it writable by UID 65532. For S3, create the bucket first.
2. Create a private `target.env` with the **destination** settings. For the Compose media volume,
   use `UROBOROS_STORAGE=filesystem` and `UROBOROS_STORAGE_ROOT=/media`. For S3 use
   `UROBOROS_STORAGE=s3` and the destination's `UROBOROS_S3_*` values. Keep the running service
   pointed at the source for now. The container runs as UID 65532 and needs read access to the
   mounted file. On Linux with standard Docker UID mapping, one option is `chmod 600 target.env`
   followed by `sudo chown 65532 target.env`. With user namespaces, grant the mapped host UID
   read access instead. Don't make a file containing credentials world-readable.
3. Check the plan and then run the initial copy while the app is online. Use the same Compose
   project and overlays as your running stack.

   ```sh
   docker compose run --rm -v ./target.env:/target.env:ro uroboros \
     node /app/storage.mjs copy --to /target.env --dry-run
   docker compose run --rm -v ./target.env:/target.env:ro uroboros \
     node /app/storage.mjs copy --to /target.env
   ```

4. Finish or cancel pending uploads. Stop all app replicas (`docker compose stop uroboros` in the
   standard stack). This ends active streams. Leave the database and storage available. Repeat
   the copy command **without** `--dry-run` to catch changes since the first pass.
5. Review missing and failed files. Once satisfied, switch the service to the destination settings.
   In the supplied stack, `.env` can change `UROBOROS_STORAGE`, but `compose.yaml` sets the S3
   endpoint, bucket, credentials and path-style setting for RustFS. **For a different S3 service,
   override those values in the `uroboros` service's `environment`**. The copy command's
   `target.env` doesn't change the running service.
6. Recreate the service with the new settings and any required overlays. Verify playback,
   thumbnails, subtitles and a new download before retiring the source. Remove the temporary
   settings file when you're finished.

The copier skips equal-size files and checks sizes, **not checksums**. A missing source key is
reported but doesn't make the command fail. Exit 0 means the copy completed, 1 means a transfer or
connection failed, and 2 means invalid settings or usage. `--concurrency N` defaults to four files.
A restarted copy can leave unreferenced files if the original was removed during the first pass.
Before any new writes, rolling back is a settings change. After new writes, copy back first.

## Scratch space

Downloads, recordings, subtitle jobs, preview generation and exports need temporary local space.
Allow room for the separate source tracks **and** the merged output, multiplied by concurrent jobs.
A recording grows here until it ends. A large S3 bucket doesn't increase scratch space.

Set `UROBOROS_WORK_DIR` to change the location. With filesystem storage the default is
`.uroboros-work` inside the storage root, so a finished file can be renamed rather than copied.
With S3 the default is `$TMPDIR/uroboros-work`, which can be memory-backed in Compose. For large
jobs use a suitably sized disk.

For long recordings and storage moves, check the destination's maximum object size before starting.
S3 allows 10,000 parts. For files on disk the SDK reads the file size and increases the part size
above its 5 MiB minimum as needed. **48.8 GiB isn't a fixed file limit** for these transfers.
[Browser uploads](uploads.md#sending-the-file) use a separate, fixed 8 MiB part size.

Each run has its own directory. Active runs update it every five minutes. Workers remove their
folders on completion and sweep abandoned ones after an hour of inactivity, at startup and every
15 minutes. Credential files stay in private temporary directories, not the shared work folder.

## JavaScript challenges

Some YouTube formats require a JavaScript challenge. The supplied image includes yt-dlp's solver
scripts and uses its bundled Node runtime. You don't need to install a solver in your browser.
For missing formats, check the selected profile and the worker's error output before changing
the server image.

## What a download can reach

**Grant download access only to people you trust with the server's network access.** The worker
requests URLs from the server, follows redirects and can reach private addresses accessible from
that container. The same applies to [streams](streams.md). File-format restrictions on ffmpeg
aren't a network boundary. If users shouldn't reach internal services, enforce outbound access
rules with a firewall or egress proxy. Review error details before sharing logs.

## See also

[Subscriptions and cleanup](automation.md) covers scheduled downloads and retention.
[Background jobs](jobs.md) explains shared fetches, worker restarts and queue recovery.
[Health](health.md) helps diagnose site limits and storage failures.

[All guides](README.md)
