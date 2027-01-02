# Playlists, sharing and notifications

Use **Share** to give someone access to a video, playlist or [clip](#clips). Choose people or a
group if everyone has an account on your server. Use a **public link** for someone who doesn't.
Anyone who gets that link can open it, including people it gets forwarded to.

If you only want to organize your own videos, [create a playlist](#playlists). It stays private
until you share it.

## Sharing

Open a video or playlist and choose **Share**. Select accounts or groups, enable a public link,
or do both. You can set separate expiration dates for the two methods. To review or stop a share,
open **Shared › By me**. It also lists expired shares. **Turning off a link doesn't remove access
you gave directly**, and removing a person won't stop them using a still-active public link or a
group share.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/shared-dark.webp">
  <img alt="Shared with me showing a playlist and three videos, each labeled with the person who shared it" src="screenshots/shared-light.webp">
</picture>

### What the recipient sees

**Shared › With me** lists current shares from other people. Open a shared item to watch it. Your
watch progress is yours. You see the owner's chosen title, channel and description, but not their
tags, Keep setting, subscriptions or other playlists. Check [custom details](library.md#your-own-details)
before sharing if they contain information you meant to keep private.

A share follows the original. If the owner switches [versions](library.md#versions), viewers get
the version the owner selected. A shared playlist reflects changes to its contents. Removing the
original entry or deleting the playlist ends the corresponding share. Shares also stop working
when the owner is disabled or their access is revoked.

### Keep a copy in your own library

Choose **Add to my library** to keep an entry pointing to the same stored file, without another
download. If you already have that file, Uroboros opens your existing entry. **Save as my playlist**
on a shared playlist adds the videos and makes an editable playlist in the same order. You inherit
the owner's custom details for videos you didn't already have.

An entry you add this way is **independent**. Ending a share doesn't recall files someone already
saved or entries they added. Use a share rather than a saved copy if you want to follow future
changes to someone else's playlist.

## Playlists

Open **Library › Playlists › New playlist**, or choose **Save to playlist** on a video. Give the
playlist a name (1–100 characters) and an optional description. Your playlists come first, most
recently changed first. The YouTube playlists you've queued follow them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/playlists-dark.webp">
  <img alt="Playlists showing two editable playlists and one labeled From YouTube" src="screenshots/playlists-light.webp">
</picture>

**Your playlists** can hold up to 5,000 of your library entries, each once. New additions go at
the end. Use **Edit order** and **Move up** or **Move down** to reorder them. Removing an item from
a playlist or deleting the playlist keeps the videos in your library. Removing the library entry
itself removes it from all your playlists.

**YouTube playlists** are read-only and follow YouTube's order. You see the videos you have, not
necessarily the whole remote playlist. Queuing a playlist or checking a playlist subscription
records its order. A listing that reaches the server's entry limit doesn't discard the unlisted
tail. Subscribing to a channel doesn't create a playlist. Use **Save as my playlist** to make an
editable snapshot.

**Play all** replaces the usual suggestions with **Up next** and opens the next video when the
current one ends. [Hide from library](library.md#hiding-from-the-library) affects only your own
views, not the playlist or its shares.

A manual playlist protects its entries from [subscription cleanup](automation.md#retention-and-keep).
So does sharing an individual video or a clip of it. Sharing a YouTube playlist alone doesn't
protect every item. Use **Keep** for individual videos you want to retain.

## Groups

In **Settings › Groups**, create a group for people you share with regularly. Anyone with an
account can create one and becomes its first manager. These are Uroboros groups, not your
[sign-in provider's groups](auth.md#accounts). The sharing directory lists the other enabled
accounts on your server and your groups.

Membership is checked when a person opens a share. For example, a new member of “Family” can see
videos already shared with Family. Leaving removes that access and ends the shares you gave to
the group. A direct share or membership in another group may still provide access. If a share loses
its last recipient, it ends.

| Role                 | What you can do                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| Member               | See members and group shares, share with the group and leave it.                                         |
| Manager              | Also rename or delete the group, add enabled users, remove members and assign managers.                  |
| Server administrator | List and delete groups in **Admin › Groups**. The admin role alone doesn't grant access to their videos. |

A group can have 500 members. You can create up to 50 groups that you still belong to. Names
needn't be unique. The last enabled manager can't step down or leave while other enabled members
remain. If an account change leaves a group without an enabled manager, the earliest eligible
member takes over. Disabled members stay listed but can't use the share. An empty group disappears.

## Public links

**A clip-only link shows your display name** to anyone who opens it. Video and playlist links don't
name the sharing account, but the content, title, description or thumbnail could still identify you.
Chat apps may show some of those details in link previews.

Turn on **Public link**, copy the URL and test it in a signed-out window before sending it. Treat
the URL itself as private. Turning the link off and on creates a **new** code. The old URL stays invalid.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/public-link-dark.webp">
  <img alt="Video playing through a public link without the signed-in navigation" src="screenshots/public-link-light.webp">
</picture>

**Allow downloads** offers the original file, including any segments the player skips. Turning it
off hides that action and disables the file endpoint. It isn't copy protection: anyone who can
play the video can still capture the stream. [SponsorBlock](automation.md#sponsorblock) on the
public page follows the owner's **Show** and **Skip** choices.

An expired, unknown or disabled link gives the same 404. Ask the owner for a new link. With
`UROBOROS_S3_PUBLIC_URL`, an already issued storage URL may work for up to 15 minutes after you
turn off the link. Each link permits three concurrent [playback sessions](transcoding.md#sessions);
a fourth session gets 429. This isn't a count of everyone who opened the page.

## Clips

Select **Clip** on the player and choose a start and end at least a second apart. Selecting a range
alone doesn't create a file. What happens next depends on the action:

| Action                                          | Result                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Save clip**                                   | Bookmark the range of your own video in [Library › Clips](library.md#clips).                                                                                                    |
| **Save › This clip**                            | Create a [downloadable file](transcoding.md#clips) under **Downloads › Copies to save**. This alone doesn't bookmark the range. You can do this on a video shared with you too. |
| **Share › Only the clip**                       | Share a separate copy containing just the selected range. This is the default.                                                                                                  |
| **Share › The whole video, opened at the clip** | Share the entire video, starting at the chosen time and pausing at the end of the range. The viewer can keep watching.                                                          |

**Choose Only the clip if the rest must stay private.** The separate clip doesn't grant access to
the source, omits its description and includes only overlapping chapters, with adjusted times.
You can share it while the server prepares the copy. Removing that copy ends its shares. Sharing
a range requires your own video. A URL such as `/s/{code}?t=62&end=90` is a whole-video link,
not a private excerpt.

Sharing a new range also saves it in your Clips. Changing recipients later doesn't recreate a
bookmark you removed. If someone already has the full video, send them the range link to point
them to the right place.

When `UROBOROS_CLIPS_ENABLED=false`, new clip requests are unavailable and clip-only links stop
working. Whole-video links still start at `t`. Existing copies can still be downloaded, and owners
can revoke shares in **By me**. The saved ranges remain in the database.

## Notifications

A new recipient can get a notification when you share with them. Adding a member to a group sends
a group membership notice, not a separate notification for every existing share. Membership takes
effect immediately. Manage [bell and push preferences](push.md#choosing) separately.

## The API document

Open `/api/docs` on your server for interactive examples or `/api/openapi.json` for the schema.
**Authorize** accepts a [REST token](auth.md#api-tokens). The schema also describes cookie-based
requests, pagination, errors and the live event stream.

| Task                         | Routes and details                                                                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browse playlists             | `GET /api/playlists`, then `GET /api/playlists/{id}`. List entries with `/api/library?playlist={id}` for a manual playlist or `?source={id}` for YouTube.                               |
| Edit a manual playlist       | Under `/api/playlists/{id}`, `POST /items` appends, `PUT /items` replaces the **entire order**, `POST /items/{entryId}/move` moves one, and `POST /items/remove` removes up to 100 IDs. |
| Manage sharing               | `GET /api/shares` lists outgoing shares. Under `/api/shares/{kind}/{id}`, use `PUT` or `DELETE` on `/people` or `/link`. `GET /api/directory` lists eligible recipients.                |
| Read or save incoming shares | `GET /api/shared`, `POST /api/library/{id}/add` and `POST /api/shared/{shareId}/save`.                                                                                                  |
| Open a public link           | `/s/{code}` is the web page. `/api/public/s/{code}` checks the code on every request, including media and playback requests. Clip-only links expose only clip routes.                   |

[All guides](README.md)
