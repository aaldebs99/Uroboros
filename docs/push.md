# Notifications and the installed app

You can check the **bell** without installing anything. Turn on **push** if you also want alerts
when you aren't looking at Uroboros. A **toast** is a message inside the app, sometimes with a
decision to make. You can choose these separately in **Settings › Notifications**.

## The installable app

On **iPhone or iPad**, open Uroboros in Safari, tap **Share › Add to Home Screen**, then launch it
from the new icon. Web Push requires the Home Screen app on iOS or iPadOS 16.4 or later. An
ordinary browser tab won't receive push notifications there. When you [save a file](downloads.md#saving-a-file)
from the installed iPhone app, Safari handles the download.

On **Android or desktop**, installation is optional. Use your browser's install action if you want a
separate window and an app icon. Installing doesn't download your library for offline playback.

## The Settings section

1. On the device you want to notify, sign in and open **Settings › Notifications**.
2. Choose **Turn on notifications** and allow notifications in the browser or operating system.
3. Find this browser in the devices list and choose **Send test**. Open the test notification to
   return to Settings. Repeat on each browser you use.

If the button is unavailable, read the explanation next to it. For blocked permission, allow
notifications for this site in your browser settings. On an iPhone, confirm you're using the Home
Screen app. If push is off for the whole server, an administrator must [configure HTTPS](#setting-it-up).

### Asking in the installed app

The installed app may offer **Get notified when downloads finish** once, when push is available
and you haven't decided on permission yet. **Not now** dismisses the invitation on this device,
not the option in Settings. The banner doesn't appear in ordinary tabs, on watch pages or in
notification settings. Your browser requests permission only after you choose to turn it on.

## Choosing

Each row controls future messages. **Bell** adds an item to your in-app list. **Push** sends it to
registered devices. **Toast** keeps a question on screen. Available choices start on. For example,
turn off push for successful downloads but leave failures on if you only want interruptions when
something needs attention. You can keep both in the bell.

| Event                                                                        | Where it can appear                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Download finished or failed, recording stopped or missed, copy or clip ready | Bell and push                                                  |
| Large download waiting for approval                                          | Bell, push and toast                                           |
| Site rate limit delaying a link, video or subtitles                          | Bell only                                                      |
| Subscription found videos, a channel went live, or repeated checks failed    | Bell and push, subject to the individual source's push setting |
| Someone shared an item or added you to a group                               | Bell and push                                                  |
| A request to use your own cookies                                            | Toast only                                                     |

Turning off the bell for a topic doesn't delete its history. A subscription or stream channel can
also have push switched off individually. **Both** the topic and that source must allow push.

## Asking

For a [large download](downloads.md#large-downloads), choose **Download** to approve it or **Cancel**
to stop it. The **×** only dismisses the toast. The download still waits on **Downloads**, even if
you disable these toasts entirely. A new hold after a retry can ask again.

These questions follow your account. A reload doesn't erase a pending decision, and answering or
dismissing it on one device clears it on the others. The oldest large downloads appear first, up
to three on a tall screen or one on a phone or short window. **Review** opens the queue when
several are grouped. Dismissing a group leaves those downloads waiting.

A failed or waiting request may offer **Use my cookies** if you already saved cookies for that site.
You'll need to confirm before Uroboros uses them. Dismissing the offer isn't consent. Saving cookies
later doesn't generate toasts for old failures. You can still choose **Try with my cookies** on
eligible rows in Downloads. See [Cookies](downloads.md#cookies) for the risks.

An administrator may also see a warning about a missing [smart search extension](smart-search.md#the-extension).
Dismissing that warning affects this browser only. **Admin › Health** still shows the underlying issue.

## The list in the app

Open the bell to see the latest 50 notices. Opening it marks the notices you've seen as read. New
ones that arrive while the panel is open remain unread. Notices expire after 30 days. A new result
can replace an old one, for example when a failed download succeeds on retry.

**Ready to pick** lists playlist and channel previews that need a selection. They count toward the
badge until you queue them or the preview expires after a day. **In progress** includes downloads,
uploads, copies, subscription checks and hover previews. These sections and this tab's recent
action messages aren't stored notices, so the topic switches don't hide them.

Hover previews share one row. A count means videos left, not a completion percentage. If previews
are overdue by five minutes and none are running, the app stops counting them as active. Check
that a replica can [generate previews](library.md#hover-previews).

## Devices and who owns them

Each browser subscription belongs to one account. The list shows the last successful delivery or
failure. Use **Turn off** to remove a device you no longer use. The default maximum is ten per
account (`UROBOROS_PUSH_MAX_DEVICES`). Remove an old registration if you hit the limit.

Signing out unregisters this browser. Turning it off remotely stops the browser from silently
registering again. If you see **Turned off from another device**, enable notifications again only
if you want them here. Another account can't take over a registered endpoint. Device management
requires a browser session, not an API token.

### Subscriptions vanish

Browsers can discard push subscriptions, especially after a reinstall. At launch Uroboros compares
the browser's subscription with the server's record and repairs it when permission still allows.
It won't request permission on its own. If a test works but regular alerts don't, check both topic
and source settings. If the test was accepted but you saw nothing, check system notification
settings and Focus or Do Not Disturb. Acceptance by a push service doesn't prove the device displayed it.

## Setting it up

<a id="on-only-with-an-https-public-url"></a>

### Configure the public URL

Set `UROBOROS_PUBLIC_BASE_URL` to the HTTPS URL users actually visit and restart the service. Push
needs that address for links and a secure origin for the browser. `UROBOROS_PUSH_SUBJECT` can be a
`mailto:` address or an HTTPS contact URL. It defaults to the public URL. Without HTTPS, Uroboros
still runs and the bell works, but registering and testing devices return 409. You can still turn
devices off. An explicitly malformed setting can prevent startup.

### The key

By default the first replica that needs a VAPID key creates a pair in Postgres (`vapid_keys`). All
replicas share it. Back up the database. If you prefer to supply a fixed pair, generate it once in
a private terminal, for example with `pnpm dlx web-push@4.0.0 generate-vapid-keys`.

Set `UROBOROS_VAPID_PUBLIC_KEY` and `UROBOROS_VAPID_PRIVATE_KEY` to that pair on every replica.
Never publish the private key. Changing the pair invalidates existing browser subscriptions.

### The endpoint is a URL a person supplied

`UROBOROS_PUSH_ALLOWED_HOSTS` limits outbound requests to approved push providers. The defaults are
`push.apple.com`, `fcm.googleapis.com`, `push.services.mozilla.com` and `notify.windows.com`, including
subdomains. Keep the list narrow. Endpoints require HTTPS (except loopback for tests), no embedded
credentials and valid subscription keys. Uroboros doesn't follow redirects.

## What is pushed

A message can contain a title, body, destination and replacement tag. Consider lock-screen privacy:
video titles or the name of someone sharing a video may appear. Tapping a notification focuses an
open app window or opens one. Destinations must be on the app's own origin.

For a pasted playlist, a partial failure normally counts as a failure. If you switched failures off
but kept successes on, you can still hear about newly completed items. Retrying doesn't repeatedly
announce the same successes. [Subscriptions](automation.md#notifications) have their own summaries.

## How a push is sent

The server checks the topic choices, records the bell item when enabled and queues delivery to
registered devices on the [notify queue](jobs.md#the-job-queue). `web-push` prepares the encrypted
payload and VAPID signature. The sender has a 15-second timeout. A push service can hold a message
for up to a day while the device is offline.

| Push service response                                 | Server action                                   |
| ----------------------------------------------------- | ----------------------------------------------- |
| 2xx                                                   | Record successful delivery to the push service. |
| 404 or 410                                            | Remove the expired subscription.                |
| 429 or 5xx with `Retry-After` of at most five seconds | Wait and retry once.                            |
| Other error, redirect or network failure              | Record a failed attempt.                        |

The server removes endpoints that no longer meet the allowlist without contacting them. For API
integrations, `GET` and `PATCH /api/me/notifications` read and update topic preferences. Send only
the fields you want to change. `GET /api/me/push` lists devices. `GET /api/notices`,
`POST /api/notices/read` (with `upTo`) and `DELETE /api/notices` manage the caller's bell history.

## The service worker

Production builds cache the app shell, not API responses or media. A new worker can take over open
tabs immediately. Development Vite serves a cleanup worker so an older production build doesn't
keep serving stale pages on the same origin. Safari 18.4 and newer can display the declarative Web
Push payload directly; the worker handles the same payload in other supported browsers.

The manifest is `apps/web/public/manifest.webmanifest`. After changing the source logo, run
`mise run icons` and include the generated icons rather than editing individual PNGs.

## Tests

Automated tests use `apps/server/test/pushStub.ts` on loopback, not a real provider. They check
encrypted delivery, concurrent key creation, same-origin navigation and subscription repair. Use
**Send test** on a real device to verify the browser and operating system setup.

[All guides](README.md)
