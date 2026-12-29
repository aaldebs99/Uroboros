# Phone (below `md`, 48rem)

A slim top bar with a menu button, and bottom tabs.

## Getting around

- **Top bar:** slim, about 48px, on `bg-background`. It holds a ghost menu button at the left,
  the brand's tile alone (`<Brand home compact />`: the wordmark shows from `md` up), a ghost search
  button that opens the [search palette](shell-and-navigation.md#search-palette-ctrlk), the
  [bell](shell-and-navigation.md#notifications) (its panel a bottom sheet here), and the 28px
  avatar (the account menu). It has no Add button: the tab bar's centred "+" is the only one on
  phones ([below](#add-download-or-upload)).
- **The menu button** opens the side navigation as a 240px drawer from the left
  (`components/NavDrawer.tsx`, a native `<dialog>` over the scrim), with its own
  menu button and brand where the top bar's sit. It holds everything the side navigation does on
  desktop (the library's views, Settings, the Admin pages); any navigation closes it.
- **A finger drags it** in from anywhere on the page and drags it shut, following one to one, and
  a release settles on the nearer side or the way it was thrown. It is not an edge swipe, because
  phones take a swipe from the bezel as Back. A sideways drag that starts on something with its
  own use for one stays theirs: a sideways scroller (the chips, the library's tabs), a field, a
  slider, or anything marked `data-own-swipe` (the player).
- **Motion:** it slides in and out in 150ms on iOS's curve (`cubic-bezier(0.32, 0.72, 0, 1)`); the
  close button, the scrim and Escape slide it out, and reduced motion makes it instant.
- **No section titles:** a section page starts with its content, as on desktop. `PageHeader`
  keeps a section's title and description for screen readers and shows only its action. A page
  about one thing (a playlist, a subscription) keeps its title: pass `showTitle`.
- **Filter chips** sit under the top bar on pages that have them, scrolling sideways, with the
  page's sort select at the end of the same row (its "Sort" label hidden on phones).
- **Bottom tab bar:**
  - 58px plus `env(safe-area-inset-bottom)`, `bg-background` with a hairline `border-t`, fixed to
    the bottom.
  - Five slots: **Library**, **Downloads**, a centred **"+"**, **Streams** and **You**. Subscriptions
    is in the drawer the top bar's menu button opens.
  - The "+" is a 40px circle with a 1.5px `border-foreground` and a 22px `Plus`.
  - Each tab is a 22px icon over a 10px label, with targets at least 44px wide.
  - The current tab is `text-foreground` with `aria-current="page"`; the others are muted.
- The **You** tab opens the account page (`/account`), which also lists Settings and, for admins,
  the Admin pages (Users).
- Leave room for the tab bar at the bottom of the scroll area (`pb-[calc(58px+env(safe-area-inset-bottom))]`).
- The [mini player](media-and-library.md#mini-player) is a 64px bar on top of the tabs. While it
  shows, `--mini-bar` (`index.css`) is its height, for whatever keeps clear of the tabs.
- **Toasts** come in at the bottom right, just above the tab bar, and the mini player's bar
  ([toasts](feedback-and-containers.md#toasts)).

## Library feed

A single-column feed:

- Thumbnails run **edge to edge**, full width with no corners.
- Under each: `px-3 pt-2.5`, a 36px avatar, the two-line title at 14/500, muted meta and a ghost
  ⋮.
- Items are 14px apart.

The watch page's player (and a shared link's) runs edge to edge the same way, across the page's
1rem gutter with no corners (`library/WatchPlayer.tsx`); its details keep the gutter.

## Menus: the ⋮ bottom sheet

A sheet of action rows that slides up from the bottom:

- On phones, ⋮ and other action menus open a bottom sheet instead of a dropdown.
- Inset 8px from the edges, `bg-popover rounded-2xl`, with a grab handle (36×4, `bg-border`)
  and `bg-scrim` behind.
- Rows are 48px, `gap-4 px-5`, each with a 22px icon. The destructive row is `text-destructive`.
- It slides up in 200ms (easing out) and away in 150ms (easing in), its scrim fading alongside.
- It closes on scrim tap, Escape, or a downward swipe.
- Build it from the existing radix `Dialog` or `Sheet` with `side="bottom"`. Keep one component
  that renders a dropdown at `md` and up and a sheet below it.

## Add: Download or Upload

The tab bar's centred **"+"** (`aria-label="Add"`; the top bar has none on phones) opens the Add
menu as the bottom sheet above, with **Download**
and **Upload**. Each opens the same centred [dialog](feedback-and-containers.md#dialogs) as on
desktop (Download a link, Upload a video), inset 24px from the sides; the upload dialog's file area
is a button there (phones have nothing to drag from).

## Rules

- Nothing widens a 375px page. Rows wrap, and flex children holding text get `min-w-0`.
- Touch targets are at least 44px, and nothing is hover-only: actions revealed on hover stay
  visible under `(hover: none)`.
- What a mouse gets by resting on something, a finger gets by a press and hold (200 ms, under the
  phone's own link menu), never by a tap: a video tile's hover preview plays after a hold, keeps
  playing once the finger lifts, and the hold's click and long-press menu are swallowed
  (`library/ThumbnailPreview.tsx`). A tap still opens the video; a finger that moves is scrolling.
- Tables become stacked blocks, and settings rows stack.
