import type { OpenAPIHono } from "@hono/zod-openapi";
import { Preferences } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { twitchAdsOf } from "./preferences.ts";

const logger = pino({ level: "silent" });
let t: TestDb;
let alice: SignedIn;
let bob: SignedIn;

beforeAll(async () => {
  t = await TestDb.create();
  alice = await signedIn(t.db, { username: "pfalice" });
  bob = await signedIn(t.db, { username: "pfbob" });
});
afterAll(async () => {
  await t.close();
});

const app = (s: SignedIn): OpenAPIHono =>
  asUser(createApp({ db: t.db, version: "t", logger }, { webDist: null }), s);

async function read(s: SignedIn): Promise<Preferences> {
  const res = await app(s).request("/api/me/preferences");
  expect(res.status).toBe(200);
  return Preferences.parse(await res.json());
}

/** The defaults' categories: those the default format profile used to skip. */
const D = ["interaction", "selfpromo", "sponsor"];
const SB_DEFAULT = { video: { show: D, skip: D }, audio: { show: D, skip: D } };
/** The SponsorBlock extension's own colors. */
const COLORS = {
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
  exclusive_access: "#008a5c",
};

/** Skipping Twitch's ads through TTV LOL PRO's two proxies. */
const TWITCH_DEFAULT = {
  skip: true,
  proxies: ["chromium.api.cdn-perfprod.com:2023", "firefox.api.cdn-perfprod.com:2023"],
};

const patch = (s: SignedIn, body: unknown) =>
  app(s).request("/api/me/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("a person's preferences", () => {
  it("start at the defaults", async () => {
    expect(await read(alice)).toEqual({
      sponsorBlock: SB_DEFAULT,
      sponsorBlockColors: COLORS,
      twitchAds: TWITCH_DEFAULT,
      miniPlayer: true,
    });
  });

  it("save what a patch changes, answer them all, and stay the person's own", async () => {
    const mine = { ...COLORS, sponsor: "#123456" };
    const res = await patch(alice, { sponsorBlockColors: mine });
    expect(res.status).toBe(200);
    expect(Preferences.parse(await res.json()).sponsorBlockColors).toEqual(mine);
    expect((await read(alice)).sponsorBlockColors).toEqual(mine);
    expect((await read(bob)).sponsorBlockColors).toEqual(COLORS);
    // An empty patch changes nothing.
    expect(Preferences.parse(await (await patch(alice, {})).json()).sponsorBlockColors).toEqual(
      mine,
    );
    await patch(alice, { sponsorBlockColors: COLORS });
    expect((await read(alice)).sponsorBlockColors).toEqual(COLORS);
  });

  it("refuse a value of the wrong kind (400)", async () => {
    expect((await patch(alice, { sponsorBlock: "all" })).status).toBe(400);
  });

  it("no longer take Hide playlist videos, which playlists now do one by one", async () => {
    const gina = await signedIn(t.db, { username: "pfgina" });
    const res = await patch(gina, { hidePlaylistVideos: true });
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("hidePlaylistVideos");
    const row = await t.db
      .selectFrom("user_preferences")
      .select("hide_playlist_videos")
      .where("user_id", "=", gina.userId)
      .executeTakeFirst();
    expect(row?.hide_playlist_videos ?? false).toBe(false);
  });
});

