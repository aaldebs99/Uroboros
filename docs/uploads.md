# Uploads

Use **Add › Upload** for a video that's already on your device. To fetch a video from a website
instead, [paste its link](downloads.md#download-a-video-or-playlist).

1. Choose an MP4, M4V, MOV, WebM, MKV or AVI file. It must contain a readable video track.
2. Enter the title and check the channel. It defaults to your display name. You can also add a
   description, tags and a thumbnail. Without a thumbnail, Uroboros tries to take a frame from the video.
3. Start the upload. You can browse other pages in the same tab. Open **Downloads › Uploads** to
   check progress, resume an interrupted transfer or dismiss a failure.

The original file, **including its embedded metadata**, goes into storage unchanged. Check it before
sharing. Once processing finishes, you can search, watch and [share](sharing.md) the video like any
other library item. Keep a backup: **Refetch** can't recover a file you uploaded.

## If the transfer stops

Keep the tab open until it finishes sending the file. The browser retries temporary network and
server errors after 1, 3 and 9 seconds. Use **Try again** if it pauses. After a reload, select
**Choose the file** on the upload row and select the **same original file**. The browser checks the
name and size, not the contents, and sends only the missing parts. A different file with the same
name and size can produce a corrupt video.

**Processing** means the server has the parts and is checking the file. You don't need to send it
again. You can cancel while the server is still receiving parts, or dismiss a failed upload. A
failure saying there's no readable video means the contents didn't pass inspection. Changing a
filename extension won't convert the video.

The default limit is 10 GiB per file and five unfinished uploads per account. A thumbnail can be a
JPEG, PNG or WebP up to 5 MiB. If even small videos fail with **413 Request Entity Too Large**,
check the reverse proxy limit below.

## Editing

Open the video and choose **⋮ › Edit details**. When you edit your own upload, the title,
description, channel and thumbnail change for everyone who has it. Other people can set
[personal details](library.md#your-own-details) on their own entries but can't replace your thumbnail.
A replacement gets a new URL so browsers don't keep showing the old image.

The channel field suggests your existing channels. Matching a name ignores capitalization and favors
a site's channel over an upload channel of the same name. For example, naming an upload after a
channel you already follow groups it with that channel in your library. It doesn't publish the file
to the site. Other people see the upload's channel name; adding a shared video copies the sharer's
chosen details. A new name creates a channel for uploads. Saving the details again also applies
this matching to older uploads.

**After processing**, use the library entry ID, not the upload ID. `PATCH /api/library/{id}/details`
updates the title, description or channel (`creator`). `PUT /api/library/{id}/thumbnail` replaces
the image. On your own upload, both edits apply to everyone who has it. For other entries in your
library, details are personal and replacing the thumbnail returns 403.

Removing your entry does not remove someone else's saved entry. When nobody holds the file, the
[storage cleanup job](automation.md#the-reaper) can delete it after a day's grace.

## Sending the file

For administrators, `UROBOROS_UPLOAD_MAX_BYTES` limits the whole file. The hard ceiling is
83,886,080,000 bytes (10,000 parts of 8 MiB). Your reverse proxy must allow **at least 8 MiB per
request**, not the entire video in one request. For example, set `client_max_body_size 16m;` in
nginx. The supplied Caddy configuration has no such cap. Raising the JSON body limit won't help:
parts and thumbnails have separate limits.

For API clients, use the part size returned by the server. All routes are scoped to the uploader;
other users get 404. The [API reference](sharing.md#the-api-document) lists the request bodies.

| Request                           | What it does                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `POST /api/uploads`               | Check the filename, size and account limit. Return an upload ID and part size.                          |
| `PUT /api/uploads/{id}/parts/{n}` | Send part 1 through N in any order. Only the last part can be shorter. Retry failed parts individually. |
| `PUT /api/uploads/{id}/thumbnail` | Send the optional image. Its bytes determine the format.                                                |
| `POST /api/uploads/{id}/complete` | Queue processing once all parts are present. Check the state before retrying if the response was lost.  |
| `GET /api/uploads`                | List unfinished and failed uploads only. Completed uploads leave this list.                             |
| `GET /api/uploads/{id}`           | Check one upload's state, including `done`, and received parts.                                         |
| `DELETE /api/uploads/{id}`        | Cancel a transfer or dismiss a failure.                                                                 |

### In the store

Parts can go to different replicas. S3 uses multipart uploads, saving each part's ETag and CRC32
checksum for completion. A filesystem store writes at offsets in a temporary file beside the final
path and renames it after checking the size. The key is `media/<media id>/upload.<ext>` regardless
of title. See [storage configuration](downloads.md#storage).

Cleanup removes bytes before database records so it can retry a failed deletion. If your bucket
supports `AbortIncompleteMultipartUpload`, set a lifecycle rule of a few days as a backstop for
multipart uploads that never got a database record.

## Filing it

The upload job assembles the parts and uses ffprobe to check the actual container and video track.
It only accepts MOV/MP4, Matroska/WebM and AVI demuxers, not playlists disguised as videos. When
needed, it samples a frame 10% into the file, up to one minute in. Failure to extract a thumbnail
doesn't discard a valid video.

A transaction creates the media, file record, library entry, channel association and tags together.
Uploads have no format profile. The first [playback session](transcoding.md#sessions) that needs
keyframes indexes them. A worker retries temporary failures up to three attempts, 10 then 20 seconds
apart. It fails an unreadable video immediately. Cleanup can't undo another worker's completed upload.

## The sweep

Once a minute the leader restores missing processing jobs and fails any upload stuck in processing
for over six hours. It removes abandoned transfers after a day of inactivity, transfers belonging to
deleted accounts and failed records after a week. It also removes completed upload records after a
day. **That last step keeps the video in your library.**

[All guides](README.md)
