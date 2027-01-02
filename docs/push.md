# Push notifications and the installed web app

Uroboros is an installable web app (a PWA), and it can push native notifications to the browsers
and phones a person turns them on for, through Web Push. This step builds the framework: the
manifest and icons, the service worker, the devices and their Settings section, the key, and the
sender. What gets pushed comes with the features that have news (a download that finished or
failed, a subscription that found something); each sends through the same `Pusher`.

## The installable app

`apps/web/public/manifest.webmanifest` is static and linked from `index.html`, so the dev server
serves the same manifest as a build (iOS reads it when the icon is added to the Home Screen). Its
`id`, `start_url` and `scope` are `/`, it opens `standalone`, and its theme and background color
is the shell's dark sidebar token (`#010611`, the `.dark` `--sidebar` in `index.css`), also in the
`theme-color` meta. In the installed iPhone app, Save hands the file to Safari rather than
following a link to it, which iOS would show in place of the app with no way back
([downloads.md](downloads.md#saving-a-file)).

The icons are generated from `assets/logos/uroboros-transparent.svg`, the one source of truth.
`mise run icons` copies it to `apps/web/public/uroboros.svg` (the favicon) and runs a pinned
`@vite-pwa/assets-generator` through `pnpm dlx`, configured by `apps/web/pwa-assets.config.ts`:
transparent 64, 192 and 512 px icons, a 48 px `favicon.ico`, and a maskable 512 px and an Apple
180 px icon on the theme color. The generator is not a dependency because it pulls in sharp, a
native module, for files that change only when the logo does. The output is committed; run the
task again after changing the logo.

## The service worker

`apps/web/src/sw/sw.ts` is built by vite-plugin-pwa's `injectManifest` strategy into `sw.js`, with
Workbox doing what a generated worker would: the shell precached (`precacheAndRoute`, with
`cleanupOutdatedCaches`), client routes falling back to the cached `index.html` through a
`NavigationRoute` whose denylist keeps `/api/` off it, nothing cached at run time (the API always
goes to the network), and `skipWaiting` with `clientsClaim`, so a new version takes over at once
(`registerType: "autoUpdate"`). Its own part is the push handlers.

`src/main.tsx` registers it with `registerSW({ immediate: true })` in production builds only. In
dev, Vite answers `/sw.js` with a worker that unregisters itself, empties Cache Storage and reloads
its tabs. Without it, a browser that once opened a production build on the same origin would keep
that build's worker, which answers every navigation from its cache; Vite would answer `/sw.js` with
`index.html`, an update the browser rejects, so nothing would ever clear it.

The api's SPA handler serves everything outside `assets/` (`index.html`, `sw.js`,
`manifest.webmanifest`, the icons) with `Cache-Control: no-store`, because those keep their names
across releases, and `assets/*` with `public, max-age=31536000, immutable`, because Vite
content-hashes them. A path with a file extension never falls back to `index.html`: a missing
`sw.js` is a 404, not a page the browser would try to register as a worker.

## What is pushed

The payload is WebKit's Declarative Web Push JSON:
`{"web_push": 8030, "notification": {"title", "body"?, "navigate", "tag"?}}`
(`apps/server/src/push/payload.ts`). Safari 18.4 and later shows it without running any code, so a
worker that fails no longer costs the subscription. The worker reads the same `notification` member
on older iOS and on every other browser (`apps/web/src/push/notice.ts`), and always shows
something, because a push that shows nothing gets the subscription revoked: the fallback title is
"Uroboros", the icon `pwa-192x192.png` and the badge `pwa-64x64.png`. An empty body or tag is left
out of the payload, and the title is never empty. A tap closes the notification, then focuses an
open window of the app and navigates it, or opens one; `navigate` is honoured only when it is on
the app's own origin, so a push can never send the app elsewhere.

Each push carries `TTL: 86400` (a day a push service may hold it for a device that is offline) and
an `Urgency`: `normal` for the test and routine news, `high` for failures once those are sent. A
link is absolute, built on `UROBOROS_PUBLIC_BASE_URL`.

Besides the test (`POST /api/me/push/devices/{id}/test`, a tap opening Settings), features tell
people things through `sendNotice` (`apps/server/src/notices/send.ts`): what subscriptions find and
a subscription that keeps failing ([automation.md](automation.md)), finished and failed downloads, a
download held for its owner's OK because it is large ([downloads.md](downloads.md#large-downloads)), a
copy ready to save ([transcoding.md](transcoding.md)), a stream channel going live
([streams.md](streams.md#channels)), what is shared with someone and being added to a group
([sharing.md](sharing.md)). It files the notice in the person's [list](#the-list-in-the-app), then
pushes it through the `notify` queue ([jobs.md](jobs.md)), whose consumer sends with
`Pusher.notify(userId, message, urgency)` to all of the person's devices, each as far as the person
[chose](#choosing).

## Choosing

Settings › Notifications lists every kind of notice (the contract's `NoticeTopic`), each with ticks
that work apart: **Bell** files it in the list, **Push** sends it to the person's devices, and
**Toast**, for what [asks them something](#asking), keeps it on screen until they answer. Using one's
cookies is a toast alone, with no notice of its own.
Every one is on until they turn it off.

| Kind                                | What it is about                                             | Its icon in the bell |
| ----------------------------------- | ------------------------------------------------------------ | -------------------- |
| `finished`, `failed`                | a pasted link's downloads; one with any failure is `failed`  | `downloads`          |
| `copies`                            | a copy or clip ready to save                                 | `downloads`          |
| `large_downloads`                   | one held for the person's OK                                 | `downloads`          |
| `recordings`                        | a recording that stopped, or a broadcast that wasn't fetched | `downloads`          |
| `rate_limits` (Bell alone)          | a download, link or subtitles waiting out a site's limit     | `downloads`          |
| `new_videos`, `subscription_checks` | what a subscription found; its checks failing                | `subscriptions`      |
| `live`, `stream_checks`             | a saved channel going live; its checks failing               | `streams`            |
| `shares`, `groups`                  | something shared with the person; being added to a group     | `shares`, `groups`   |

- `GET /api/me/notifications` reads them all (`{ bell, push, toast }`, yes or no for every kind each
  has), and `PATCH` changes those it names and answers them all, so a page left open on one device
  undoes nothing chosen on another. `notification_prefs` keeps those turned off (`bell_off`,
  `push_off`, `toast_off`), so a kind added later starts on. Its older columns (`downloads`, `shares`, `groups`) are the release before's three
  switches, which only stopped pushes: written still, read no more, for a later release to drop.
- `sendNotice` takes the notice's `topic`, which decides its icon, and reads the choices once. A
  subscription's or a stream channel's own switch (`push: false`) stops that one's pushes whatever
  the choice here; both must be on for a push.
- A pasted link that partly failed is `failed`. Where someone turned that off and not `finished`, it
  tells them what is ready instead (`instead`), in the bell and on the devices apart, once: a retry
  that fails again has nothing new to say (`download_requests.ready_told` counts what they were told
  of). A link whose new outcome isn't listed takes its old one out of the list, so a retry that worked leaves no
  "Failed" behind.
- Rate limits are never pushed, so they have no Push: each waiting video of a playlist files its own.
- A choice is about what comes next: turning Bell off leaves what is already listed. "Ready to pick",
  "In progress" and the tab's toasts are no notices, and always show.

## Asking

Something that waits on the person's own decision asks in a toast that stays
(`apps/web/src/notices/AskToasts.tsx`): a large download
([downloads.md](downloads.md#large-downloads)), with Download, Cancel and an X; and a failed or waiting
one their saved cookies might help ([downloads.md](downloads.md#cookies)), with Use my cookies, which
asks once more, and an X (`CookiesAsk.tsx`).

- **It is the server's.** The toast is no message kept anywhere: it shows while the thing waits, read
  from the list of active downloads every open page already follows (`sizeHold.toast` in the
  contract). So it is on every device of theirs at once, comes back after a reload, and goes from all
  of them when it is answered on one, or from the Downloads page.
- **The X puts it off, not away.** `POST /api/downloads/{id}/dismiss` keeps when
  (`downloads.size_toast_dismissed_at`) and tells their open pages; the download still waits on
  Downloads. Being held again later (cancelled, then retried) asks anew; someone else wanting the
  same video, which runs the fetch again, does not. Only its owner can dismiss it.
- **Several.** The oldest first, so each keeps its place as others come. Three show at once where a
  window has the height for them, and one on a phone or in a short window (`notices/askRoom.ts`);
  more fold into one toast with the count and the total, whose Review leads to Downloads and whose X
  puts them all off.
- **Where.** In the toasts' corner, the passing toasts after them (`--asks` is the room they take,
  which a phone's page also leaves at its end), under dialogs and the bell's panel, and at the bottom
  right while the mini player has the top right. A public link's page has none.
- **Cookies** are a toast alone (the contract's `cookies`, a `ToastTopic` and no notice): how the
  download went is told as ever. `cookies_offered_at`, on the download or the link, is the open
  question: set when it fails or starts to wait and its owner has cookies for the site then, so saving
  some brings none about what failed before; cleared by a yes, a Retry or the X
  (`POST /api/me/site-cookies/offers/dismiss`). `GET /api/me/site-cookies/offers` lists them, asked for
  again on the `requests` event. One shows at a time, after the large downloads, where there is room;
  with more waiting it says how many Dismiss all puts off.
- **Smart search** that is on but can't run, for want of its database extension
  ([smart-search.md](smart-search.md#the-extension)), tells admins last, where there is room, and not
  on Admin › Health, which says it itself. It is no question kept on the server: it goes once smart
  search can run, and its X is kept in that browser until then.
- Turned off as toasts, large downloads still wait, and tell the person in the bell and on their
  devices as they chose.

## The list in the app

The bell in the top bar lists what the server told a person, but for the kinds they
[turned off](#choosing) there, whether it was pushed or not (push may be off, unwanted, or the
device asleep), so it is also how someone without push hears of a finished download.

- **The table.** `notices` holds the kind (`downloads`, `shares`, `subscriptions`, `groups` or
  `streams`, a saved stream channel gone live: [streams.md](streams.md#channels)), the
  push's title, body and path, its tag, when, and when it was read. A newer notice with the same
  tag replaces the older one, comes to the top and is unread again (a request's "Ready" replacing
  its progress, the latest "N new videos"); an untagged one never replaces anything. A notice
  told once (a download, link or download's subtitles waiting out a site's rate limit, never pushed;
  [downloads.md](downloads.md#rate-limits)) is filed only if its tag isn't there yet, and never
  replaces anything. The leader's sweeper drops notices after 30 days.
- **The routes.** `GET /api/notices` answers the newest 50 and the unread count. `POST
  /api/notices/read` with `upTo`, the newest one the person saw, marks those created at or before
  it read, so one that arrived while the panel was open stays unread. `DELETE /api/notices` clears
  the list. Each is the caller's own.
- **Live.** Filing a notice publishes `{ kind: "notice", userId }` on `uroboros_downloads`, and the
  event stream (`GET /api/downloads/events`, [downloads.md](downloads.md#live-progress)) sends that
  person a `notice` event, on which the web app fetches the list again.
- **The panel.** Besides the notifications, it lists the pasted playlists and channels whose
  previews wait for a pick under "Ready to pick", first and counted on the badge until queued or a
  day after each was ready ([downloads.md](downloads.md#flow)), and what is in progress (queued and running
  downloads with their live progress, uploads, copies being made, subscriptions being checked, and
  the person's hover previews being made) and this tab's toasts with their actions, kept in memory
  (`apps/web/src/lib/toastLog.ts`). Opening it dismisses the toasts on screen and marks the
  notifications read.
- **Hover previews** ([library.md](library.md#hover-previews)) are per person: `GET /api/previews`
  counts, over the videos in the caller's library, those waiting for a preview (while previews are
  on, every one still without one, so the row stays up between the backfill's passes; while off,
  those already queued), and names the one being made. They show as one row however many there
  are: the video's title for one, "Hover previews" with "N videos left" for several (a count, no
  bar). Queueing, starting and finishing a preview publishes
  `{ kind: "previews", userIds }` (everyone with the video, a hundred to a message), and the stream
  sends them a `previews` event, on which the web app asks again (and every 15 s while any wait).
  While previews are stalled (some overdue by 5 minutes and none being made: no replica runs
  sessions, so none makes them; `src/previews/stall.ts`) none counts as in progress, so the bell
  doesn't turn for work nothing will do; the leader's backfill queues no more and warns once.

## How a push is sent

Encryption (RFC 8291, `aes128gcm`) and the VAPID signature (RFC 8292) come from the `web-push`
package, which runs on Node's crypto. The request itself is ours
(`apps/server/src/push/sender.ts`): `web-push`'s `generateRequestDetails` builds the body and
headers and `fetch` posts them, so redirects are never followed and one time limit (15 s) covers
the whole exchange.

The push service's answer decides the device's fate. A 2xx is delivered and stamps
`last_success_at`. A 404 or 410 means the subscription is gone, and the device is deleted. A 429 or
5xx with a `Retry-After` of at most 5 seconds is tried once more after that wait; anything else,
including a second busy answer, a network failure or a redirect, is a failure and stamps
`failed_at`. A stored device whose endpoint no longer passes the allowlist is deleted without being
posted to.

## The key

With `UROBOROS_VAPID_PUBLIC_KEY` and `UROBOROS_VAPID_PRIVATE_KEY` set, that pair signs every push;
both or neither must be set, and the api refuses to start when they are not one pair. With neither,
the first replica that needs a key generates one and inserts it into the single-row `vapid_keys`
table with `INSERT ... ON CONFLICT DO NOTHING`, then every replica reads the row back, so all of
them sign with the same key however many start at once. The key is read lazily, on the first push
request, because the api must not touch the database while it is being constructed (`gen` builds
it with none). Keep the key stable: changing it drops every browser's subscription.

## On only with an https public URL

Push is on when `UROBOROS_PUBLIC_BASE_URL` is an https URL, and off, with a warning at start-up,
otherwise: a notification needs a link to open, push services need a contact, and a service worker
needs a secure origin anyway. `UROBOROS_PUSH_SUBJECT` (a `mailto:` address or an https URL) is that
contact and defaults to the public URL. Nothing missing stops the api from starting; a malformed
value that is set does. While push is off, `GET /api/me/push` says so, registering and testing
answer 409, and turning a device off still works.

## The endpoint is a URL a person supplied

The server POSTs to whatever endpoint a browser hands over, so only `https` endpoints on the known
push services are taken (`UROBOROS_PUSH_ALLOWED_HOSTS`, by default Apple's `push.apple.com`,
Google's `fcm.googleapis.com`, Mozilla's `push.services.mozilla.com` and Microsoft's
`notify.windows.com`; a host matches when it is one of these or a subdomain of one). Plain `http`
is allowed on loopback alone, for tests. An endpoint with credentials in it is refused, and so are
keys of the wrong shape (`p256dh` a 65-byte uncompressed P-256 point, `auth` 16 bytes). A refused
subscription is a 400.

## Devices and who owns them

A device is one browser's subscription: a `push_devices` row with its endpoint (unique; subscribing
again on the same endpoint updates the row and clears an old failure), keys, a label, and when it
was added, last reached and last failed. A user may have `UROBOROS_PUSH_MAX_DEVICES` (10) of them;
one more is a 422 (`unprocessable`) until one is turned off. The label is trimmed and cut to 64
characters, and an empty one becomes "This device".

Every device belongs to the signed-in user (`currentPrincipal(c)` in
`apps/server/src/api/principal.ts`); `user_id` references `users` and goes with the account. API
tokens are refused on `/api/me/push*`, so a leaked token cannot point a person's notifications at
another endpoint. Registration takes a per-user transaction lock (`lockKey("PUSH", userId)`), so
parallel registrations cannot pass the cap. An endpoint another user already registered is a 409,
never a takeover. Turning a device off from another browser leaves a tombstone
(`push_device_tombstones`), which `GET /api/me/push/devices/status?endpoint=` reports as
`turnedOffElsewhere`, so that browser's next launch shows "Turned off from another device" instead
of quietly registering itself again; registering clears it. Signing out drops this browser's device
and unsubscribes it first (`apps/web/src/push/leave.ts`), so a shared browser neither keeps pushing
to the person who left nor blocks the next one.

The routes are `GET /api/me/push` (`PushView`: `enabled`, `publicKey`, `devices`, `maxDevices`),
`POST /api/me/push/devices` (`PushSubscriptionBody`, answering the `PushDevice`),
`DELETE /api/me/push/devices/{id}` (204) and `POST /api/me/push/devices/{id}/test`
(`{ outcome: "delivered" | "gone" | "failed" }`). Their shapes are in `packages/contract`.

## Subscriptions vanish

iOS drops subscriptions without notice, and a reinstall makes a new one. On every launch
`usePushSync` compares this browser's subscription and its stored device (`localStorage`,
`uroboros.pushDevice`) with the server's list (`apps/web/src/push/sync.ts`). It subscribes again
when the subscription is gone and permission still stands, registers again when the subscription
changed or the server forgot the device, and forgets the device locally once permission is
withdrawn. It never asks for permission, which needs a tap.

## The Settings section

Settings, Notifications, shows the state and the one action that fits it. Until this browser is one
of the person's devices it shows Turn on notifications, whose tap asks for permission, subscribes
and registers this browser. The button is there even when it can't work, disabled and described by
the reason beside it: push off on the server, an iPhone or iPad outside the installed app (iOS 16.4
and later push only to the Home Screen app), a browser without Web Push, or notifications blocked in
the browser's settings. Below that is the list of devices, this one marked, each with when it was
last reached, Send test (the outcome is a toast) and Turn off.

## Asking in the installed app

The installed app offers notifications once (`apps/web/src/push/PushNudge.tsx`): a banner above
the page, "Get notified when downloads finish", with Turn on and Not now. It shows while the
browser's permission is still undecided (`default`), the server pushes, and this device hasn't
answered it before (`localStorage`, `uroboros.pushAsked`); either button ends it for good here,
whatever the browser's prompt then says. It is a banner rather than the browser's own prompt
because browsers ask only from a tap (Safari requires one, and Chrome quiets prompts that come
unasked), so its Turn on is that tap. A browser tab never shows it, nor does a watch page (it would
push the player down) or Settings › Notifications (its own button offers the same). Turning
notifications on in Settings meanwhile settles the permission, and the banner goes.

Not here yet, and deliberately: presence reporting (pushing only when no copy of the app is
on screen), which matters for chat replies and not for downloads.

## Setting it up

The operator's part is an https `UROBOROS_PUBLIC_BASE_URL`, and optionally a fixed VAPID pair (any
Web Push key generator, for example `pnpm dlx web-push@4.0.0 generate-vapid-keys`) in
`UROBOROS_VAPID_PUBLIC_KEY` and `UROBOROS_VAPID_PRIVATE_KEY`; compose passes them through from the
shell.

On an iPhone (iOS 16.4 or later): open Uroboros in Safari, tap Share, then Add to Home Screen, and
open it from its icon; a Safari tab cannot subscribe, and neither can Chrome or Firefox on iOS. In
Settings, Notifications, tap Turn on notifications and allow them, then Send test with the phone
locked. On Android and desktop browsers the installed app is optional.

## Tests

No test reaches a real push service. The sender, the pusher and the routes post to a stub push
service on 127.0.0.1 (`apps/server/test/pushStub.ts`), which also decrypts what it receives with the
fake browser's keys, so the encryption is checked end to end. The key bootstrap is raced by eight
concurrent callers against a real Postgres. The web side tests the payload reader, the same-origin
rule, the iOS and installed checks, the launch-time repair and every state of the Settings section.
