/**
 * The README and docs screenshots (`mise run screenshots`): which pages, at which sizes. The seed
 * (apps/server/src/demo) writes the ids these pages need; `capture.ts` signs in, opens each one in
 * every variant and saves it under `fileStem`.
 */

export type Theme = "light" | "dark";
export type Device = "desktop" | "phone";

/** What the demo seed hands over: the ids the shots' URLs need, and the fixed "now". */
export interface DemoIds {
  /** The moment the sample content is dated from; the browser's clock is frozen there. */
  now: string;
  /** The library entry the watch page shows: chapters, subtitles and SponsorBlock segments. */
  watchEntryId: string;
  channelKey: string;
  /** One of the admin's own playlists. */
  playlistId: string;
  /** A pasted playlist link waiting for the admin to pick its videos. */
  requestId: string;
  /** A public link's code. */
  publicCode: string;
}

export interface Shot {
  /** The file name's stem, and how the docs refer to it. */
  id: string;
  /** The router path it visits (apps/web/src/router.tsx), checked by the manifest's test. */
  route: string;
  url: (ids: DemoIds) => string;
  devices: readonly Device[];
  /** False for a page anyone may open (a public link), taken without signing in. */
  signedIn: boolean;
  /** A selector that is on the page once it has what the shot is for. */
  ready?: string;
  /**
   * True for a page showing what the running server stamps itself (Admin › Health's heartbeats),
   * which the browser must see at the real time rather than the seed's frozen "now".
   */
  liveClock?: boolean;
  /**
   * True for a page that shows the mini player offering a video another of the person's devices
   * is playing (docs/library.md "Mini player"). Every other signed-in shot starts with nothing
   * playing, so what one shot played isn't offered in the next.
   */
  playingElsewhere?: boolean;
}

const desktop: readonly Device[] = ["desktop"];
const both: readonly Device[] = ["desktop", "phone"];

export const SHOTS: readonly Shot[] = [
  {
    id: "library",
    route: "/",
    url: () => "/",
    devices: both,
    signedIn: true,
    playingElsewhere: true,
  },
  {
    id: "watch",
    route: "/library/$entryId",
    url: (ids) => `/library/${ids.watchEntryId}`,
    devices: both,
    signedIn: true,
  },
  {
    id: "channels",
    route: "/library/channels",
    url: () => "/library/channels",
    devices: desktop,
    signedIn: true,
  },
  {
    id: "channel",
    route: "/library/channels/$channelKey",
    url: (ids) => `/library/channels/${encodeURIComponent(ids.channelKey)}`,
    devices: desktop,
    signedIn: true,
  },
  {
    id: "playlists",
    route: "/library/playlists",
    url: () => "/library/playlists",
    devices: desktop,
    signedIn: true,
  },
  {
    id: "playlist",
    route: "/library/playlists/$playlistId",
    url: (ids) => `/library/playlists/${ids.playlistId}`,
    devices: desktop,
    signedIn: true,
  },
  { id: "downloads", route: "/downloads", url: () => "/downloads", devices: both, signedIn: true },
  {
    id: "pick-videos",
    route: "/downloads",
    url: (ids) => `/downloads?request=${ids.requestId}`,
    devices: desktop,
    signedIn: true,
  },
  {
    id: "subscriptions",
    route: "/subscriptions",
    url: () => "/subscriptions",
    devices: desktop,
    signedIn: true,
  },
  { id: "shared", route: "/shared", url: () => "/shared", devices: desktop, signedIn: true },
  {
    id: "public-link",
    route: "/s/$code",
    url: (ids) => `/s/${ids.publicCode}`,
    devices: desktop,
    signedIn: false,
  },
  {
    id: "sponsorblock-settings",
    route: "/settings/sponsorblock",
    url: () => "/settings/sponsorblock",
    devices: desktop,
    signedIn: true,
  },
  {
    id: "health",
    route: "/admin/health",
    url: () => "/admin/health",
    devices: desktop,
    signedIn: true,
    liveClock: true,
  },
];

/** The file a variant is saved as, without its extension. */
export function fileStem(id: string, device: Device, theme: Theme): string {
  return device === "desktop" ? `${id}-${theme}` : `${id}-phone-${theme}`;
}
