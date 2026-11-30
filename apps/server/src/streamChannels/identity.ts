import type { ProbeResult } from "@uroboros/ytdlp";

/**
 * Who a live channel is (docs/streams.md#channels): read from a link, without yt-dlp, or from
 * yt-dlp's answer about one of its streams, which knows a YouTube channel's lasting id where a
 * link may only give a handle, and a YouTube broadcast's channel at all.
 */

/** A live channel found for a link: who it is on its site, and the link that plays it live. */
export interface FoundChannel {
  /**
   * `twitch:<login>`, `youtube:<channel id>` (or `youtube:@<handle>`, `youtube:c/<name>`,
   * `youtube:user/<name>` until a check learns the id), `kick:<slug>`, or `url:<host and path>`.
   * Lowercase, but for a YouTube channel id.
   */
  key: string;
  /** Its other keys: a YouTube channel's `@handle` beside its id. */
  aliases: string[];
  /** `twitch`, `youtube`, `kick`, or another site's host. */
  site: string;
  /** What the site calls it: what the person may change as they save it. */
  name: string;
  liveUrl: string;
}

const NAME_MAX = 200;

/** Twitch's own pages, not channels. */
const TWITCH_PAGES = new Set([
  "videos",
  "directory",
  "search",
  "settings",
  "subscriptions",
  "inventory",
  "wallet",
  "drops",
  "downloads",
  "turbo",
  "prime",
  "p",
  "u",
  "jobs",
  "login",
  "signup",
  "friends",
  "messages",
]);
/** Kick's own pages, not channels. */
const KICK_PAGES = new Set([
  "video",
  "videos",
  "categories",
  "category",
  "browse",
  "following",
  "search",
  "clips",
  "dashboard",
]);
const LOGIN = /^[a-z0-9_]{2,25}$/i;
const SLUG = /^[a-z0-9_-]{2,40}$/i;
const UC_ID = /^UC[\w-]{22}$/;

const host = (u: URL) => u.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
const nameOf = (s: string) => s.slice(0, NAME_MAX);

function twitch(login: string, name?: string | null): FoundChannel {
  const id = login.toLowerCase();
  return {
    key: `twitch:${id}`,
    aliases: [],
    site: "twitch",
    name: nameOf(name ?? login),
    liveUrl: `https://www.twitch.tv/${id}`,
  };
}

function kick(slug: string, name?: string | null): FoundChannel {
  const id = slug.toLowerCase();
  return {
    key: `kick:${id}`,
    aliases: [],
    site: "kick",
    name: nameOf(name ?? slug),
    liveUrl: `https://kick.com/${id}`,
  };
}

/** A YouTube channel by the path that names it (`@handle`, `channel/<id>`, `c/<name>`, `user/<name>`). */
function youtube(path: string, name: string, aliases: string[] = []): FoundChannel {
  const key = path.startsWith("channel/") ? path.slice("channel/".length) : path.toLowerCase();
  return {
    key: `youtube:${key}`,
    aliases,
    site: "youtube",
    name: nameOf(name),
    liveUrl: `https://www.youtube.com/${path}/live`,
  };
}

/** A YouTube link's channel path, when it is a channel's page. */
function youtubePath(parts: string[]): string | null {
  const [first = "", second = ""] = parts;
  if (first.startsWith("@") && first.length > 1) return first;
  if (first === "channel" && UC_ID.test(second)) return `channel/${second}`;
  if ((first === "c" || first === "user") && second !== "") return `${first}/${second}`;
  return null;
}

/**
 * The channel a link names, without asking the site: a Twitch or Kick channel, or a YouTube
 * channel's page. `page` says whether the link is the channel's own page (to be played as its
 * live link) rather than one of its videos (a Kick VOD). Null for anything else.
 */