describe("a person's SponsorBlock choices (docs/automation.md#sponsorblock)", () => {
  it("are the defaults until they choose: sponsor, self-promotion and interaction, shown and skipped", async () => {
    expect((await read(bob)).sponsorBlock).toEqual(SB_DEFAULT);
  });

  it("patch alone, sorted and de-duplicated, keeping the colors", async () => {
    const carol = await signedIn(t.db, { username: "pfcarol" });
    const colors = { ...COLORS, intro: "#abcdef" };
    await patch(carol, { sponsorBlockColors: colors });
    const res = await patch(carol, {
      sponsorBlock: {
        video: { show: ["sponsor", "intro", "sponsor"], skip: [] },
        audio: { show: D, skip: ["sponsor"] },
      },
    });
    expect(res.status).toBe(200);
    const want = {
      sponsorBlock: {
        video: { show: ["intro", "sponsor"], skip: [] },
        audio: { show: D, skip: ["sponsor"] },
      },
      sponsorBlockColors: colors,
      twitchAds: TWITCH_DEFAULT,
      miniPlayer: true,
    };
    expect(Preferences.parse(await res.json())).toEqual(want);
    expect(await read(carol)).toEqual(want);
    // Changing the colors back leaves the SponsorBlock choices alone.
    await patch(carol, { sponsorBlockColors: COLORS });
    expect((await read(carol)).sponsorBlock).toEqual(want.sponsorBlock);
  });

  it("refuse a category SponsorBlock lacks (400)", async () => {
    const res = await patch(alice, {
      sponsorBlock: { video: { show: D, skip: ["poi_highlight"] }, audio: { show: D, skip: D } },
    });
    expect(res.status).toBe(400);
  });

  it("take hooks and greetings like any other category", async () => {
    const dave = await signedIn(t.db, { username: "pfdave" });
    const res = await patch(dave, {
      sponsorBlock: { video: { show: ["hook"], skip: ["hook"] }, audio: { show: D, skip: D } },
    });
    expect(res.status).toBe(200);
    expect((await read(dave)).sponsorBlock.video).toEqual({ show: ["hook"], skip: ["hook"] });
  });

  it("are held to the nine categories by the database too", async () => {
    await expect(
      sql`INSERT INTO user_preferences (user_id, sponsorblock_video_skip)
          VALUES (${bob.userId}, '{bogus}')`.execute(t.db),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("a person's SponsorBlock colors (docs/automation.md#sponsorblock)", () => {
  const stored = async (s: SignedIn) =>
    (
      await t.db
        .selectFrom("user_preferences")
        .select("sponsorblock_colors")
        .where("user_id", "=", s.userId)
        .executeTakeFirstOrThrow()
    ).sponsorblock_colors;

  it("are the SponsorBlock extension's until they choose", async () => {
    expect((await read(bob)).sponsorBlockColors).toEqual(COLORS);
  });

  it("patch alone, lower-cased, keeping only the changed ones, and reset to SponsorBlock's", async () => {
    const erin = await signedIn(t.db, { username: "pferin" });
    const choice = { video: { show: ["intro"], skip: [] }, audio: SB_DEFAULT.audio };
    await patch(erin, { sponsorBlock: choice });
    const res = await patch(erin, {
      sponsorBlockColors: { ...COLORS, sponsor: "#FF0000", poi_highlight: "#00Aa00" },
    });
    expect(res.status).toBe(200);
    const want = { ...COLORS, sponsor: "#ff0000", poi_highlight: "#00aa00" };
    expect(Preferences.parse(await res.json()).sponsorBlockColors).toEqual(want);
    expect(await read(erin)).toMatchObject({ sponsorBlock: choice, sponsorBlockColors: want });
    expect(await stored(erin)).toEqual({ sponsor: "#ff0000", poi_highlight: "#00aa00" });
    // Back to SponsorBlock's: nothing left to keep.
    await patch(erin, { sponsorBlockColors: COLORS });
    expect(await stored(erin)).toEqual({});
    expect((await read(erin)).sponsorBlockColors).toEqual(COLORS);
  });

  it("refuse a color that isn't #rrggbb, and a missing one (400)", async () => {
    for (const bad of ["red", "#ff00", "#gg0000", "ff0000"]) {
      expect((await patch(alice, { sponsorBlockColors: { ...COLORS, sponsor: bad } })).status).toBe(
        400,
      );
    }
    const { hook: _hook, ...missing } = COLORS;
    expect((await patch(alice, { sponsorBlockColors: missing })).status).toBe(400);
  });

  it("keep the Exclusive Access label's color once changed, and read a page's patch without it as the extension's", async () => {
    const gus = await signedIn(t.db, { username: "pfgus" });
    await patch(gus, { sponsorBlockColors: { ...COLORS, exclusive_access: "#ABCDEF" } });
    expect(await stored(gus)).toEqual({ exclusive_access: "#abcdef" });
    expect((await read(gus)).sponsorBlockColors.exclusive_access).toBe("#abcdef");
    // A page of the release before knows no such color: its patch still saves.
    const { exclusive_access: _ea, ...older } = COLORS;
    const res = await patch(gus, { sponsorBlockColors: { ...older, sponsor: "#010203" } });
    expect(res.status).toBe(200);
    expect(await stored(gus)).toEqual({ sponsor: "#010203" });
  });

  it("read a stored color they can't use as SponsorBlock's", async () => {
    const frank = await signedIn(t.db, { username: "pffrank" });
    await t.db
      .insertInto("user_preferences")
      .values({
        user_id: frank.userId,
        sponsorblock_colors: JSON.stringify({
          sponsor: "nope",
          intro: "#123456",
          bogus: "#000000",
        }),
      })
      .execute();
    expect((await read(frank)).sponsorBlockColors).toEqual({ ...COLORS, intro: "#123456" });
  });
});

describe('a person\'s Twitch ads setting (docs/streams.md "Twitch ads")', () => {
  it("skips through TTV LOL PRO's proxies until they choose", async () => {
    const hana = await signedIn(t.db, { username: "pfhana" });
    expect((await read(hana)).twitchAds).toEqual(TWITCH_DEFAULT);
    expect(await twitchAdsOf(t.db, hana.userId)).toEqual(TWITCH_DEFAULT);
  });

  it("patches alone, normalized, keeping the rest, and stays the person's own", async () => {
    const ivy = await signedIn(t.db, { username: "pfivy" });
    const mine = { skip: true, proxies: ["mine.example:8080", "theirs.example:3128"] };
    const res = await patch(ivy, {
      twitchAds: { skip: true, proxies: [" Mine.example:8080", "theirs.example:3128"] },
    });
    expect(res.status).toBe(200);
    expect(Preferences.parse(await res.json())).toEqual({
      sponsorBlock: SB_DEFAULT,
      sponsorBlockColors: COLORS,
      twitchAds: mine,
      miniPlayer: true,
    });
    expect(await twitchAdsOf(t.db, ivy.userId)).toEqual(mine);
    expect((await read(bob)).twitchAds).toEqual(TWITCH_DEFAULT);
    await patch(ivy, { twitchAds: { skip: false, proxies: [] } });
    expect(await twitchAdsOf(t.db, ivy.userId)).toEqual({ skip: false, proxies: [] });
  });

  it("keeps the defaults as the defaults, so a later default reaches them", async () => {
    const jo = await signedIn(t.db, { username: "pfjo" });
    await patch(jo, { twitchAds: { skip: false, proxies: ["mine.example:8080"] } });
    await patch(jo, { twitchAds: TWITCH_DEFAULT });
    const row = await t.db
      .selectFrom("user_preferences")
      .select(["twitch_ads_skip", "twitch_ads_proxies"])
      .where("user_id", "=", jo.userId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ twitch_ads_skip: null, twitch_ads_proxies: null });
  });

  it("refuses a proxy that isn't host:port, and skipping through none (400)", async () => {
    expect(
      (await patch(alice, { twitchAds: { skip: true, proxies: ["http://p.example:1"] } })).status,
    ).toBe(400);
    expect((await patch(alice, { twitchAds: { skip: true, proxies: [] } })).status).toBe(400);
  });

  it("reads a stored proxy it can't use as gone", async () => {
    const kim = await signedIn(t.db, { username: "pfkim" });
    await t.db
      .insertInto("user_preferences")
      .values({
        user_id: kim.userId,
        twitch_ads_skip: true,
        twitch_ads_proxies: ["ok.example:1", "not a proxy"],
      })
      .execute();
    expect(await twitchAdsOf(t.db, kim.userId)).toEqual({ skip: true, proxies: ["ok.example:1"] });
  });
});

describe('a person\'s mini player (docs/library.md "Mini player")', () => {
  it("is on until they turn it off, and changing anything else leaves it off", async () => {
    const dora = await signedIn(t.db, { username: "pfdora" });
    expect((await read(dora)).miniPlayer).toBe(true);
    await patch(dora, { miniPlayer: false });
    await patch(dora, { sponsorBlockColors: COLORS });
    expect((await read(dora)).miniPlayer).toBe(false);
    await patch(dora, { miniPlayer: true });
    expect((await read(dora)).miniPlayer).toBe(true);
  });
});
