import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
  Preferences,
  PreferencesPatch,
  ProxyServer,
  SPONSORBLOCK_COLOR_KEYS,
  SponsorBlockCategory,
  SponsorBlockColors,
  type SponsorBlockSettings,
  type TwitchAdsSettings,
} from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { currentPrincipal } from "../api/principal.ts";
import { forgetPlaying } from "../nowPlaying/playing.ts";

const SPONSORBLOCK_COLUMNS = [
  "sponsorblock_video_show",
  "sponsorblock_video_skip",
  "sponsorblock_audio_show",
  "sponsorblock_audio_skip",
] as const;

type SponsorBlockRow = Record<(typeof SPONSORBLOCK_COLUMNS)[number], string[]>;

const known = (cs: readonly string[]): SponsorBlockCategory[] =>
  cs.filter((c): c is SponsorBlockCategory => SponsorBlockCategory.safeParse(c).success).sort();

function sponsorBlockFrom(row: SponsorBlockRow | undefined): SponsorBlockSettings {
  if (row === undefined) return DEFAULT_SPONSORBLOCK;
  return {
    video: { show: known(row.sponsorblock_video_show), skip: known(row.sponsorblock_video_skip) },
    audio: { show: known(row.sponsorblock_audio_show), skip: known(row.sponsorblock_audio_skip) },
  };
}

/**
 * The colors a person keeps: SponsorBlock's, with each stored one that is still a color for a
 * key the app knows in its place.
 */
function colorsFrom(stored: unknown): SponsorBlockColors {
  const kept: Record<string, unknown> =
    typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const colors = { ...DEFAULT_SPONSORBLOCK_COLORS };
  for (const key of SPONSORBLOCK_COLOR_KEYS) {
    const one = SponsorBlockColors.shape[key].safeParse(kept[key]);
    if (one.success) colors[key] = one.data;
  }
  return colors;
}

/** The colors that differ from SponsorBlock's, as stored: SponsorBlock's own keep nothing. */
function changedColors(colors: SponsorBlockColors): Partial<SponsorBlockColors> {
  return Object.fromEntries(
    SPONSORBLOCK_COLOR_KEYS.filter((k) => colors[k] !== DEFAULT_SPONSORBLOCK_COLORS[k]).map((k) => [
      k,
      colors[k],
    ]),
  );
}

type TwitchAdsRow = { twitch_ads_skip: boolean | null; twitch_ads_proxies: string[] | null };

/**
 * A person's Twitch ads choice from its columns: null (or no row) is the default, and a stored
 * proxy that no longer reads as one is gone.
 */
function twitchAdsFrom(row: TwitchAdsRow | undefined): TwitchAdsSettings {
  const proxies =
    row?.twitch_ads_proxies?.flatMap((p) => {
      const one = ProxyServer.safeParse(p);
      return one.success ? [one.data] : [];
    }) ?? DEFAULT_TWITCH_ADS.proxies;
  return { skip: row?.twitch_ads_skip ?? DEFAULT_TWITCH_ADS.skip, proxies: [...proxies] };
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** A Twitch ads choice as stored: each part that is the default stays null, so a later default reaches it. */
function twitchAdsColumns(t: TwitchAdsSettings): TwitchAdsRow {
  return {
    twitch_ads_skip: t.skip === DEFAULT_TWITCH_ADS.skip ? null : t.skip,
    twitch_ads_proxies: sameList(t.proxies, DEFAULT_TWITCH_ADS.proxies) ? null : t.proxies,
  };
}

/** A person's preferences (docs/automation.md#sponsorblock); no row means the defaults. */
export async function getPreferences(db: Kysely<Database>, userId: string): Promise<Preferences> {
  const row = await db
    .selectFrom("user_preferences")
    .select([
      "sponsorblock_colors",
      "twitch_ads_skip",
      "twitch_ads_proxies",
      "mini_player",
      ...SPONSORBLOCK_COLUMNS,
    ])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return {
    sponsorBlock: sponsorBlockFrom(row),
    sponsorBlockColors: colorsFrom(row?.sponsorblock_colors),
    twitchAds: twitchAdsFrom(row),
    miniPlayer: row?.mini_player ?? true,
  };
}

/**
 * Whether a person's Twitch live streams skip ads, and through which proxy servers (docs/streams.md
 * "Twitch ads"), for the streams they start or join; no row means the defaults.
 */
export async function twitchAdsOf(
  db: Kysely<Database>,
  userId: string,
): Promise<TwitchAdsSettings> {
  const row = await db
    .selectFrom("user_preferences")
    .select(["twitch_ads_skip", "twitch_ads_proxies"])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return twitchAdsFrom(row);
}

/**
 * A person's SponsorBlock choices alone (docs/automation.md#sponsorblock), for the routes that hand
 * out segments; no row means the defaults.
 */
export async function sponsorBlockOf(
  db: Kysely<Database>,
  userId: string,
): Promise<SponsorBlockSettings> {
  const row = await db
    .selectFrom("user_preferences")
    .select(SPONSORBLOCK_COLUMNS)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return sponsorBlockFrom(row);
}

/** Saves what `patch` names, leaving the rest as they were; answers them all. */
export async function updatePreferences(
  db: Kysely<Database>,
  userId: string,
  patch: PreferencesPatch,
): Promise<Preferences> {
  const sb = patch.sponsorBlock;
  const colors = patch.sponsorBlockColors;
  const columns = {
    ...(sb === undefined
      ? {}
      : {
          sponsorblock_video_show: sb.video.show,
          sponsorblock_video_skip: sb.video.skip,
          sponsorblock_audio_show: sb.audio.show,
          sponsorblock_audio_skip: sb.audio.skip,
        }),
    ...(colors === undefined ? {} : { sponsorblock_colors: JSON.stringify(changedColors(colors)) }),
    ...(patch.twitchAds === undefined ? {} : twitchAdsColumns(patch.twitchAds)),
    // On is the default, kept as null.
    ...(patch.miniPlayer === undefined ? {} : { mini_player: patch.miniPlayer ? null : false }),
  };
  if (Object.keys(columns).length > 0) {
    await db
      .insertInto("user_preferences")
      .values({ user_id: userId, ...columns })
      .onConflict((oc) => oc.column("user_id").doUpdateSet(columns))
      .execute();
  }
  // Off: the person's other devices offer nothing to go on with, then or once it is on again.
  if (patch.miniPlayer === false) await forgetPlaying(db, userId);
  return getPreferences(db, userId);
}

const answer = {
  description: "The caller's preferences, every one",
  content: { "application/json": { schema: Preferences } },
};

const getRoute = createRoute({
  method: "get",
  path: "/api/me/preferences",
  tags: ["library"],
  summary: "How the caller likes the app (the defaults until they choose)",
  responses: { 200: answer },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/me/preferences",
  tags: ["library"],
  summary: "Change some of the caller's preferences; the others stay",
  request: {
    body: { required: true, content: { "application/json": { schema: PreferencesPatch } } },
  },
  responses: { 200: answer },
});

/** `GET`/`PATCH /api/me/preferences`. */
export function registerPreferenceRoutes(app: OpenAPIHono, db: Kysely<Database>): void {
  app.openapi(getRoute, async (c) =>
    c.json(await getPreferences(db, currentPrincipal(c).userId), 200),
  );
  app.openapi(patchRoute, async (c) =>
    c.json(await updatePreferences(db, currentPrincipal(c).userId, c.req.valid("json")), 200),
  );
}
