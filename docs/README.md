# Uroboros guides

If you're setting up a server, start with the [Docker Compose quickstart](../README.md#quickstart).
If someone already runs Uroboros for you, [sign in](auth.md#signing-in) and open **Add** (**+** on
a phone). Choose **Download** to keep a link, **Stream** to watch without keeping it, or **Upload**
for a file on your device.

## Watch and organize

The [library guide](library.md) covers browsing, [searching by words or timestamps](library.md#search),
[resuming on another device](library.md#mini-player) and [switching versions](library.md#versions).
If you remember what a scene looked like rather than what was said, try [smart search](smart-search.md).

Use [playlists and sharing](sharing.md) to organize videos, share with a group or make a public link.
If you only want to send a short excerpt, check [what a clip recipient can see](sharing.md#clips).

## Add videos and follow channels

| I want to…                                                   | Start here                                    |
| ------------------------------------------------------------ | --------------------------------------------- |
| Save a video, playlist or audio track from a website         | [Downloads and format profiles](downloads.md) |
| Bring in my own video file or resume an upload               | [Uploads](uploads.md)                         |
| Watch a live channel, get an alert or record a broadcast     | [Streams](streams.md)                         |
| Check for new uploads and decide which ones to keep          | [Subscriptions and cleanup](automation.md)    |
| Choose what the player skips                                 | [SponsorBlock](automation.md#sponsorblock)    |
| Install the app or choose which notifications reach my phone | [Notifications](push.md)                      |

## When something isn't working

| Symptom                                  | First check                                                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| A video disappeared from the grid        | Try [Show hidden](library.md#hiding-from-the-library), then check [retention](automation.md#retention-and-keep).                             |
| A link is waiting instead of downloading | Check the [queue status](downloads.md#live-progress) for a retry time, approval or selection.                                                |
| A new upload hasn't arrived              | Open [Recent activity](automation.md#checks) on the subscription.                                                                            |
| A saved video buffers or won't play      | Check [Quality and Stats](transcoding.md#deciding-how-to-play). For a live broadcast, try [turning off low latency](streams.md#low-latency). |
| A video has no captions                  | Check [subtitle languages and availability](library.md#subtitles-and-chapters).                                                              |
| A shared link stopped working            | Check [expiration and access](sharing.md#public-links).                                                                                      |

## Run or extend a server

[Accounts and SSO](auth.md#accounts) explains first-time access and role changes. Use
[Admin › Health](health.md) to investigate failures and [Admin › Stats](library.md#stats) to
understand storage. Before moving files or changing database images, read the steps for
[moving media](downloads.md#moving-between-s3-and-a-filesystem) or
[adding pgvector to an existing installation](smart-search.md#an-existing-installation).
The [configuration table](../README.md#configuration) lists server settings and defaults.

For integrations, start with [API tokens](auth.md#api-tokens) and the
[interactive API reference](sharing.md#the-api-document), or connect an [MCP client](mcp.md).
For development, see [background jobs and messages](jobs.md), [playback sessions](transcoding.md#sessions)
and the [CI ratchets](ratchets.md).