export function channelFromUrl(url: string): { channel: FoundChannel; page: boolean } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const parts = u.pathname.split("/").filter((p) => p !== "");
  const [first = ""] = parts;
  switch (host(u)) {
    case "twitch.tv":
      if (!LOGIN.test(first) || TWITCH_PAGES.has(first.toLowerCase())) return null;
      // `<login>/clip/<id>` is a clip; `<login>/videos`, `about` and `schedule` are its pages.
      return { channel: twitch(first), page: parts[1] !== "clip" };
    case "kick.com":
      if (!SLUG.test(first) || KICK_PAGES.has(first.toLowerCase())) return null;
      // `<slug>/videos/<id>` is a VOD of the channel's.
      return { channel: kick(first), page: parts.length <= 2 };
    case "youtube.com": {
      const path = youtubePath(parts);
      if (path === null) return null;
      return { channel: youtube(path, path.split("/").at(-1) ?? path), page: true };
    }
    default:
      return null;
  }
}

/**
 * The link to ask yt-dlp about: a channel's page becomes its live link (a YouTube channel's
 * `/live`, a Twitch channel's own page), so a pasted channel says whether it is live rather than
 * being a list of videos.
 */
export function probeTarget(url: string): string {
  const found = channelFromUrl(url);
  return found?.page === true ? found.channel.liveUrl : url;
}

type Answer = Pick<
  Extract<ProbeResult, { kind: "video" }>,
  "extractor" | "uploader" | "uploaderId" | "channel" | "channelId" | "url"
>;

const twitchOf = (info: Answer, fromLink: FoundChannel | null): FoundChannel | null =>
  info.uploaderId !== null && LOGIN.test(info.uploaderId)
    ? twitch(info.uploaderId, info.uploader)
    : fromLink;

function youtubeOf(info: Answer, fromLink: FoundChannel | null): FoundChannel | null {
  const name = info.channel ?? info.uploader;
  if (info.channelId !== null && UC_ID.test(info.channelId)) {
    const handle = info.uploaderId?.startsWith("@") === true ? info.uploaderId : null;
    const aliases = handle === null ? [] : [`youtube:${handle.toLowerCase()}`];
    return youtube(`channel/${info.channelId}`, name ?? info.channelId, aliases);
  }
  if (fromLink === null || name === null) return fromLink;
  return { ...fromLink, name: nameOf(name) };
}

const kickOf = (info: Answer, fromLink: FoundChannel | null): FoundChannel | null =>
  fromLink === null
    ? null
    : { ...fromLink, name: nameOf(info.uploader ?? info.channel ?? fromLink.name) };

/** How each site with live channels names one, by yt-dlp's extractor. */
const SITES: [prefix: string, of: typeof twitchOf][] = [
  ["twitch", twitchOf],
  ["youtube", youtubeOf],
  ["kick", kickOf],
];

/**
 * The channel a stream or video belongs to, from yt-dlp's answer about `url`: Twitch by its login,
 * YouTube by its channel id (its `@handle` kept as another key), Kick by the slug in its link.
 * Null for other sites, whose channels aren't known to play live at one link.
 */
export function channelOf(info: Answer, url: string): FoundChannel | null {
  const extractor = (info.extractor ?? "").toLowerCase();
  const site = SITES.find(([prefix]) => extractor.startsWith(prefix));
  if (site === undefined) return null;
  const fromLink = (channelFromUrl(info.url ?? url) ?? channelFromUrl(url))?.channel ?? null;
  return site[1](info, fromLink);
}

/**
 * A channel on another site, which yt-dlp answered live, scheduled or offline at this very link:
 * the link itself plays it while it is live.
 */
export function linkChannel(url: string, name: string | null): FoundChannel | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const at = host(u);
  const path = u.pathname.replace(/\/+$/, "");
  return {
    key: `url:${at}${path}`.toLowerCase(),
    aliases: [],
    site: at,
    name: nameOf(name ?? `${at}${path}`),
    liveUrl: url,
  };
}

/** Every key the channel goes by. */
export const keysOf = (c: Pick<FoundChannel, "key" | "aliases">): string[] => [c.key, ...c.aliases];
