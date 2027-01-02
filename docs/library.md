# Library

Your library holds videos and audio you've [downloaded](downloads.md), [uploaded](uploads.md) or
added from a share. Open **Shared › With me** for items other people shared but you haven't added.
A [stream](streams.md) doesn't become a library item just because you watched it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/library-dark.webp">
  <img alt="Library with a download in progress, saved videos and a mini player offering to resume a video in the lower right corner" src="screenshots/library-light.webp">
</picture>

To find a moment in a video, try [Search](#search). To organize your collection, start with
[channels and playlists](#channels-and-playlists), [tags](#tags) or [bulk editing](#editing-several-at-once).
For a different copy of a video, see [Versions](#versions).

## Videos and audio

Open **Videos** for files with a picture and **Audio** for sound-only files, including music with
cover art. Each view has its own watched, tag and sort filters. Searching from either view looks
across both kinds. You can also find both together on channel and playlist pages.

The unfiltered Videos view can start with [channels that are live now](streams.md#channels), then
videos currently downloading. Audio shows its own active downloads. Choose an in-progress tile to
open **Downloads**. Items still waiting in the queue don't get a tile. A finished download or
upload appears automatically.

If you don't see these rows, clear your search and tag filters and choose **All**. Sorting alone
doesn't hide them. For a missing live channel, open **Streams**, edit the channel and make sure
**Show in Library while it's live** is on. See [Hiding from the library](#hiding-from-the-library)
for other reasons an item may be missing.

## Search, filters and paging

Use **All**, **Unwatched** or **Watched** to narrow a list. **Newest first** means when you added
the file. Choose **Upload date** for when it was published, **Title** for alphabetical order or
**Longest first** for duration. Scroll to load more. Use the link above a playing video to return
to the results and filters you started from, even after watching several videos.

### Search

Press **Ctrl+K** (⌘K on a Mac) or tap the search button on a phone. Start typing for quick matches,
then choose **See all** to explore the full results. Highlighted text shows what matched. Select a
chapter, caption line or picture to play from that moment. Opening the tile uses its strongest
match; if that's the title, channel or description, the player resumes from your saved position.

| If you remember…         | Try this                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Part of a word           | Search for `kube` to find “Kubernetes”. Matching ignores case.                                               |
| An exact phrase          | Search for `"solar weather"`. Quotation marks keep the words together and disable picture matching.          |
| Something someone said   | Search the words and choose **Captions**. Open the timestamp to hear the line in context.                    |
| What a scene looked like | Search for `a dog on a beach` and choose **In the picture** if [smart search](smart-search.md) is enabled.   |
| The original URL         | Paste it to look for saved copies. If there isn't one, choose to download, pick a format or stream the link. |

The other search filters are **Everything**, **Title or channel**, **Chapters** and **Descriptions**.
For text results, all terms must appear together in the video's title, channel and description
considered as a group, in one chapter title, or in one short passage of captions. A word in a title
and another only in a chapter won't suffice. If a line is missing, try fewer words or check
[which captions were indexed](#why-a-visible-caption-might-not-match-a-search).

Use 3–200 characters and up to eight distinct terms. At least one term needs three consecutive
letters or digits. `OR` and `-word` are literal text, not operators. Searches use your
[edited details](#your-own-details) instead of the original fields you replaced. Search includes
hidden videos. If a broad search times out, try a more specific phrase.

### Search shortcuts

The quick list shows up to eight text results or five URL matches. Use the arrows to move through
it. **Search YouTube for …** searches the site, not your library. On a YouTube result, Enter or
Ctrl+D downloads, Ctrl+S streams and Ctrl+O opens the video on YouTube. Use ⌘ instead of Ctrl on
a Mac. The download and stream shortcuts also work for an unsaved pasted link. Elsewhere, your
browser keeps its usual shortcuts.

### How results are ranked

Relevance adds the scores for matching places. A title match is worth 2,000 points, a match that
needs the channel name 600, a chapter 400, captions 250 and a description 150. The closest
qualifying picture adds 100–400. Newer entries break ties. A matching frame can surface a video
with no text match. Quoted searches use only the words. Use a place filter to search just that
part of the video.

## Channels and playlists

**Channels** groups the files you have, not everything a creator has published. Channels with the
most entries come first. A site may not supply a channel. In that case, the tile can show the site
name without a channel link. A custom channel name can [move a video](#your-own-details) in your
library without changing the source.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/channel-dark.webp">
  <img alt="Channel page with the downloaded video count, Hide from library and Select controls" src="screenshots/channel-light.webp">
</picture>

**Playlists** includes lists you make and YouTube playlists you queue or follow that contain videos
you have. A channel tab isn't a playlist. See [Playlists](sharing.md#playlists) to reorder a manual
list, copy a YouTube playlist or play a list in sequence.

### Hiding from the library

Open a channel or playlist and choose **Hide from library**. This hides its videos for **you** in
Videos, Audio and **From your library** beside the player, including on stream pages. It doesn't
delete files, stop subscriptions, remove shares or hide anything for another account.

Choose **Show hidden** in Videos or Audio to include hidden items temporarily. To undo the setting,
return to the channel or playlist marked **Hidden from library** and toggle it off. If a video is
still missing, check the other playlists it's in. **Any** hidden playlist or channel can hide it.

Hidden channels also hide future downloads from that channel. Moving an item into or out of a
channel changes whether it matches. An active download can be hidden by a known channel before it
finishes; playlist hiding applies once the entry is in the library. If you've hidden a channel,
a new download tile can wait until the server knows which channel it belongs to.

Search, the quick search list, channel and playlist pages, **Up next** and **Shared** still show
hidden videos. Hiding isn't an access control. Neither hiding nor showing a video overrides
[retention](#keep-and-retention).

## The item page

Open a tile to play the video or listen to the audio. Use the player's settings to choose
**Captions**, change **Quality** or inspect **Stats**. If the browser can't play the original file,
the server can [prepare a compatible stream](transcoding.md). That doesn't change the stored file.
Audio plays over its artwork or a music symbol.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/watch-dark.webp">
  <img alt="Watch page with video, creator, description, tags, action buttons and suggestions from the library" src="screenshots/watch-light.webp">
</picture>

Use **Save** for a file on your device, **Save to playlist** to organize an entry, and **Share**
to give someone access. **⋮** offers actions such as editing details, resetting watch progress,
opening the original site and removing an entry. What you see depends on ownership and the source.
For example, you can't change the owner's tags on a video shared with you.

**From your library** suggests recent visible entries, excluding the one playing. A playlist
replaces those suggestions with **Up next**. The back link above the player returns to where you
started, or to Library if you came from an external link.

### Player shortcuts

These keys work across the watch page unless you're typing, using a menu or dialog, or watching
in the mini player. Focused buttons and links keep their normal activation keys.

| Keys           | Action                                                        |
| -------------- | ------------------------------------------------------------- |
| Space or `k`   | Play or pause                                                 |
| Left / Right   | Seek back or forward five seconds                             |
| `j` / `l`      | Seek back or forward ten seconds                              |
| `0`–`9`        | Jump to 0%–90% of the timeline                                |
| Home / End     | Go to the beginning or end                                    |
| `,` / `.`      | Pause and step back or forward one frame                      |
| Up / Down, `m` | Adjust volume, or toggle mute                                 |
| `<` / `>`      | Slow down or speed up                                         |
| `c`            | Toggle captions                                               |
| `f` / `i`      | Toggle fullscreen or picture in picture, where supported      |
| Enter          | Jump to a SponsorBlock highlight ahead of you, when available |

On touchscreens use the center play/pause control. On an iPhone, fullscreen in the Home Screen app
fills the screen with Uroboros's own controls. In a Safari tab it uses the iOS player instead.
Use Safari if you need picture in picture; [WebKit doesn't offer it in the installed iPhone app](https://bugs.webkit.org/show_bug.cgi?id=303885).

### SponsorBlock

Timeline bands show contributed segments. Stronger bands indicate automatic skips. Choose **Unskip**
to watch a skipped segment or seek into it. A label on the thumbnail such as **Exclusive access**
describes the whole video. Choose **Settings › SponsorBlock** to change colors and separate video
and audio preferences. For missing segments try **⋮ › Refresh SponsorBlock segments** on your own
eligible video. See [how SponsorBlock works](automation.md#sponsorblock).

## Watch progress

The bar under a tile shows where you stopped. The player reports progress about every ten seconds,
on pause and at the end. At 90% the video counts as watched. Going back to an earlier part doesn't
undo that status. Your progress is shared across your copies of the same video, not with other users.

Choose **⋮ › Mark as unwatched** to clear the position and watched date. This also restarts and
pauses an open video, even one you only started. **Mark as watched** sets the status without
requiring you to play to the end. A timestamp link (`?t=62`) overrides resume for that opening,
not for the next item in a queue.

## Mini player

Leave the page **while the video or stream is playing** to keep watching in the corner. If you
pause first or the video has ended, leaving closes it. Opening another video replaces it. Playlists
can advance in the mini player. Public links don't have one.

On desktop, select the picture to play or pause. Drag the card to another corner or drag its inner
corner to resize it. With that handle focused, arrow keys resize it and Shift plus an arrow key
moves it between corners. This browser remembers its size and position. **Expand** takes you back to the full page.
On a phone the player sits above the tabs. The play icon fades during playback. Swipe down to close.

### On the person's other devices

A device that isn't already playing something can offer **Resume here** for the last video or stream
you started elsewhere. It doesn't load the media until you accept. Starting here doesn't stop the
first device. Closing the offer clears it on other devices without interrupting active playback.
An on-demand stream restarts near your position; a live stream returns to live.

An offer lasts up to seven days, or 12 hours for a live stream. Finishing, reaching the watched
threshold or marking the video unwatched can clear it. Losing access to a share also prevents
resuming it. A browser generally doesn't offer its own paused playback back to itself.

To disable both the small player and cross-device offers, turn off **Settings › Preferences › Mini
player**. This clears the current offer and applies to all your devices. **Appearance** and **Size**
in the same settings are local to this device.

## Versions

Use **⋮ › Refetch** to check whether a site has a different copy. This uses the current settings of
the entry's format profile and can take time if the site is [rate limiting](downloads.md#rate-limits).
It doesn't use exported cookies. The option requires your own entry, a source URL and a profile
that's built in or belongs to you. An upload or a file added from a share using someone else's
personal profile may not have it.

Uroboros compares a **source fingerprint**, not a checksum of the finished video. It looks at
format IDs, exact sizes when available, YouTube's modification time and, for eligible single files,
ETag or Last-Modified information from a one-byte request. If all source files appear unchanged,
the app offers **Fetch anyway**. A manual refetch can proceed when there's too little information
to decide. You can't start a second refetch of that entry while one is pending.

Once the new file is ready, it becomes current. The previous version stays on your entry. Select
the **video title** above the details to switch versions. The menu appears only with multiple
versions, newest first, with the recorded title, date, time and resolution. A check marks the current
version. The player keeps your position when switching. If another entry in your library already uses that exact file,
Uroboros won't assign it to a second entry.

**Your shares and Save follow the current version.** Other people who already added their own copy
keep it. A clip or sponsor-free copy made from a different version isn't reused for this one.
[Automatic subscription upgrades](automation.md#a-better-copy-when-youtube-finishes-processing)
can replace an older file rather than keeping every version.

**Delete this version** in the watch page's **⋮** menu removes the current version after confirmation.
Check the warning first: clips and exported copies tied to that version, and links to those copies,
can be lost. The newest remaining version not already playing in another entry takes over. You can't
delete the only version or one with no eligible replacement. Use **Remove** to delete the entire
entry. A stored file remains while any entry plays or keeps it as a version.

## Clips

Choose **Clip** to start with a 30-second range at the playhead, or less for a short video. Drag
**Clip start** and **Clip end** on the timeline. With a handle focused, arrows move one second,
Shift plus arrows or the page keys move ten seconds, and Home or End moves to the available bounds.
The range must last at least one second. Escape or another press of **Clip** leaves selection mode.

**Save clip** bookmarks the range of your own video under **Library › Clips**. **Save › This clip**
creates a file under [Downloads › Copies to save](transcoding.md#clips) instead. Before sending a
link, check [whether you're sharing just the clip or the whole video](sharing.md#clips).

Saved clips appear newest first. Use **⋮** to rename a clip (up to 200 characters) or remove its
bookmark. An empty name restores the video title. Removing the source entry removes its bookmarks.
Playing a saved clip shows its own timeline starting at 0:00, the overlapping chapters and no
SponsorBlock skips. It stops at the end. **Show full video** continues from the same moment in the
original. A link to a saved clip you no longer have can open the full video instead.

## Your own details

Choose **⋮ › Edit details** to change a downloaded video's title, description or channel. Changes
apply to your copies of that video, your search results and what people see through your shares,
including public link previews. Someone with their own entry can keep different details. If you're
the uploader, [editing your upload](uploads.md#editing) changes the underlying details for everyone.

The editor shows original values next to fields you changed. Choose **Reset** to return to the
source details. Fields you haven't overridden can follow future changes on the site. A new fetch
doesn't overwrite your personal edits. Renaming affects the suggested download filename, not the
storage path, metadata embedded inside a file, old notifications or the download history.

Entering a channel name moves the item in your library. A matching name can join an existing
channel even on another site; matching ignores case. Exact names and channels on the video's own
site take precedence. Otherwise the new name creates a channel. The original subscription still
follows the source, not your custom grouping.

## Tags

Add a tag on the video page, then filter the library by that tag. Tags are private to your entry.
They are trimmed, lowercased and limited to 1–32 characters each, with up to 20 per entry. Two
profiles of the same video can have different tags even though they share your watch progress.

## Keep and retention

For a video added by a subscription with cleanup rules, choose **⋮ › Keep** to protect it. The
option isn't needed for a subscription that already keeps everything. A manual playlist, an
individual share or a shared clip also protects an entry. A shared YouTube playlist alone doesn't.
See [retention rules](automation.md#retention-and-keep) before removing a video by hand. **Keep**
protects against automatic cleanup, not deliberate removal.

## Editing several at once

Choose **Select** in a grid with at least two entries, then pick the tiles. This works in search
results, on channels and in playlists outside **Edit order**. **Select all** selects loaded items,
not every result on pages you haven't loaded. While selecting, tapping a tile changes its checkbox
instead of opening or previewing the video.

In **Edit**, a mixed value means the selected entries differ. Check a mixed tag to add it where
missing, or clear it to remove it from all selected entries. Other tags stay intact. A new channel
moves the selected items. **Keep** applies only to entries eligible for subscription cleanup. The
app identifies an entry that would exceed its tag limit before saving.

**Save to playlist** uses the same mixed selection: check to append missing entries in grid order,
or clear to take them out. **Mark as unwatched** resets progress. **Remove** asks for confirmation
and removes library entries, not just playlist membership. Be especially careful with uploads:
there may be no remote source to download again.

## Hover previews

Hover over a video tile with a mouse or press and hold on a touchscreen. The preview starts near
the beginning with captions when available. Drag its bottom bar to seek without opening the video.
Previewing doesn't change your watch progress. Audio-only files don't have a video preview.

Previews start muted. Unmuting carries over to other previews in that tab until reload, not to the
main player. Suggestions beside a playing video always start muted. Changing preview captions only
affects that preview. A preview uses your remembered language if available, then the first manual
track, then the first available track. The main player starts with captions off until you turn them
on and remembers your choice in that browser.

### How previews affect storage

A stored preview covers the whole video at up to 480p. The server makes one per video, not one per
version. When there's no usable preview, the browser tries the original, then a temporary 480p
[playback session](transcoding.md#sessions). That fallback can occupy a transcoder slot.

`UROBOROS_PREVIEW_METHOD=download` normally requests a smaller source copy and can reuse a compatible
H.264/AAC file without re-encoding. Uploads, trimmed files and sources no longer available use the
stored file. Set `UROBOROS_PREVIEW_METHOD=transcode` to always work from storage. A typical encoded
preview can take about half a gigabyte per hour of video.

Replicas that run sessions process one preview job at a time. The leader also queues existing videos
in batches of up to 30 per minute. The [bell](push.md#the-list-in-the-app) shows work in progress.
`UROBOROS_GENERATE_PREVIEWS=false` stops new generation and backfill but doesn't delete existing
previews or disable playback fallbacks.

## Scrub previews

Move along the watch player's timeline to see a still, time and chapter. These images come from the
hover preview. Short videos get one frame per second. Longer videos get roughly 300 frames, never
more than ten seconds apart. The server stores them in 5 × 5 JPEG grids and the player loads each
grid on demand. An hour of video takes roughly 4 MB of these images.

If you only see the time, the preview might still be processing, unavailable or disabled. Standalone
saved clips and streams don't show these stills. Public video links can. [Smart search](smart-search.md)
needs the same images, so missing previews also affect picture matches.

## Subtitles and chapters

Choose **Settings › Profiles › Subtitles** before downloading. Select the languages to fetch and
whether to include automatic captions. Built-ins and new profiles default to English with automatic
captions. Language choices include regional variants, so `en` can include `en-GB`. Use the player's
**Captions** menu to choose among the tracks that arrived.

Uroboros prefers the video's own subtitles and otherwise tries automatic captions of the spoken
language if enabled. It doesn't request machine translations. A track already stored for a language
is reused across profiles. A later manual track doesn't automatically replace an automatic one.
Changing a profile doesn't retroactively update your library.

A refused track doesn't prevent the video from being saved. A [subtitle cooldown](downloads.md#rate-limits)
can delay the remaining tracks. Chapters come from the site's metadata. A recording's chapters
stop at the recorded file's end.

### Thumbnail and length

If the site doesn't provide a thumbnail, the server tries a frame 10% into the video, capped at
one minute. If the site doesn't provide a duration, the server measures the file instead.

### Why a visible caption might not match a search

Search indexes one track per language for up to three languages per video, preferring manual tracks.
It removes repeated lines from rolling captions, markup and sound-only cues. It groups nearby lines
into short passages, normally up to 240 characters or 30 seconds. Five seconds of silence starts
a new passage. Terms on opposite sides of a break won't match together.

The indexer reads up to 5,000 passages and 16 MiB per track. The background catch-up checks up to
50 videos a minute and gives up on a track after three failures. After a parser change, a database
administrator can mark **all** tracks for reindexing, including those that failed three times:

```sql
UPDATE subtitles SET indexed_at = NULL, index_failures = 0;
```

This resets the failure counters and can create significant background work. It doesn't fetch new
subtitles or change the number of languages indexed per video.

## Stats

**Admin › Stats** counts stored files, not just distinct titles. Two versions or two profiles can
produce multiple media files. The storage breakdown includes media, thumbnails, metadata, previews,
subtitles, exports, received upload parts and cached playback segments. Some older files may still
be awaiting measurement. The leader measures up to 500 per minute. This is not a disk-usage report:
scratch files and items awaiting physical deletion aren't included.

A shared file counts once, against the earliest library entry holding it. When that person removes
it, the cost can move to the next person without any new download. Media-wide files such as
thumbnails count against the first holder of the video. Personal exports and uploads count against
their owner. Unclaimed files in the [cleanup grace period](automation.md#the-reaper) and playback
cache explain why the total can exceed the sum of individual accounts.

## Library API reference

`GET /api/library` returns your entries and a `nextCursor`. Pass it unchanged as `cursor` with the
same filters and sort. A page contains up to 60 entries (`limit=1` through `60`). For example,
`/api/library?kind=video&hidden=false&watched=false` lists visible, unwatched videos.

| Parameter                           | Meaning                                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`, `in`                           | Search terms and optional restriction: `title` (includes channel), `chapter`, `picture`, `captions` or `description`. `in` requires `q`.                        |
| `url`                               | Match a pasted link. YouTube variants match by video ID. Other sites use the stored page URL with common scheme, `www`, fragment and trailing slash variations. |
| `channel`, `tag`, `watched`, `kind` | Channel key, tag, boolean watched status, or `video`/`audio`. An explicit API kind filter still applies to searches.                                            |
| `playlist`, `source`, `inPlaylist`  | Your manual playlist ID, YouTube playlist ID, or membership in any playlist. Don't combine `playlist` and `source`.                                             |
| `hidden`                            | `false` excludes hidden entries, `true` returns only hidden entries, omitted includes both.                                                                     |
| `sort`                              | `added`, `uploaded`, `title`, `duration`, `relevance` (search only) or `position` (playlist only).                                                              |

Search results include `matches` with the matching places, highlighted snippets and applicable
start times or stills. The server limits text search to four concurrent queries per replica with a
ten-second statement timeout. A 400 indicates invalid input; a 503 can indicate a busy server,
a query timeout or an unavailable picture model.

`GET /api/library/{id}` returns one accessible item. Only the owner sees the version list. Use
`POST /refetch`, `PUT /version` and `DELETE /versions/{versionId}` relative to that item for version
management. `PUT /tags` replaces the full tag list. `POST /api/library/bulk/edit` and
`POST /api/library/bulk/delete` accept up to 100 distinct entries per request. Each request is
all-or-nothing. See the [API reference](sharing.md#the-api-document) for the exact schemas.

For cross-device resume, `GET /api/me/playing` returns an object. The `playing` field contains the
current offer, or the response is `{ "playing": null }` when there's nothing to resume.
Starting playback with `POST /api/me/playing` creates a new claim. Use its ID for `PUT /api/me/playing/{id}` (update
position) or `DELETE /api/me/playing/{id}` (clear it). A 404 can mean a newer playback replaced
that claim. Read the current offer again before acting on it.

[All guides](README.md)
