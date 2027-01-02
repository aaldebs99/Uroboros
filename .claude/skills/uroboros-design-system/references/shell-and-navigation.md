# Shell and navigation

Today the shell is `routes/root.tsx` (a full-width bar over a fixed navy `SidebarNav`, and a
`Sheet` drawer on phones), with `components/QuickDownload.tsx` (a "+" popover), `auth/UserMenu.tsx`
and `components/ThemeToggle.tsx`. The target below replaces their look; the behaviour stays:
`AuthGate`, `usePushSync`, `isAdmin`, the routes, and the quick download's submit logic.

## Top bar (md and up)

A bar in the page color (`bg-background`), 56px tall, with no border or shadow, holding from left
to right:

1. A ghost icon button with `Menu`, which toggles the side navigation between full and mini (on a
   watch page, and on phones, it opens the navigation drawer).
2. The brand: `Brand` (the tile and "Uroboros" in Roboto 700, 18px), a link to the library
   (`<Brand home />`, as in the navigation drawer; the sign-in page and a public link keep the
   bare mark).
3. The [search](actions-and-forms.md#search), centred and up to about 640px wide. While it is
   empty it shows a `<kbd>` hint for the [search palette](#search-palette-ctrlk) ("Ctrl K", or "⌘K"
   on a Mac, from `paletteHint()`).
4. **"+ Add"**: a 36px full-round pill on `bg-raised` with a 20px `Plus` and the label at 500,
   opening the [Add menu](#add-menu-and-its-dialogs). Phones have none in the top bar: they add
   from the tab bar's centred "+" ([phone](phone.md#add-download-or-upload)).
5. **The bell**: a ghost icon button with `Bell`, opening the [notifications](#notifications).
6. The account avatar, a 32px circle, which opens the [account menu](#account-menu).

There's no separate theme button: the theme lives in Settings › Preferences.

## Side navigation

A list of sections in the page color, below the top bar, not a separate colored panel:

- It is 240px wide on `bg-background`, not a separate navy panel.
- Rows are `h-10 rounded-[10px] px-3 gap-6`, with a 20px icon and a 14px label.
- The current row is `bg-raised font-medium` with `aria-current="page"`; hover is `bg-raised/60`.
- Groups are split by a hairline rule (`border-t border-border mx-1 my-2`), with headings at
  12/500 muted (`px-3 pt-3.5 pb-1.5`).
- Groups today: the primary group (Library, Downloads, Subscriptions, Streams, Shared, Settings), then
  **Admin** for admins (Users, Groups).
- **A section's views are indented under it** (`SECTIONS` in `components/SidebarNav.tsx`, the
  lists in `nav.ts`): Library's Videos, Channels and Playlists, Shared's With me and By me, and
  Settings' Notifications, Logins, Profiles, Groups and Tokens, as `h-9 pl-14` muted rows, the current view filled. The section's own row then only
  turns medium while one of its pages is open. On phones the same views are underlined tabs atop
  the page (`RouteTabs phoneOnly`; `ViewTabs` is Library's); the mini rail has no room for them.
- When subscriptions exist, a **Subscriptions** group lists channels with 24px round avatars.
- **Mini mode** (from the menu button) is a 72px rail: the icon above a 10px label, with the
  current item filled.
- **On a watch page** (`/library/$entryId`, `isWatchPage` in `nav.ts`) the side navigation steps
  aside for the player, as on YouTube: the menu button opens it as a 240px drawer from the left
  over the scrim (`components/NavDrawer.tsx`), with its own menu button and brand where the top
  bar's sit. Any navigation closes it, and closing it returns the focus to the menu button. The
  same drawer is the [phone](phone.md#getting-around) menu, where a finger can also drag it in and
  out; from `md` up only the button opens it.
- The navigation list stays in `nav.ts`.

## Page width

The main area is the window less the side navigation, inside 32px margins (16px on phones, 24px
on a watch page). Pages use all of it:

- Grids, lists, tables, the downloads queue and the watch page fill the width and grow with the
  window. A video grid adds columns (`auto-fill`) rather than stretching its tiles.
- Never center a page in an `mx-auto max-w-*` column: on a wide window it leaves empty bands on
  both sides and puts the content far from the navigation. A settings page is the exception,
  below.
- A block that reads badly stretched (a form's fields, a long paragraph) caps its own width
  (`max-w-3xl`, about 768px) and stays at the left margin.
- A settings page (Settings' views, a group's page under Settings › Groups, Account, and a
  subscription's page, new or existing) caps its whole column at `max-w-[80rem]` (1280px; the
  `max-w-3xl` it had read cramped) and centers it in the main area: `settingsColumn` in
  `components/ui/settings-column.ts`. A small form inside one may cap itself narrower (the password
  form's `max-w-sm`).
- Sign-in, which has no shell, is the one centred page. Dialogs are centred overlays.
- Not yet followed: Admin › Users and Admin › Groups still centre a `max-w-5xl` column. Bring each one to this rule when you next change it.

## Search palette (Ctrl+K)

`search/SearchPalette.tsx`: one field that finds a video or downloads one. Ctrl+K (⌘K) opens it
from anywhere, a field included, and closes it again (`usePaletteShortcut` in `lib/shortcuts.ts`,
which leaves the key alone while another dialog or the drawer is open); the phone's search button
opens it too.

- The panel is the [dialog](feedback-and-containers.md#dialogs) recipe made wide and anchored near
  the top (`w-[min(40rem,calc(100vw-2rem))]`, `md:top-[12dvh]`, `top-4` on phones), with no
  padding: a 56px field row with a `Search` glyph over a hairline (`border-b border-border`), then
  the list, scrolling inside the panel.
- The field is a WAI-ARIA combobox over a listbox; the focus never leaves it. The arrow keys move
  the active row (`bg-accent`), Enter chooses it, a pointer hovers and clicks. Rows are at least
  44px: a video is a 96px 16:9 thumbnail, a one-line title and a muted channel line; an action is a
  36px `bg-raised` circle with its glyph and one line of text.
- Sections carry small muted headings ("In your library", "On YouTube"); the actions ("See all
  results…", "Search YouTube for “…”", "Download this link", "Choose a format…") have none.
- Muted lines say where things stand ("Nothing in your library matches", "Checking your
  library…", "Searching YouTube…" with a spinner); a failure is destructive text with the
  collapsed yt-dlp output. What a download came to is a toast, and a YouTube result's row keeps it
  ("Queued" in success, "In your library" muted), so several can be downloaded in a row.

## Add menu and its dialogs

- **"+ Add"** opens a menu (`AddMenu` over `ResponsiveMenu`: the
  [menu](actions-and-forms.md#menus) recipe as a Radix dropdown from `md` up, the phone's bottom
  sheet below) with exactly two real actions: **Download** (lucide `Download`), opening the
  Download a link dialog, and **Upload** (lucide `Upload`), opening the Upload a video dialog. A
  new item joins only when its feature exists.
- The Download a link dialog (`rounded-[12px]`, the
  [dialog](feedback-and-containers.md#dialogs) recipe) holds:
  - the title "Download a link";
  - the [outlined field](actions-and-forms.md#text-fields) "Link", autofocused;
  - the format `<select>`, with the default profile first ("Default (…)") from `useProfiles`;
  - footer buttons: quiet **Cancel**, then primary **Download**. This dialog keeps a primary
    button.
- Submitting keeps today's `QuickDownload` logic:
  - `choosing` navigates to `/downloads?request=<id>`;
  - `probing` or `queued` closes the dialog and shows a toast with a View action;
  - `failed` and API errors show inline and keep the dialog open.
- The **Upload a video** dialog (`uploads/UploadDialog.tsx`, the same recipe) holds:
  - the file: a `bg-raised` `rounded-2xl` area with the file's name and size, which takes a
    dropped video from `md` up, and a secondary **Choose a video** button (the real input is
    `sr-only`, labelled "Choose a video");
  - the outlined fields Title (the file's name until the person writes one, with a counter),
    Description, Creator (their display name, with help), and Tags (comma-separated, with help);
  - the thumbnail picker (`ThumbnailPicker`): a 16:9 `rounded-[12px]` preview from a data: URL,
    **Choose an image**, and help saying a frame stands in without one;
  - footer buttons: quiet **Cancel**, then primary **Upload**.
- Once the server takes it, the dialog shows the upload instead: the title, the 8px glowing bar
  with real bytes ("12.0 MB of 40.0 MB"), and text pills **Cancel upload** (danger text), **Try
  again** when sending paused, and **Hide**, which keeps it going. It closes itself once the video
  is in the library; the toast "Uploaded: <title>" with an Open action reports it. Unfinished
  uploads also show on the Downloads page under **Uploads**, with the same badge and bar, and
  "Choose the file" to finish one a reload stopped.

## Notifications

The bell (`notices/NoticesButton.tsx`) sits between Add and the avatar at every width.

- **The button:** a 40px ghost icon button with a 20px `Bell`. What waits on the person (unread
  notifications and previews ready to pick) shows as a count pill at its top right (`bg-primary
  text-primary-foreground`, 18px tall, "9+" past nine). While anything is in progress a 2px ring
  (`border-primary/25 border-t-primary`) turns around it; under reduced motion it stands still.
  The label says each: "Notifications, 2 unread, 1 ready to pick, 1 in progress".
- **The panel:** `components/ui/responsive-panel.tsx`, a Radix popover from `md` up
  (`w-[min(25rem,calc(100vw-2rem))]`, scrolling inside `max-h-[min(36rem,calc(100dvh-5rem))]`, no
  padding) and the phone's bottom sheet below. A header row holds "Notifications" (16/700) and a
  text pill **Clear**.
- **Sections**, each under a hairline with a 12/500 muted heading, shown only with rows:
  1. **Ready to pick**: pasted playlists and channels whose previews wait for the person, newest
     first: a `ListChecks` glyph, the title at 500 (two lines), and a muted "Playlist · 12 of 30
     picked · 23h left". A row opens the picker on Downloads and goes once queued or after its day.
  2. **In progress**, with a "See all" link to Downloads: queued and running downloads with their
     live progress, uploads, copies being made, subscriptions being checked and the person's hover
     previews being made (one `Film` row however many: a video's title, or "Hover previews" with
     "N videos left", no bar), five at most, then "and N more". A row is a 36px `bg-raised` glyph circle, a one-line title, the state's
     [badge](feedback-and-containers.md#status-badges) with a muted detail, and the 8px glowing
     bar (`components/ui/progress-bar.tsx`) when there is a real percentage.
  3. **Notifications**, newest first: a kind glyph (`Download`, `Share2`, `Rss`, `Users`), the
     title at 500 (two lines), the body muted (two lines), the time muted. One that was unread
     when the panel opened carries an 8px `bg-primary` dot and an sr-only "Unread".
  4. **Earlier in this tab**: this tab's toasts with their tone icon, title, detail and time, and
     their action as a compact text pill.
- Rows lead somewhere and fill `bg-accent` on hover and focus, like the palette's. Following one
  closes the panel.
- **Empty:** a 64px circled `Bell`, "You're all caught up", and a muted line.
- **Opening it** dismisses the toasts on screen (they are in its list) and marks the notifications
  read up to the newest one shown.
- A toast that means nothing later (clearing this list failing) passes `log: false` and stays out
  of the list.

## Account menu

A Radix dropdown from the avatar, with a header about the person and ruled sections:

1. **Header:** a 40px avatar (the initial on `bg-raised` until avatars exist), the display name
   at 500, `@username` muted (the email when there's no username, or nothing), and a "Manage your
   account" link to `/account`.
2. **Settings**, with an 18px icon. The header's link is the way to the account page, so there's
   no separate Account item.
3. **Sign out**. Keep its push cleanup (`forgetThisDevice()` before `signOut`).

Rules split the sections. How the app looks isn't here but in **Settings › Preferences**
(`settings/AppPreferences.tsx`): Appearance (`lib/theme.ts`) and Size (the UI's
[scale](foundations.md#scale), `lib/uiScale.ts`), both on this device, and the mini player, on the
account.

## Filter chips and tabs

Filters are a row of pills; views are underlined text tabs.

```tsx
<div role="toolbar" aria-label="Filter" className="flex gap-2 overflow-x-auto">
  <button
    aria-pressed
    className="h-8 rounded-full bg-foreground px-3 text-[13px] font-medium text-background"
  >
    All
  </button>
  <button aria-pressed={false} className="h-8 rounded-full bg-raised px-3 text-[13px] font-medium">
    Music
  </button>
</div>
```

- **Chips:** 32px pills on `bg-raised`, with the selected chip inverted (`bg-foreground
  text-background`). A row of chips scrolls sideways on phones, never wraps the page wider.
- **A search's places** (Library, while `q` is set) are a second row of chips under the first,
  "Search in": Everything, Title or channel, Chapters, In the picture (only with smart search on),
  Captions and Descriptions, one at a time.
- **Sort** sits at the end of the chips' row, a compact `Select` after a muted "Sort" label (the
  label hidden on phones, the select keeping `aria-label="Sort"`). The chips (`min-w-0`) scroll
  beside it; the select doesn't shrink.
- **Tabs:** text at 500, muted; the current tab is `text-foreground` with a 2px `border-foreground`
  underline covering a hairline. The hairline is an inset shadow on the row
  (`shadow-[inset_0_-1px_0_var(--color-border)]`), not a border, and the row is `overflow-x-auto
  overflow-y-hidden`: it scrolls sideways when the tabs don't fit, and never shows a vertical
  scrollbar (a `-mb-px` tab overlapping a border did). Use `role="tablist"` only for real
  tabpanels; links between routes stay links with `aria-current`. A page whose views each have
  an address (Shared's With me and By me, Settings' Notifications, Logins and Groups) uses
  `components/ui/route-tabs.tsx`; add the view's route to its `RouteTab` union.

## Page header

No section titles, at any width: the navigation already says where you are, so `PageHeader`
keeps a section's title and muted description for screen readers only and a page starts with its
content. Only the page's main action shows, at the trailing edge, with no rule; a header with no
action takes no room at all. A page about **one thing** (a playlist, a subscription, a shared
playlist, a new subscription's source) passes `showTitle`, since its title names that thing: B's
title (24/700) with the muted description under it, the action at the trailing edge (wrapping
under the title when narrow), and a hairline rule under the header (`pb-3.5 border-b
border-border`). A page holding a single list doesn't repeat the list's own heading.

## Back link

**Every detail page has one.** A detail page is a page about one thing that a list leads to: a
subscription, a group, a channel, a playlist, a shared playlist, a new subscription. It starts with
`BackLink` (`components/ui/back-link.tsx`) above its title, a compact quiet button at the left
margin (`-ml-3.5`, so its arrow lines up with the text) with an `ArrowLeft` and the list's name
("← Subscriptions", "← Groups", "← Channels", "← Playlists", "← Shared"). It is a router `Link` to
the list rather than `history.back()`, so it works from a deep link too. It leaves 0.75rem to the
title in a `gap-6` section; in a `gap-8` one, pass `-mb-5`.

It shows in every state the page has: loading, an error, a thing that is gone, and the page
itself. Wrap the states in one frame that holds the link (`SharedPlaylistPage`'s `Frame`,
`NewSubscriptionFrame`) rather than returning an early branch without it. A new detail page adds
its list's route to `BackLink`'s `to` union and a test that the link is there in its error state.

The watch page is opened from too many places for one list to be "back", so it has its own,
`WatchBack` (`library/WatchBack.tsx`), the same quiet link above the player in every state. It
names the page the video was opened from ("← Downloads", "← Playlist", "← Library") and goes
there as the browser's Back would, past any videos played since (a queue's next, a suggestion), so
that page's search and filters come back as they were. The router keeps the history's trail for it
(`keepTrail` in `library/watchOrigin.ts`); a watch page opened from outside the app, or reloaded,
leads to the Library. A public link (`/s/$code`) has no page behind it, so it has none.
