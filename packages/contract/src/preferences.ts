import { z } from "@hono/zod-openapi";
import { SPONSORBLOCK_CATEGORIES, SponsorBlockCategory } from "./downloads.ts";

/** Categories, each once and in a stable order, so a saved choice reads back as it was given. */
const Categories = z
  .array(SponsorBlockCategory)
  .max(SPONSORBLOCK_CATEGORIES.length * 2)
  .transform((cs) => [...new Set(cs)].sort());

/**
 * One SponsorBlock choice (docs/automation.md#sponsorblock): the categories whose segments the
 * player draws on the timeline (`show`) and those it jumps over (`skip`). Either may hold a
 * category without the other.
 */
export const SponsorBlockChoice = z
  .object({ show: Categories, skip: Categories })
  .openapi("SponsorBlockChoice");
export type SponsorBlockChoice = z.output<typeof SponsorBlockChoice>;

/** Settings › SponsorBlock: one choice for videos, one for audio files. */
export const SponsorBlockSettings = z
  .object({ video: SponsorBlockChoice, audio: SponsorBlockChoice })
  .openapi("SponsorBlockSettings");
export type SponsorBlockSettings = z.output<typeof SponsorBlockSettings>;

/** `value`, frozen all the way down: a shared default nobody may change in place. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) frozen(v);
    Object.freeze(value);
  }
  return value;
}

const USUAL: SponsorBlockCategory[] = ["interaction", "selfpromo", "sponsor"];

/** What someone who never chose gets: sponsors, self-promotion and interaction reminders, shown and skipped. */
export const DEFAULT_SPONSORBLOCK: SponsorBlockSettings = frozen({
  video: { show: USUAL, skip: USUAL },
  audio: { show: USUAL, skip: USUAL },
});

/**
 * What a color is chosen for: each segment category, the highlight (`poi_highlight`), and the
 * whole-video label that is no segment category (`exclusive_access`).
 */
export const SPONSORBLOCK_COLOR_KEYS = [
  ...SPONSORBLOCK_CATEGORIES,
  "poi_highlight",
  "exclusive_access",
] as const;
export type SponsorBlockColorKey = (typeof SPONSORBLOCK_COLOR_KEYS)[number];

/** A color as `#rrggbb`, kept lower-case. */
const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "a color is #rrggbb")
  .transform((c) => c.toLowerCase())
  .openapi({ example: "#00d400" });

/** The extension's Exclusive Access color, which colors from before it had one read as. */
const EXCLUSIVE_ACCESS_COLOR = "#008a5c";

/**
 * The colors a person's player draws SponsorBlock's segments and highlight in on the timeline
 * (Settings › SponsorBlock), one per category and one for the highlight, videos and audio alike,
 * and the whole-video labels' badges (a category's own color, Exclusive Access's apart).
 */

export const SponsorBlockColors = z
  .object({
    ...(Object.fromEntries(SPONSORBLOCK_COLOR_KEYS.map((k) => [k, HexColor])) as Record<
      Exclude<SponsorBlockColorKey, "exclusive_access">,
      typeof HexColor
    >),
    // A page or a replica of the release before sends none.
    exclusive_access: HexColor.default(EXCLUSIVE_ACCESS_COLOR),
  })
  .openapi("SponsorBlockColors");
export type SponsorBlockColors = z.output<typeof SponsorBlockColors>;

/** The SponsorBlock browser extension's own colors, which a person starts with. */
export const DEFAULT_SPONSORBLOCK_COLORS: SponsorBlockColors = frozen({
  sponsor: "#00d400",
  intro: "#00ffff",
  outro: "#0202ed",
  selfpromo: "#ffff00",
  preview: "#008fd6",
  hook: "#395699",
  filler: "#7300ff",
  interaction: "#cc00ff",
  music_offtopic: "#ff9900",
  poi_highlight: "#ff1684",
  exclusive_access: EXCLUSIVE_ACCESS_COLOR,
});

/**
 * A proxy server as `host:port` (Settings › Twitch ads): a host name or IPv4 address and a port,
 * kept lower-case. An HTTP proxy that tunnels HTTPS (CONNECT), as TTV LOL PRO's are.
 */
export const ProxyServer = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/, "a proxy server is host:port")
  .refine((s) => {
    const port = Number(s.slice(s.lastIndexOf(":") + 1));
    return port >= 1 && port <= 65535;
  }, "a port is 1 to 65535")
  .openapi({ example: "chromium.api.cdn-perfprod.com:2023" });

/** The most proxy servers a person lists. */
export const MAX_PROXY_SERVERS = 10;

/**
 * Settings › Twitch ads (docs/streams.md "Twitch ads"): whether a person's Twitch live streams skip
 * Twitch's ads, their playlists fetched through these proxy servers (in ad-free countries) and
 * swapped to a clean session when an ad break starts. Each proxy once, in the order given; skipping
 * needs one.
 */
export const TwitchAdsSettings = z
  .object({
    skip: z.boolean(),
    proxies: z
      .array(ProxyServer)
      .max(MAX_PROXY_SERVERS)
      .transform((ps) => [...new Set(ps)]),
  })
  .refine((s) => !s.skip || s.proxies.length > 0, {
    message: "add a proxy server, or turn skipping off",
    path: ["proxies"],
  })
  .openapi("TwitchAdsSettings");
export type TwitchAdsSettings = z.output<typeof TwitchAdsSettings>;

/** What someone who never chose gets: skipping, through TTV LOL PRO's Chromium and Firefox proxies. */
export const DEFAULT_TWITCH_ADS: TwitchAdsSettings = frozen({
  skip: true,
  proxies: ["chromium.api.cdn-perfprod.com:2023", "firefox.api.cdn-perfprod.com:2023"],
});

/**
 * How a person likes the app, kept on their account so it follows them to every device
 * (`GET /api/me/preferences`); a person who never chose has the defaults.
 */
export const Preferences = z
  .object({
    /** Which SponsorBlock segments their player shows and skips. */
    sponsorBlock: SponsorBlockSettings,
    /** The colors their player draws SponsorBlock's segments and highlight in. */
    sponsorBlockColors: SponsorBlockColors,
    /** Whether their Twitch live streams skip ads, and through which proxy servers. */
    twitchAds: TwitchAdsSettings,
    /**
     * Whether playback goes on in the mini player off its page, and on their other devices
     * (docs/library.md "Mini player"). True from a replica that doesn't say.
     */
    miniPlayer: z.boolean().default(true),
  })
  .openapi("Preferences");
export type Preferences = z.output<typeof Preferences>;

/** What a `PATCH /api/me/preferences` changes: only the fields it names. */
export const PreferencesPatch = Preferences.extend({
  // Without its default, which a patch of anything else would save.
  miniPlayer: z.boolean(),
})
  .partial()
  .openapi("PreferencesPatch");
export type PreferencesPatch = z.output<typeof PreferencesPatch>;
