# Library

What each person can do with what they downloaded: search, browse, watch, and pick up where they
left off. Downloads and storage are in [downloads.md](downloads.md); playlists, sharing and
public links in [sharing.md](sharing.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/library-dark.webp">
  <img alt="The library: saved videos in a grid, each with its channel, size and when it was added, and the mini player in the corner offering a video another device was playing" src="screenshots/library-light.webp">
</picture>

## Search, filters and paging

`GET /api/library` answers a `LibraryPage` (`entries`, `nextCursor`), 60 entries at a time (or
`limit`, 1 to 60), always of the caller's own entries (`src/library/query.ts`):

- `q`: a search (see [Search](#search) below), and `in`, the one place it looks in.
- `url`: a pasted http(s) link, answering the entries of the video it points at
  (`src/library/linkMatch.ts`). A YouTube link in any of its shapes (`watch?v=`, `youtu.be/`,
  `/shorts/`, `/live/`, `/embed/`, on `www.`, `m.` or `music.`) matches by video id; any other
  matches the stored page URL, as pasted or without its fragment, in either scheme, with or
  without `www.` and a final slash.
- `channel` (a channel key), `tag`, `watched` (`true`/`false`), `source` (a YouTube playlist the
  caller has) and `playlist` (one of the caller's manual playlists); another person's playlist is
  404, and `source` with `playlist` is 400.
- `inPlaylist`: `true` keeps only the videos in one of the caller's playlists, of either kind, and
  `false` only those in none.
- `hidden`: `false` leaves out the videos the caller keeps out of the library, by a playlist or a
  channel that hides, and `true` keeps only those (see
  [Hiding from the library](#hiding-from-the-library)).
- `kind`: `video` keeps only the files with a picture and `audio` only those with sound alone (see
  [Videos and audio](#videos-and-audio)).
- `sort`: `added` (newest first; the default), `uploaded`, `title`, `duration`, `relevance` (best
  match, the default with `q`, and only with it) or `position` (playlist order; the default with
  `source` or `playlist`, and only with one). Another sort with `q` orders the matches.
- `cursor`: keyset paging on the sort key and the entry id, so entries added while someone pages
  never cause duplicates or gaps. A cursor this server didn't make is 400.

Each entry carries the caller's progress and tags, and the key of its channel page. For its
tile's ⋮ menu it also carries its page on the original site (`webpageUrl`) and whether its
SponsorBlock segments can be fetched again (`sponsorSegmentsRefetchable`, worked out for the whole
page in one query, `src/library/menuFacts.ts`); through a share, never the latter. Its file's
SponsorBlock whole-video label (`sponsorLabel`: `sponsor`, `exclusive_access` or `selfpromo`, null
for none) is the badge in its thumbnail's top-left corner
([automation.md](automation.md#sponsorblock)), shared tiles and a public link's videos included.

The web app fetches its lists again when a download of the caller's finishes or an upload of theirs
is filed, over the live stream it already holds ([downloads.md](downloads.md#live-progress)), so a
new video shows up on an open library page without a reload.

### Search

A search finds substrings: `ILIKE '%…%'` through `pg_trgm` trigram GIN indexes, so
part of a word finds it ("kube" finds Kubernetes), names, numbers and any language work, and nothing
is stemmed (`src/library/searchTerms.ts`, `src/library/search.ts`).

- **Terms.** `q` is trimmed and split at spaces into words; a `"quoted phrase"` stays one term (an
  unclosed quote runs to the end), and `OR` or `-word` are words like any other. Repeats are
  dropped, whatever their case, and `%`, `_` and `\` match themselves.
- **Rules.** 3 to 200 characters, at most 8 terms, and at least one term with 3 letters or digits in
  a row (what a trigram index can find); anything else is 400. Spaces alone are no search.
- **Matching.** Every term must appear within one place: a video's title, channel and description
  together (the channel is the uploader when there is none), one chapter title, or one run of
  caption lines (see [Subtitles and chapters](#subtitles-and-chapters)). A word in the title and
  another in a chapter don't match, nor do words in neighbouring runs.
- **Your own details.** A video the searcher (or, through a share, its owner) gave details of their
  own ([below](#your-own-details)) is matched on those instead: their title finds it and the site's
  old one doesn't. Those few are matched outside `media_search_idx`, every other video through it.
- **Rank.** Each place a video matched in is worth points (`POINTS` in `src/library/search.ts`), and
  a video has the sum: 2000 for its title, 600 for its title and channel together, 400 for a
  chapter, 250 for the captions and 150 for the description. So a title always comes first, and a
  video that matched in several places comes before one that matched in the best of them alone. Then
  the newest entry; the cursor carries both.
- **In the pictures.** With [smart search](smart-search.md) on, a search also finds the videos that
  show what its words describe, whatever their own words say: the closest still of each, worth 100 to
  400 points by how close it is, added to the rest. A search with a "quoted phrase" means exactly
  those words, and goes by words alone.
- **One place.** `in` (`title`, `chapter`, `picture`, `captions` or `description`) keeps to the videos that
  matched there, whatever else of them did, and doesn't search the rest. `title` counts the title
  and the channel together; words only the title, channel and description hold between them are the
  description's. Without `q` it is 400.
- **Indexes.** `media_search_idx` is an expression index over `media_search_text(title, channel,
  uploader, description)` and `media_chapters_search_idx` one over `media_chapter_text(chapters)`
  where there are chapters, both immutable SQL functions in the schema, and
  `caption_segments_text_idx` is one over `caption_segments.text`; the query repeats each
  expression exactly, or the index goes unused, and a plan test (`searchPlan.test.ts`) checks
  EXPLAIN names all three. Edits to an upload's details re-index themselves.
- **Shape of the query.** The matches are found first, in materialised CTEs, and only then kept to
  the caller's own media (`(m.id IN (SELECT media_id FROM owned)) IS TRUE`, a hashed filter), so the
  planner never walks a whole library to filter it; the page then joins them as `h`.
- **Bound.** A search runs under `SET LOCAL statement_timeout = '10s'`; one cut short (a common word
  like "the" in a very large library) is 503 `unavailable`, asking for more specific words. At most
  4 searches run at once on a replica (each holds a pooled connection, and the pool also serves
  the job consumers); one more is 503 at once. The web never retries a search refused with 400 or
  503 (`retryLibrary`).

- **Where it matched.** With `q`, each entry carries `matches` (`src/library/searchMatches.ts`):
  every place it matched that was looked in, the strongest first: its title or channel, the first
  chapter, the first caption run and the description. One place holds every term, except where a match
  needed several (the title with the channel, or both with the description): each of them that
  holds some is then listed. A match is `in`
  (`title`, `channel`, `chapter`, `picture`, `captions` or `description`), a `snippet` of parts with every term
  marked (`src/library/snippet.ts`: one line, 40 characters before the first match
  and 120 after, `…` where it was cut; a title or channel whole), and `start`, the chapter's start or
  the start of the caption line holding the match (`caption_segments.line_at`/`line_start`), null
  for the others. A picture has no snippet but the `still`: the grid of scrub previews it is in and its
  place there. `match` is the first of them found by its words, never a picture, that the title and channel don't show
  already, or null.
  They are asked of the page's media alone, inside the search's bound, with every
  predicate wrapped (`(… ILIKE …) IS TRUE`) so the planner reads those media's rows rather than the
  trigram index's every match.

The web doesn't send fewer than 3 characters: the library page says "Type at least 3
characters.", and so does the palette. A tile marks the words in its title or channel, and shows
every other place it matched as a muted line under its details ("Captions · 12:34 · …the words…", the
terms highlighted; `apps/web/src/library/MatchLine.tsx`), a chapter's or caption's linking to its
moment, `/library/{id}?t=<seconds>`. The tile itself opens at its strongest match's moment, or, when
that is the title, channel or description, resumes where the person left off
(`apps/web/src/library/searchHits.ts`). While searching, a second row of chips picks the one place
to look in, kept in the address as `in`. Palette rows mark the title and the channel and show the strongest other
match, and open as the tile does.

The web's **search palette** (Ctrl+K or ⌘K anywhere, or the phone's search button;
`apps/web/src/search/`) asks this route as the field is typed in: words with `q` and `limit=8`
(once typing rests for 200 ms, and from 3 characters), a pasted link with `url` and `limit=5`. Words also offer "Search
YouTube for …" ([downloads.md](downloads.md#flow)), whose results download from the palette one by
one; a link the library doesn't have offers "Download this link" (the default profile), "Choose
a format…" (the Download a link dialog, with the link filled in), or "Stream this link" (watched
without saving it, at the best quality available, [streams.md](streams.md)). The arrow keys go
round the list, from the last row to the first and back. On a YouTube result, Ctrl+S (⌘S on a Mac)
streams it, Ctrl+D downloads it as Enter does, and Ctrl+O opens it on YouTube; a pointer has a
Stream, a Download and an Open on YouTube button on each result, whose tooltips name those keys.
With a link the library doesn't have, Ctrl+S streams it and Ctrl+D downloads it, whichever of its
rows is highlighted, and the highlighted one shows its key. The palette takes these keys from the
browser (save, bookmark, open a file) only where they act; elsewhere they are the browser's
(`src/search/paletteKeys.ts`).

## Videos and audio

Library › Videos and Library › Audio (`/library/audio`) split the library by what the file holds:
a file with a video stream is a video, and one with sound alone, such as a download with an
audio-only profile, is audio (`renditions.video_codec` null; a music file's cover art is not a
video stream, `src/transcode/facts.ts`). That is the same line `hasVideo` and the SponsorBlock
settings draw. Each view asks `GET /api/library` with its `kind`, and its watched, tag and sort
filters stay on that view, but a search (`q`) shows both kinds on either view, so the top bar's
"See all" finds everything. Channel and playlist pages, Up next and the search palette show both
kinds, and `kind` is the API's own filter, honored with `q` too.

Library › Videos starts with the person's saved stream channels that are live now, before the
videos, unless a channel's Edit turned "Show in Library while it's live" off
([streams.md](streams.md#channels)). They show only while nothing narrows the view (no search, no
tag, the All chip; a sort keeps them), never on Audio, and come from `GET /api/stream-channels`,
not the library's pages.

After them, under the same conditions, come the person's videos downloading now
(`apps/web/src/library/useDownloadingTiles.tsx`): the video's thumbnail dimmed under a spinner, its
title and channel, and how far it is, leading to Downloads. Audio shows its own, the downloads
with an audio-only profile. An empty library doesn't say "Nothing here yet." while it shows one.
A download only waiting in the queue has no tile, whatever it waits for.
One that finishes keeps its tile until the library's list has the video; one that fails or is
cancelled loses it. A channel hidden from the library keeps its downloads out too, unless Show hidden
is on: the server says so (a `Download`'s `hidden`), and someone who hides any channel sees no tile
before the video's channel is known; a playlist that hides its videos does not, since only the library's own query knows its videos.

## Channels and playlists

A channel is the extractor plus the site's channel id, or the channel's name when the site gives no
id; its key is that, base64url-encoded (`src/library/channelKey.ts`). Videos with neither belong to
no channel: their `channel` is the site's name instead (`src/library/platform.ts`: YouTube, Vimeo
and other well-known sites by name, any other site, a direct link included, by its page's host),
with a null `channelKey`, so the web shows the site where the channel would be and links nowhere.
`GET /api/library/channels` lists the caller's channels, most entries first. An uploaded video's
channel is the name it is credited to, under the `upload` extractor, or for its uploader the
channel of theirs it joined by that name ([uploads.md](uploads.md)). A video someone moved to
another channel ([Your own details](#your-own-details)) is in that one, for them: on the channels
page, its channel's page and its own link.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/channel-dark.webp">
  <img alt="A channel's page: its videos in the library" src="screenshots/channel-light.webp">
</picture>

Queueing a **playlist** from a preview, or following one with a subscription, records it
(`sources`, shared by extractor and id), that this person has it (`user_sources`), and its entries
in order (`source_items`, joined to media by extractor and video id, since an entry has no media
row until it is fetched). A YouTube playlist shows only to the people who have it; channel tabs are
not recorded. People also make playlists of their own; `GET /api/playlists` lists both kinds
([sharing.md](sharing.md)).

### Hiding from the library

Each playlist the person has, one they made or a YouTube one, has a **Hide from library** button in
its header (`PUT /api/playlists/{id}/hidden` with `{ hidden }`; `hideFromLibrary` on a
`PlaylistSummary`). Pressed, its videos stay out of Library › Videos and Audio, and its page and its
tile on Playlists say "Hidden from library". A new playlist starts shown, and hiding one doesn't
move it in the list. A manual playlist hides for its owner (`playlists.hide_from_library`); a
YouTube playlist, which everyone who queued it shares, hides for each person apart
(`user_sources.hide_from_library`), and another person's playlist never hides anything of theirs.
A video is hidden when any of the person's playlists that hide holds it (a manual one by entry, a
YouTube one by extractor and video id), whatever other playlists it is in.

A **channel** hides the same way: its page has the same **Hide from library** button
(`PUT /api/library/channels/{key}/hidden` with `{ hidden }`; `hideFromLibrary` on a
`ChannelSummary`), and while it is pressed its page and its tile on Channels say "Hidden from
library". It hides for the person alone (`hidden_channels`, keyed as a channel key is: the
extractor, then the site's channel id or, without one, the name), and keeps out every video of
theirs that shows in that channel, the ones they download later included: its site's channel, or
the one they moved it to ([Your own details](#your-own-details)), so a video moved into a hidden
channel hides and one moved out of it shows. Which channel a video is in is decided in one place
(`src/library/channelMatch.ts`), so a channel's page and hiding always agree.
Hiding a channel needs a video of the person's in it (404 otherwise); showing it again always
works, so a channel whose videos all left the library can still be let back.

Library › Videos and Audio ask for `hidden=false`, tag and watched filters included. So do the
suggestions beside the player, which have no filters and no way to show hidden videos. In Library ›
Videos and Audio, while one of the person's playlists or channels hides, the chip row has a **Show
hidden** chip after All, Unwatched and Watched, off on every visit and kept in the address
(`?showHidden=true`), which asks for everything; when hiding leaves a view empty, the page says
"Everything here is hidden by its playlists or channels." with a button that does the same. A search
finds hidden videos too, and so do playlist and channel pages, the search palette, Up next, Shared
and API callers that don't ask for `hidden`.

This replaced an account-wide **Hide playlist videos** chip (0.1.0), which hid every playlist's
videos: the migration that brought the per-playlist setting marked every playlist of whoever had
that chip on as hidden, so their library stayed as it was. `user_preferences.hide_playlist_videos`
is read no more, and goes in a later release.

### SponsorBlock

Settings › SponsorBlock keeps the person's SponsorBlock choices in the same `Preferences`
(`sponsorBlock`): for videos and for audio files apart, which categories their player shows as
bands and which it skips. Each switch patches `sponsorBlock` alone and fetches open items again,
since the server resolves an item's segments by it ([automation.md](automation.md#sponsorblock)).
Under the switches, a color picker per category and one for the highlight
(`sponsorBlockColors`, SponsorBlock's own until changed) saves once the picking stops; the player
reads the colors straight from the preferences, so nothing is fetched again.

## Clips

Library › Clips (`/library/clips`, a view while clips are on; [sharing.md](sharing.md#clips)) lists
the person's saved clips, newest first (`GET /api/library/clips`, `src/library/savedClips.ts`):
ranges of videos in their own library, kept to open again. A clip is a bookmark, not a file. Its
tile shows its video's thumbnail with the clip's length on the badge, the clip's own name (else
the video's title; a named clip shows the video's title under it), its range and the channel, and
plays the clip on its own (`/library/{id}?clip=<clip id>`). Its ⋮ menu renames it (`PATCH
/api/library/clips/{id}`: the clip's own name, up to 200 characters, apart from the video's title,
which Edit details changes; empty goes back to the title) or removes it, asking first (`DELETE`).
Removing the video from the library removes its clips.

Played on its own, a clip is the player's whole timeline: the time, the seek bar and seeking count
the clip, from 0:00 to its length, and playback stays inside it, pausing at its end and playing it
again from its start. The real file plays on its own timeline underneath (a player extension,
`library/clipWindow.ts`, through the registrar the skin patch exports), so watch progress, captions
and the page's seeks stay in the video's times, and a playback session is windowed as a file is.
The player calls it by its own name and shows the chapters it overlaps, and nothing of
SponsorBlock's. Under the video's title, "Clip 1:02–1:30" says where it lies. **Show full video**
stands in for the Clip button and goes on to the whole video from where playback is, in place of
the clip's page in the tab's history, so the back link still leads to Clips; Save and Share offer
the clip. A clip no longer saved opens the whole video. Saved to the device (Save › This clip), a
named clip's file takes its name, `The beach.mp4`; any other clip's takes the video's title.

## The item page

`GET /api/library/{id}` gives an entry with its description, chapters, subtitles, playlists (its
YouTube ones as `sources`, the person's own as `playlists`) and stream URL, for the caller's own
entry or one shared with them (`sharedBy` names its owner then; [sharing.md](sharing.md)). `GET /api/library/{id}/stream` serves the file inline with range support (or redirects
to a presigned URL when `UROBOROS_S3_PUBLIC_URL` is set; the CSP's `media-src` allows that origin),
and `GET /api/library/{id}/subtitles/{subId}` serves a WebVTT file. The web app plays it with
Video.js 10 (`@videojs/react`, the Neutral video skin in the app's accent): subtitles are `<track>`s
in its settings menu's Captions submenu (the skin's own captions button is hidden, `player.css`), chapters are a text track its time slider divides into sections, and the page
also lists the chapters to jump to (`apps/web/src/library/Player.tsx`). An audio file (no video
stream, as Library › Audio counts it) shows its thumbnail where the picture would be, whole over a
blurred copy of itself, or a music glyph when it has none; it lies behind the media element, so
the controls and captions draw over it (`AudioArtwork.tsx`). The item's
`sponsorSegments`, the file's SponsorBlock segments as the caller's setting has them, are bands on
the timeline (strong where playback jumps them, faint where it only shows them), and playback jumps
over a skipped one when it runs into it, without a toast; a segment the viewer seeks into plays out
(`SponsorSkip.tsx`, [automation.md](automation.md#sponsorblock)), each category in the viewer's
color. The file's SponsorBlock highlight (`sponsorHighlight`) is a mark on the timeline, and a
Jump to highlight pill in the player's corner goes there while playback is short of it
(`HighlightJump.tsx`). The owner can fetch a file's
segments again from the page's ⋮ menu (Refresh SponsorBlock segments,
[automation.md](automation.md#sponsorblock)). That menu (`ItemMenu.tsx`, a dropdown from `md` up
and a bottom sheet on phones) also holds Mark as watched and Mark as unwatched (which starts the
video over, below), the current one checked, Keep (below), Edit details on a video of the
person's own (below), Open on original site and, last in danger text, Remove (which asks first);
the row beside it has Clip (below), Save, Save to playlist and Share. A library tile's ⋮ menu
(`EntryMenu.tsx`) has Save and Save to playlist, then the same rows (`entryMenu.ts`), Edit details
opening as the item loads. Each video in the suggestions beside the player ("From your library",
on a stream's page too) has that same ⋮, at its row's top right (bottom right on a phone). When the browser
cannot play the file (MKV, or a codec it lacks), it plays a compatible HLS copy made on demand
instead ([transcoding.md](transcoding.md)). The page starts where the person left off, or at `?t=<seconds>`
(a search match's moment) when the address has it; the next video of a queue never carries it.
With `&end=<seconds>` too (a video shared opened at a clip), the player marks the range on the
timeline and pauses once at its end.

Fullscreen is the skin's (its button, `f`, a double tap), except on an iPhone, which has no element
fullscreen, not even in the home-screen app (`iosFullscreen.ts`). Video.js would hand the video to
iOS's own player, which shows none of the player's controls, and WebKit pauses the video when that
player is closed with its X (a pinch closing it doesn't), which no page can stop. In the home-screen
app the player fills the screen instead (`patches/@videojs__core.patch` turns fullscreen into the
container's `data-uro-fill`, player.css makes it the whole screen), its own controls and all, so
nothing pauses: as the skin looks fullscreen, with no frame and square corners, the picture out to
the screen's edges, past the notch (the viewport tag takes `viewport-fit=cover` while it fills, and
only then, or the app's own bars would run under the notch), the title and controls clear of the
notch and the home indicator. What a page can't hide stays: the status bar in portrait (black while
it fills) and the home indicator. In a Safari tab, whose bars would stay, iOS's player stays, and
playback starts again as it closes, whatever happened inside it, unless the video ended there.
Picture in picture is the skin's too (its button, `i`), on an iPhone as well, in a Safari tab, but
not in the home-screen app: iOS refuses it there ([WebKit bug
303885](https://bugs.webkit.org/show_bug.cgi?id=303885): the video says it has none, though
`document.pictureInPictureEnabled` says yes), and Video.js hides the button there (`pip.test.ts`
guards that check). The same player plays streams ([streams.md](streams.md#one-player)), so all of
this holds there too.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/watch-dark.webp">
  <img alt="The item page: the player with chapters and SponsorBlock segments, the description and tags, and more from the library" src="screenshots/watch-light.webp">
</picture>

With clips on (`UROBOROS_CLIPS_ENABLED`, [sharing.md](sharing.md#clips)), a Clip button sits in the
row under the title, before Save and Share (`ItemActions.tsx`). Pressed, it picks 30 s from the
playhead (the whole video when shorter), drawn as a band on the timeline (`ClipControls.tsx`,
through a slot the skin's patch adds) between two handles: sliders of their own, "Clip start" and
"Clip end", above the timeline's thumb, dragged, or moved
by key (the arrows a second, Shift or the page keys ten, Home and End to the bounds), never seeking
the timeline or reaching the player's shortcuts; Escape or the button again drops the clip. A label
over the picture says the range and its length, and playback pauses at its end. Save then offers
**This clip** first, and Share asks whether to share only the clip or the whole video opened at it.
On the person's own video, **Save clip** beside the pressed Clip button keeps the clip in
Library › Clips ([Clips](#clips)) and says so, or that it is there already.
Above the player, a back link names the page the video was opened from and returns to it as the
browser's Back would, past the videos played since, so its search and filters are as they were; a
page opened from outside the app (a link, a notification) leads to the Library
(`WatchBack.tsx`, `watchOrigin.ts`).

Every entry says where it came from (`origin`: `download`, or `upload` for a video someone uploaded)
and its format profile's name (`profileName`, null for an upload, or once a download's profile went
with its owner's account; the queries left-join the profile). Thumbnail URLs end in `?v=` and a hash
of the thumbnail's storage key, so a replaced thumbnail shows at once although browsers cache them
for a day. An item the caller uploaded is `editable`: its title, description, channel and thumbnail
can be changed for everyone ([uploads.md](uploads.md#editing)). Any other video of their own is
`personalEditable`: they may give it details of their own (below).

## Versions

A video of a person's own that came from a site can be fetched again: **Refetch**, in every ⋮ menu
(`POST /api/library/{id}/refetch`, `src/library/refetch.ts`), when the item and the tile say it is
`refetchable` (not an upload, its page known, its format profile still there and built in or the
person's own: an entry added from a share may play a copy made with the sharer's own profile, which
isn't theirs to fetch with). It asks the site
first: a `refetch` job on the probe queue (`src/worker/refetchEntry.ts`; only job consumers run
yt-dlp) asks what the entry's profile would fetch now, and compares that with the **source
fingerprint** of the version playing. Sites publish no checksum, and a stored file is never the
bytes a site serves (video and audio are merged), so a copy keeps what it was fetched from instead
(`renditions.source_formats`, recorded as the fetch stores it; `src/library/fingerprint.ts`): each
source format yt-dlp chose, by id, with its exact size where the site says, YouTube's last-modified
time from the format's link (`lmt`), and, for a single-file format on another site, the ETag and
Last-Modified its server answers for the file's first byte (`src/worker/sourceFingerprint.ts`; a
streamed format, HLS or DASH, has none). While the site cools down from a rate limit the job asks it
nothing and waits (docs/downloads.md "Rate limits"), and a limit it meets starts the cooldown. When
every format is the same file, nothing is fetched and
a `refetch` live event says so, with **Fetch anyway** (`{ "force": true }`); a copy with no
fingerprint (one fetched before they were kept, or a site that says nothing) is fetched again. A
fetch is a download like any other, in the person's Downloads and signed in with their logins, of
the entry's profile as it is now, under a revision of its own (`<revision>~v-<time>`,
`versionRevision` in `src/library/versions.ts`), so it never takes the stored copy. When it lands, the
copy becomes the entry's **current version** (`library_entries.rendition_id`) and the one it played
stays as another version (`entry_versions`); the download carries the entry (`versionOf`), so the
entry's page fetches its item again and the Library shows no downloading tile for it. A second
Refetch while one is on its way answers 409. A person has a copy once: when another of their
entries already plays the copy that lands (the video downloaded again meanwhile), that entry keeps
it and this one stays as it was, and a download of a video they already have in any version adds no
second entry.

The item lists the person's own entry's `versions`, newest first: the video's title when each copy
was fetched (`renditions.title`), when, its size and resolution, and which plays. With more than one,
the watch page's title is a menu of them, each its title with its date and time below (and its
resolution), the playing one checked; picking another plays it (`PUT /api/library/{id}/version`).
**Delete this version**, in the watch page's ⋮ menu, removes the one playing after asking, and the
newest left that no other entry of theirs plays takes its place (`DELETE
/api/library/{id}/versions/{versionId}`); the only version can't go, as removing the entry does
that. Its file goes once no entry plays or keeps it, and the clips and copies without sponsors
made from it go with it, and the links sharing them; the confirm says so. Either way the player goes on from where the viewer was, in a playback session of the new
version when one was playing. Versions are a person's own: someone else with the video keeps their
copy, and a share, Save and a save link follow the version its owner plays now. A copy without
sponsors or a clip made from another version isn't `current` and is made again when asked for.

The stream URL carries a hash of the file's storage key (`?v=`), as a thumbnail's does, so a browser
never plays its cached copy of the version before; a file saved by name isn't cached at all. A new
download of the video in the same profile revision, by anyone, takes the newest stored copy of that
revision or its versions, never a part of a broadcast a refetch stopped early. The reaper deletes a copy only once no entry plays it or keeps it as a
version (`entry_versions` holds it `RESTRICT`, so a replica of the release before, which doesn't
know the table, can't delete it either).

## Your own details

A person can give any video in their library a title, description and channel of their own, from
Edit details in its page's ⋮ menu (`OwnDetailsForm.tsx`): for them alone, and for whoever they
share it with.
Another person holding the same video sees its site's details, or their own. An upload's uploader
still edits its details for everyone ([uploads.md](uploads.md#editing)); anyone else who holds it
gets details of their own, under any the uploader changes later.

- **Storage.** `media_edits` keeps them per person and media, like watch progress, apart from the
  media row that every paste and fetch of the video rewrites from its site, so they outlast those,
  hold for every profile's copy, and come back when the video is removed and added again. Only what
  differs from the site's is kept (a field equal to it is the site's, and follows it); a cleared
  description is `''`. Every query that shows a video's title, description or channel reads them
  through the entry's owner (`src/library/edits.ts`).
- **Saving.** `PATCH /api/library/{id}/details` takes only the fields that change (`title`,
  `description`, `creator` for the channel), since a site's title may be longer than an upload's
  limit; `DELETE` drops them all (Reset, which asks first). An item says `edited` while they show, with the site's
  (or uploader's) in `original`, which the dialog shows beside each changed field.
- **Channels.** Naming the channel moves the video. A name matching one of the person's channels
  (in any case, on any site) joins it, under that channel's own name and key: one named exactly
  so first, then one of the video's site, then one keyed by the site's id, then the biggest
  (`pickChannel`). Any other name starts a channel of its own, keyed by name on the video's site.
  Naming the site's own channel (or, without one, the site's name) is no move. A subscription still
  links to the site's channel, which the video has left.
- **Shares and copies.** Whoever a share or public link reaches sees the owner's version, in its
  Open Graph tags too, and a saved file is named by it. A copy or clip is named as the owner of the
  entry it was cut from shows it. Add to my library and Save as my playlist give the recipient the
  owner's version as theirs, for videos they held none of ([sharing.md](sharing.md)).
- **Left as they were.** Stored files (their paths, and the title an MP3 or M4A carries inside),
  the Downloads list and notices already sent keep the site's title. The MCP tools read a person's
  own details and can't change them.

## Watch progress

Progress is per person and media (two profiles of one video share it). The player reports the
position at most every 10 s and on pause and at the end (`PUT /api/library/{id}/progress`); the
position is clamped to the duration, and the video counts as watched once past 90%, which a later
report from earlier in it (a rewatch, a late report) doesn't undo. `PUT /api/library/{id}/watched`
sets it by hand (the item page's ⋮ menu); unwatching also starts it over, forgetting the position,
so Mark as unwatched clears a video started but not finished too (neither Mark is checked on one).
Since the page's player would report its old place again, Mark as unwatched also takes it back to
the start, paused. Tiles show a watched bar once a video is started (none after Mark as
unwatched); the item page resumes where the person left off.

## Mini player

A video or stream that plays as its page is left goes on in the mini player: a card in a corner
of the page, the bottom right at first, on phones a bar above the tabs. A paused or finished one closes with its page, and opening
another watch page replaces it. A press on the picture plays or pauses (on phones its icon fades after 2 s of playing), Expand puts the player back on
its page, and its own timeline works there, with the scrub previews and chapters. The card has the time
and mute under the timeline, and dragging the corner that faces the middle of the page resizes it. Dragged by anything else it follows the pointer, never over the top bar or the side navigation, and let go it glides to the corner it was going to (`playback/useMiniDrag.ts`); with that resize corner focused, Shift and an arrow key do the same. This browser remembers its size and its corner. A swipe down on the phones' bar closes it, in place of Close. In a playlist the
next video follows in it. The player's page-wide keys are off meanwhile. Public links have none.

The shell has one player (`apps/web/src/playback/`): `PlaybackProvider` renders it into an element of
its own, which moves between the watch page's `PlayerSlot` and the mini player (`moveElement.ts`:
`moveBefore`, or an append in one go), so the video element is never made again and nothing loads
twice. What must outlive a page (watch progress, a playlist's next, a stream's polling and leaving) is
with the player, not the page.

### On the person's other devices

`now_playing` has one row a person: the last playback to start, on whichever device. A device with
nothing playing offers it in its own mini player, loading nothing until it is pressed, and then plays
it from there; the first device plays on. Closing it clears it everywhere and stops no device that
plays.

| Route                         |                                                                   |
| ----------------------------- | ----------------------------------------------------------------- |
| `GET /api/me/playing`         | what to offer, or null                                            |
| `POST /api/me/playing`        | playback started: a new claim's id (409 with the mini player off) |
| `PUT /api/me/playing/{id}`    | its place; 404 once another playback has started                  |
| `DELETE /api/me/playing/{id}` | closed or finished; 404 likewise                                  |

A claim is one start of playback, so the offer doesn't flip between two devices that both play. The
player saves its place every 10 s, on pause and as the page closes. Claims, pauses and clears send a
`nowPlaying` event to the person's open pages; the saves between don't, and pressing play asks for the
newest place first. The answer goes through the caller's own access, so an entry no longer shared isn't
offered. An offer lasts 7 days, a live stream's 12 hours; one left past 90% is cleared, and so is one
marked unwatched.

A browser makes up an id for itself (`playback/device.ts`). Its own playback is offered back only to a
tab that loads with it there (a reload), not to its other open tabs, and one it left paused isn't
offered to it again.

A stream is kept by its link, not its view: going on with a video on demand starts a new stream there
(`from`), a live one at live.

Settings › Preferences' **Mini player** switch (`miniPlayer`, on the account, on by default) turns all
of it off: playback ends with its page, nothing is kept or offered, and what was is forgotten.

## Hover previews

A video's tile plays the whole video, smaller, while it is hovered with a mouse (after 300 ms), or
after a press and hold of 200 ms on a touch screen. It starts at the beginning, muted, with captions
on, and has its own controls: a scrub bar along the bottom, a sound button in the top right and a
captions button below it (beside it on a preview under 13rem wide, as a suggestion's row beside the
player, where a column would reach the scrub bar). What it plays is, best first:

1. **The stored preview**, which the server makes once per media: the whole video at 480p with its
   sound, so it starts at once, plays the same for every file the library holds and seeks anywhere.
2. **The original**, when there is no stored preview yet (or it failed to play) and this browser
   plays the file itself (`canPlayOriginal`): no server work, but the file's own size.
3. **A live 480p playback session** ([transcoding.md](transcoding.md)) otherwise, asked for when the
   preview starts and stopped the moment it does. It holds a transcoder slot meanwhile.

A source that fails to play gives way to the next.

A preview that stops, like a player that closes, drops its download at once
(`apps/web/src/library/releaseMedia.ts`). The browser would otherwise keep it open, with megabytes
waiting unread, and a few of those stop the one HTTP/2 connection everything shares: the next video
would hang until the page is reloaded.

- **The stored preview** (`packages/ytdlp/src/previewArgs.ts`) is H.264 at 480p (the short side,
  never scaled up), capped at 1 Mbit/s, with stereo AAC at 96 kbit/s, in an MP4 with `+faststart`;
  HDR is tone-mapped to BT.709. It is about half a gigabyte for an hour of video.
- **Where it comes from** (`UROBOROS_PREVIEW_METHOD`). With `download`, the default, the job
  downloads the video from its site again at 480p (`src/worker/previewDownload.ts`): yt-dlp's best
  video with the best sound, sorted by `res:480` (the largest whose short side is at most 480, else
  the smallest above it), H.264 and AAC first, signed in with the saved logins of the person who has
  had the video longest. A copy that already is a preview (H.264 in 8-bit 4:2:0, 480p at most, not
  HDR, at most 2 Mbit/s, with AAC or no sound, as YouTube's 480p is) goes into the preview's MP4 as
  it is, encoding nothing; any other is encoded from that copy. Its download waits out the site's
  rate limits as a fetch does ([downloads.md](downloads.md#rate-limits)), and a limit never fails
  it. The stored file is encoded instead for an upload, a media with no page, a file cut from the
  video (its profile has `--download-sections`, `--remove-chapters` or `--sponsorblock-remove`, so
  the preview shows what the library holds) and a video the site no longer gives (gone, private,
  blocked); with `transcode`, for every video.
- **The job** (`preview` queue, `src/worker/previewRun.ts`) runs on replicas that run sessions, one
  at a time, encoding with the transcoder's ffmpeg on the replica's GPU when it has one, else on the
  CPU ([transcoding.md](transcoding.md#configuration)); from the stored file, it reads the
  media's smallest stored video of at least 480p (else its tallest). It stores the preview at
  `.previews/<media id>.mp4` (`media.preview_key`). Two attempts; one that fails for good sets
  `media.preview_failed_at`.
- **What queues it:** a download that stored a video, a filed upload, and the leader's backfill
  (`src/previews/sweep.ts`), which every minute queues up to 30 media with a stored video, no
  preview, none failed and none waiting, so a library made before previews gets them at the
  encoder's pace (a long video takes minutes). Audio has none.
- **Serving.** `previewUrl` on a `LibraryEntry` (and on a video in Shared › With me) is
  `GET /api/library/{id}/preview`, which answers to whoever sees the entry and serves byte ranges,
  cached for a day; null until the preview is made. `hasVideo` says whether the entry has a picture
  at all: a tile offers a preview only then, before the stored one exists too. The tile fetches
  the video's details (`GET /api/library/{id}`) as its preview starts, for the sources and the
  subtitles; the watch page reuses them.
- **Off.** `UROBOROS_GENERATE_PREVIEWS=false` makes none, new or backfilled, whatever
  `UROBOROS_PREVIEW_METHOD` says: a preview queued before it was turned off downloads and encodes
  nothing. Previews already made still play, and the others play the original or a live session.
  The reaper deletes a preview with its media.
- **The bell** lists the person's previews being made, one row however many, while any of their
  videos still wait for one, and none while previews are stalled ([push.md](push.md)).

**Sound.** Unmuting a preview carries over to the next ones in the tab until the page reloads; it
is never stored, and never the player's remembered volume. A browser that refuses to start with
sound gets the preview muted instead. A suggestion's preview beside the player always starts muted
whatever the tab has, as the video it sits beside is playing; its sound button still unmutes it,
and that carries over as anywhere.

**Captions** show the remembered subtitle language (as the player picks it), else the first manual
track, else the first; the captions button hides and shows them for that preview only, and never
changes the player's remembered choice. Here and in the player, captions are centred
(`library/captions.ts`): YouTube's pin every cue to the left (`align:start position:0%`), and
their line stays as the file has it.

**Seeking.** The scrub bar is a band along the tile's bottom with the bar raised inside it, so a
pointer a little low still counts; a press seeks there, and a drag follows the pointer, even past
the tile's edge, without opening the video.

The preview is never the player: it reports no watch progress, however far it plays or seeks.
While it plays, the scrub bar takes the watched bar's place. Grid tiles have it (the library,
search, channels, playlists, a shared playlist and Shared › With me), and so do the suggestions
beside the player (`Suggestions.tsx`, starting muted); the queue's rows beside the player (where a
hover means picking), the playlist editor, the search palette and public links don't.

## Scrub previews

Hovering or dragging along the watch player's scrub bar shows a still of that moment in the
preview box above it, beside the time and the chapter: the skin's time slider reads them from a
`metadata` track labelled `thumbnails` (`ScrubTrack` in `library/Player.tsx`). Every video with a
[hover preview](#hover-previews) gets them; sound alone, and a video whose preview is off or
failed, show the time alone.

- **What they are** (`src/previews/scrub.ts`): stills of the hover preview, 320 px on the long
  side (never scaled up), one a second up to five minutes, then about 300 to a video, never further
  apart than 10 s (an hour has 360). Each is the picture at the middle of the interval it stands
  for. They are tiled 5 by 5 into JPEGs (a grid is about a quarter of a megabyte) stored at
  `.previews/<media id>/scrub-<n>.jpg`, and a `scrub_previews` row records their interval, count,
  size and grids. An hour of video takes about 4 MB, under 1% of its hover preview.
- **Making them** (`src/worker/scrubRun.ts`): the `preview` job, with the transcoder's ffmpeg on
  the CPU, in two runs (the stills, then the grids, so the stills can be counted). A new hover
  preview gets them at once, from the clip the job just made; a video that has its preview already
  gets them alone, from the stored one. The leader's backfill (`src/previews/sweep.ts`) queues
  those in what each pass leaves after hover previews. A job for them alone has two attempts, and
  one that fails for good (or can never make them) sets `media.scrub_failed_at`; the hover preview
  stands. A job that made the hover preview too and then fails at them leaves them to a job of
  their own, its attempts perhaps spent on the hover preview. The bell never lists them, and
  `UROBOROS_GENERATE_PREVIEWS=false` makes none.
- **Serving.** `scrubUrl` on a `LibraryItem` is `GET /api/library/{id}/scrub.vtt`, the WebVTT
  index built from the row, each cue `scrub/<n>#xywh=x,y,w,h` relative to it, and
  `GET /api/library/{id}/scrub/{n}` serves a grid; both answer to whoever sees the entry and are
  cached for a day. A public link has the same two under its item
  ([sharing.md](sharing.md#public-links)). The player loads the index once and a grid as the
  pointer first reaches it. A saved clip played on its own ([sharing.md](sharing.md#clips)) shows
  none, its timeline being the clip's, and neither do streams.
- **Keeping them.** The reaper deletes the grids with their media, and those of a row whose media
  is gone (the release before deletes media without knowing them); `storage copy` copies them, and
  Admin › Stats counts them with the previews.

## Keep and retention

An entry a subscription brought carries it (`subscription`), and that subscription's retention may
remove it; **Keep** (`PUT /api/library/{id}/kept`), being in one of the person's playlists, or
being shared on its own exempts it ([automation.md](automation.md)). The ⋮ menu of the item page
and of each library tile offers Keep, checked while kept, only while the subscription has retention
(`subscription.hasRetention`): one that keeps every video has nothing to exempt it from.
Removing an entry, by hand or by retention, deletes the row; the reaper frees the file a day after
its last entry goes.

## Tags

Per entry and person: lower-cased, trimmed, 1–32 characters, at most 20 (`PUT
/api/library/{id}/tags` replaces them). The library filters by tag.

## Editing several at once

Several of a person's entries change or go together through two bulk routes, all or nothing like
Subscriptions' ([automation.md](automation.md#editing-several-at-once)): every id is checked to be
the caller's first (any other is 404), then all are written in one transaction, each the way its
own routes write it (`src/library/bulk.ts`), so one refused entry refuses the request and nothing
changes. At most 100 go in one request (`BULK_MAX`), each id once.

- `POST /api/library/bulk/edit` takes each entry's own patch (`{ items: [{ id, patch }] }`): its
  `details` (the `PATCH …/details` body, so a channel named moves it, or on the caller's own upload
  credits it to that name for everyone and moves it into their channel of that name), its `tags`
  in full, `kept` and `watched` (unwatching starts it over), each only when given. A refusal names
  the entry it is about.
- `POST /api/library/bulk/delete` (`{ ids }`) removes each, as `DELETE /api/library/{id}` does.

A library page's entries say which of the caller's playlists hold each (`playlistIds`, none in a
shared view), so Save to playlist over several videos knows which hold all, some or none of them;
`POST /api/playlists/{id}/items` adds several, and `POST …/items/remove` takes several out
([sharing.md](sharing.md)).

In the web app every grid of videos (Library › Videos and Audio, a search, a channel's page, a
playlist's outside Edit order; `LibraryGrid.tsx`) has **Select** once it shows two or more, the
same select mode as Subscriptions': each tile becomes its checkbox, with no link, ⋮ or hover
preview, and the live channels' tiles step aside. A grid that has more to load counts only what is
picked ("3 selected"), and Select all picks the videos shown. The bar's actions
(`useEntryBulkActions.ts`):

- **Edit** opens a dialog over the picked videos as they were when it opened
  (`BulkEditDialog.tsx`, `bulkEntrySettings.ts`): the **Channel** they share, or Mixed (naming one
  moves them all to it, sent only to those not in it already); every **tag** any of them has as a
  checkbox, ticked when all have it and dashed (Mixed) when some do, so ticking adds it to those
  without it and unticking takes it from all, each keeping its other tags; a field that adds a new
  tag to all (one they have already is ticked instead); and **Keep**, offered only where a
  subscription's retention could remove one, and sent there alone. Each video is sent its own
  patch with only what changes for it; more than 20 tags on one is refused before saving, naming
  it. One removed elsewhere meanwhile leaves the form (a save naming it is 404, and the list is
  fetched again) while the changes stay for the rest. Saving leaves select mode.
- **Save to playlist** is the tile's dialog over all of them: a playlist holding some of them is
  dashed, a tick adds those not in it at the end in the grid's order, an untick takes them all out.
- **Mark as watched** sends only those not watched, **Mark as unwatched** only those started
  (each off when none would change).
- **Remove** asks first, saying what goes (an upload's file, unless shared and added), then
  leaves select mode.

## Subtitles and chapters

Each format profile says which subtitles its downloads fetch (Settings › Profiles;
[downloads.md](downloads.md#format-profiles)): none, or a list of languages picked by name (a
code each, which takes its regional variants: `en` takes `en-GB`), and whether automatic captions
count; a new profile, and every built-in, takes English with automatic captions. They are fetched
apart from the media, once it is in (`src/worker/subtitleStep.ts`): the media run asks for no
subtitles, and the tracks the video lacks are picked from the `.info.json` it wrote
(`pickSubtitles` in `@uroboros/ytdlp`), then fetched from it, cut down to them
(`fetchSubtitleTracks`: `--load-info-json` without `webpage_url`, `--skip-download
--convert-subs vtt`, under `--ignore-errors`, so one refused track doesn't cost the others), so
the site is asked for those tracks and nothing else. For each language, in order:

- **The video's own subtitles** in it or a variant of it (`en`, `en-GB`), every one.
- **Else, with automatic captions on, the captions of what is spoken in it**: YouTube's
  `<lang>-orig`, stored as `<lang>`. yt-dlp's list for a plain code mixes those with machine
  translations of each dubbed audio track's captions (`tlang`), a translation last, which is the
  one it takes, and YouTube rate-limits translations hard: an AI-dubbed video's English captions
  were refused with a 429 every time while its `en-orig` came at once. Another site's automatic
  captions under the plain code are taken when none of them is a translation.
- **Never a machine translation**, so a video gets no captions in a language nobody speaks in it.
- **Nothing the video has already** in that language (another profile's fetch stored it), so each
  language is stored once, and a manual track that turns up later doesn't replace an automatic one.

A track the site refuses (a 403) is left out and the video stored; one it rate-limits holds the
rest for later, once its cooldown is over ([downloads.md](downloads.md#rate-limits)). A fetch that
took longer than its tracks' links last (YouTube's, about seven hours) asks for the video's
details again first. The profile's own pacing (`--sleep-requests`, `--sleep-subtitles`) paces
these runs too. Subtitles are the video's, whichever profile fetched them, so changing a
profile's applies to later downloads and leaves its revision (and its files) alone. Each `.vtt` is stored beside the file (`media/<id>/subs/<lang>.vtt`;
one that cannot be stored is skipped) and recorded in `subtitles`. Chapters come from
the `.info.json` into `media.chapters` (a live recording's from its site's details once it is
over, cut at the file's end: [downloads.md](downloads.md#live-links)).

**Thumbnail and length.** A video keeps its site's thumbnail and length. One its site gave no
thumbnail (a link to a bare file, or a broadcast whose site makes it later) gets a frame of the
video as its thumbnail, a tenth of the way in and no later than a minute (`frameThumbnail` in
`src/worker/filedDetails.ts`, as an upload without one does); a file with no picture gets none.
One its site gave no length takes its file's, as ffprobe reads it.

**Captions for search.** Search reads the captions into `caption_segments` (`src/library/vtt.ts`,
`src/library/captionIndex.ts`) as each download stores them, from the files yt-dlp just wrote:

- **Parsing.** WebVTT cues lose their tags, inline timestamps and entities; YouTube's rolling auto
  captions (each cue repeats the last line, and 10 ms cues repeat everything) are read once each,
  a repeated line stretching the one already read; lines that are only a sound tag (`[Music]`) or
  notes are dropped. Only the first 4096 characters of a payload line are read, and every pattern
  runs in linear time, so a hostile file cannot stall the replica parsing it. Lines join into runs of at most 240 characters and 30 seconds, a silence of 5
  seconds starting a new one, and each run keeps where and when every line begins, so a match can
  play from its own line. A line over 400 characters is cut between words.
- **Which tracks.** One per language (the code before any `-`): manual over automatic, then the
  original (`en-orig`, which tracks stored before profiles chose subtitles may name), then the
  plain code (`en` over `en-de` or `en-US`); at most 3 languages a video, those with a manual
  track first, and 5000 runs and 16 MiB of a track.
- **Failures.** Reading a media's captions is one transaction under `lockKey("CAPS", mediaId)`,
  which replaces its runs and marks its tracks read (`subtitles.indexed_at`). A file that cannot be
  read counts against its track (`index_failures`) and changes nothing else; the video's download
  succeeds all the same. The leader's catch-up duty reads, every minute, the captions of up to 50
  media with a track still waiting (at most 20 seconds a pass); a track that failed 3 times is
  given up, and the media's others are read without it.
- **Reading them again** (after a parser change, say): `UPDATE subtitles SET indexed_at = NULL`,
  and the duty reads every track again, 50 media a minute.
- Deleting a media deletes its subtitles and their runs (`ON DELETE CASCADE`).

## Stats

Admin › Stats (`GET /api/admin/stats`, admins only; `src/stats/`) shows what the library holds and
what it takes up:

- **Media files**: every stored file (a rendition: one per video and format), videos and audio
  apart (no video stream is audio, as Library › Audio counts it), and by container (the file's
  extension, `unknown` when none was recorded), largest first.
- **Storage**: everything stored, by kind: media files, thumbnails, `.info.json` files, hover
  previews with their scrub previews, subtitles, copies to save, uploads underway (the parts received) and the playback
  cache (a running session's segments), with how many files still wait to be measured. Keys in
  `storage_trash` (deleted within 15 minutes) and the thumbnail sent with an upload still underway
  are not counted.
- **By person**: everyone, most storage first, with their library's items (videos and audio
  apart) and the storage that counts for them. A file is stored once for everyone who has it and
  counts for whoever's entry for it is oldest (`added_at`; of the entries one fetch made together,
  whoever queued it first); its media's thumbnail, info file, preview and subtitles count for
  whoever's entry for that media is. When that person removes it, it passes to the next. A
  person's copies to save and uploads underway are theirs. So the people's storage, the files in
  no one's library (the reaper's day of grace, with their media's files) and the playback cache
  add up to the total.

Every stored file's size is recorded beside its key: `renditions.size_bytes`, the media's
`thumbnail_bytes`, `info_bytes` and `preview_bytes`, `scrub_previews.bytes` (all of a video's
grids), `subtitles.size_bytes`, `exports.size_bytes`, `upload_parts.size_bytes` and
`playback_segments.size_bytes`. The code that stores a file records
the size `MediaStore.put` gives back (a segment's, a replaced thumbnail's: its byte length). A file
without one (stored before sizes were recorded, or by the release before while both run) is
measured by the leader with `MediaStore.stat`, up to 500 files a minute (`src/storage/measure.ts`);
one the store no longer has counts 0 bytes. A size goes with its key: a statement that changes a
media's or a subtitle's key without giving the new size forgets the old one (a trigger), so the new
file is measured.
