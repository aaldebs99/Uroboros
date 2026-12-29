import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamView } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { testBus } from "../../test/bus.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { eventually } from "../../test/eventually.ts";
import { liveJobs } from "../../test/jobs.ts";
import { linkView, seedStream, type SeedPart } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore, type MediaStore } from "../storage/index.ts";

/** The stream routes (docs/streams.md). */

const logger = pino({ level: "silent" });
let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let store: MediaStore;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-streams-")),
  });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const app = (s: SignedIn): OpenAPIHono =>
  asUser(
    createApp({ db: t.db, version: "t", logger, store, downloads: h.ctx }, { webDist: null }),
    s,
  );
const user = () => signedIn(t.db, { username: `st${String(++n)}` });
const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

async function start(s: SignedIn, url = "https://www.twitch.tv/somebody"): Promise<StreamView> {
  const res = await send(s, "POST", "/api/streams", { url });
  expect(res.status).toBe(201);
  return StreamView.parse(await res.json());
}

/** A view of `s`'s linked to a stream seeded with `o`. */
async function watching(s: SignedIn, o: Parameters<typeof seedStream>[2]) {
  const view = await start(s);
  const streamId = await seedStream(t.db, store, o);
  await linkView(t.db, view.id, streamId);
  return { viewId: view.id, streamId };
}

const parts = (count: number, period = 0, from = 0): SeedPart[] =>
  Array.from({ length: count }, (_, i) => ({
    n: from + i,
    period,
    startS: (from + i) * 6,
    durationS: 6,
  }));

const lines = async (res: Response) => (await res.text()).split("\n");

describe("starting a stream", () => {
  it("makes a probing view of the link and queues its probe", async () => {
    const me = await user();
    const view = await start(me, "https://www.youtube.com/watch?v=live1");
    expect(view).toMatchObject({
      url: "https://www.youtube.com/watch?v=live1",
      quality: "best",
      state: "probing",
      mode: null,
      masterUrl: null,
      video: null,
      error: null,
    });
    const probes = await liveJobs(t.db, "probe");
    expect(probes).toContainEqual(
      expect.objectContaining({ name: "stream", data: { viewId: view.id, videoCodecs: [] } }),
    );
  });

  it("hands its probe the video codecs the browser said it decodes", async () => {
    const me = await user();
    const res = await send(me, "POST", "/api/streams", {
      url: "https://www.youtube.com/watch?v=film4k",
      videoCodecs: ["av1", "vp9"],
    });
    const view = StreamView.parse(await res.json());
    expect(await liveJobs(t.db, "probe")).toContainEqual(
      expect.objectContaining({ data: { viewId: view.id, videoCodecs: ["av1", "vp9"] } }),
    );
  });

  it("hands its probe where to start, for one its person goes on with", async () => {
    const me = await user();
    const url = "https://www.youtube.com/watch?v=goneon";
    const view = StreamView.parse(
      await (await send(me, "POST", "/api/streams", { url, from: 95.5 })).json(),
    );
    expect(await liveJobs(t.db, "probe")).toContainEqual(
      expect.objectContaining({ data: { viewId: view.id, videoCodecs: [], from: 95.5 } }),
    );
    expect((await send(me, "POST", "/api/streams", { url, from: -1 })).status).toBe(400);
  });

  it("refuses a link that isn't http(s) (400)", async () => {
    expect(
      (await send(await user(), "POST", "/api/streams", { url: "ftp://x.example/v" })).status,
    ).toBe(400);
  });
});

describe("following a stream", () => {
  it("answers only its owner (404 for anyone else)", async () => {
    const view = await start(await user());
    expect((await send(await user(), "GET", `/api/streams/${view.id}`)).status).toBe(404);
  });

  it("says whether its person's download of the live broadcast is under way", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const vod = async () =>
      StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json()).vod;
    expect(await vod()).toBeNull();
    // Download VOD: the stream's own link, pasted to download.
    expect(
      (await send(me, "POST", "/api/downloads", { url: "https://www.twitch.tv/somebody" })).status,
    ).toBe(202);
    expect(await vod()).toBe("downloading");
  });

  it("keeps a view watched while asked about, and lets it go a few seconds after leaving", async () => {
    const me = await user();
    const view = await start(me);
    const until = async () =>
      Number(
        (
          await t.db
            .selectFrom("stream_view_live")
            .select(sql<string>`extract(epoch from alive_until - now())`.as("left"))
            .where("view_id", "=", view.id)
            .executeTakeFirstOrThrow()
        ).left,
      );
    await t.db.updateTable("stream_view_live").set({ alive_until: new Date() }).execute();
    expect((await send(me, "GET", `/api/streams/${view.id}`)).status).toBe(200);
    expect(await until()).toBeGreaterThan(100);
    expect((await send(me, "DELETE", `/api/streams/${view.id}`)).status).toBe(204);
    expect(await until()).toBeLessThanOrEqual(15);
  });

  it("shows a linked live stream's state, what is pulled, viewers and its playlist", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const view = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(view).toMatchObject({
      state: "running",
      mode: "live",
      pulled: { startS: 0, endS: 18 },
      viewers: 1,
      period: null,
      masterUrl: `/api/streams/${viewId}/master.m3u8`,
      video: { codec: "h264", height: 720 },
    });
  });

  it("says its stream's video codec, which another browser may not decode", async () => {
    const me = await user();
    const plan = {
      hasVideo: true,
      copyAudio: true,
      codecs: ["av01.0.13M.08.0.110.01.01.01.0", "mp4a.40.2"],
      width: 3840,
      height: 2160,
      bandwidth: 9_000_000,
    };
    const { viewId } = await watching(me, { mode: "on_demand", plan });
    const view = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(view.video).toEqual({ codec: "av1", height: 2160 });
    const audio = await watching(me, {
      mode: "on_demand",
      plan: { ...plan, hasVideo: false, codecs: ["mp4a.40.2"], width: null, height: null },
    });
    const heard = await send(me, "GET", `/api/streams/${audio.viewId}`);
    expect(StreamView.parse(await heard.json()).video).toBeNull();
  });
});

describe("a stream's playlists and parts", () => {
  it("lists a live replay window, leaving out dropped parts, then ends it with the broadcast", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: [{ ...parts(1)[0], evicted: true } as SeedPart, ...parts(3, 0, 1)],
    });
    const master = await lines(await send(me, "GET", `/api/streams/${viewId}/master.m3u8`));
    expect(master).toContain(
      '#EXT-X-STREAM-INF:BANDWIDTH=3500000,CODECS="avc1.4D401F,mp4a.40.2",RESOLUTION=1280x720',
    );
    const media = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(media).toContain("#EXT-X-MEDIA-SEQUENCE:1");
    expect(media).toContain('#EXT-X-MAP:URI="init-0.mp4"');
    expect(media.filter((l) => l.startsWith("seg-"))).toEqual([
      "seg-1.m4s",
      "seg-2.m4s",
      "seg-3.m4s",
    ]);
    expect(media).not.toContain("#EXT-X-ENDLIST");
    await t.db.updateTable("streams").set({ state: "ended" }).where("id", "=", streamId).execute();
    expect(await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`))).toContain(
      "#EXT-X-ENDLIST",
    );
  });

  it("lists a live window from its newest init when a restart's init changed", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, startS: 12, firstN: 2, initPeriod: 0 },
        { period: 2, startS: 24, firstN: 4 },
      ],
      parts: [...parts(2, 0), ...parts(2, 1, 2), ...parts(2, 2, 4)],
    });
    const media = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(media).toContain('#EXT-X-MAP:URI="init-2.mp4"');
    expect(media.filter((l) => l.startsWith("seg-"))).toEqual(["seg-4.m4s", "seg-5.m4s"]);
  });

  it("lists a video on demand's current period as an EVENT", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "on_demand",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, kind: "jump", startS: 1798, firstN: 3 },
      ],
      parts: [...parts(3, 0), { n: 3, period: 1, startS: 1798, durationS: 6 }],
    });
    const media = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(media).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
    expect(media).toContain('#EXT-X-MAP:URI="init-1.mp4"');
    expect(media.filter((l) => l.startsWith("seg-"))).toEqual(["seg-3.m4s"]);
    const view = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(view).toMatchObject({
      period: { n: 1, startS: 1798 },
      pulled: { startS: 1798, endS: 1804 },
    });
    // Sums of seconds come out to the microsecond, without float noise.
    await t.db
      .updateTable("stream_segments")
      .set({ start_s: 0.1, duration_s: 0.2 })
      .where("stream_id", "=", streamId)
      .where("n", "=", 3)
      .execute();
    const noisy = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(noisy.pulled).toEqual({ startS: 0.1, endS: 0.3 });
  });

  it("plays a jump's period from the spot asked for, not the keyframe before it", async () => {
    // Its audio starts there: only its video goes back to the keyframe.
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "on_demand",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, kind: "jump", startS: 1797.73, firstN: 3, wantedS: 1800 },
      ],
      parts: [...parts(3, 0), { n: 3, period: 1, startS: 1797.73, durationS: 5.5 }],
    });
    const view = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(view.period).toEqual({ n: 1, startS: 1797.73, fromS: 1800 });
    expect(view.pulled).toEqual({ startS: 1800, endS: 1803.23 });
    const media = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(media).toContain("#EXT-X-START:TIME-OFFSET=2.270000,PRECISE=YES");
  });

  it("keeps a video on demand's old period playing until its jump's first part is stored", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "on_demand",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, kind: "jump", startS: 1798, firstN: 3, wantedS: 1800 },
      ],
      parts: parts(3, 0),
    });
    const media = await send(me, "GET", `/api/streams/${viewId}/index.m3u8`);
    expect(media.status).toBe(200);
    expect((await lines(media)).filter((l) => l.startsWith("seg-"))).toEqual([
      "seg-0.m4s",
      "seg-1.m4s",
      "seg-2.m4s",
    ]);
    const view = StreamView.parse(await (await send(me, "GET", `/api/streams/${viewId}`)).json());
    expect(view).toMatchObject({ period: { n: 0, startS: 0 }, pulled: { startS: 0, endS: 18 } });
  });

  it("serves its parts, unchanging, and nothing else", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(1),
    });
    const seg = await send(me, "GET", `/api/streams/${viewId}/seg-0.m4s`);
    expect(seg.status).toBe(200);
    expect(seg.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(await seg.text()).toBe("seg-0");
    expect(await (await send(me, "GET", `/api/streams/${viewId}/init-0.mp4`)).text()).toBe(
      "init-0",
    );
    expect((await send(me, "GET", `/api/streams/${viewId}/seg-9.m4s`)).status).toBe(404);
    expect((await send(me, "GET", `/api/streams/${viewId}/notes.txt`)).status).toBe(404);
  });

  it("has no playlist before its first part, or before it is linked (409)", async () => {
    const me = await user();
    const view = await start(me);
    expect((await send(me, "GET", `/api/streams/${view.id}/index.m3u8`)).status).toBe(409);
    const { viewId } = await watching(me, { mode: "live", periods: [], parts: [] });
    expect((await send(me, "GET", `/api/streams/${viewId}/master.m3u8`)).status).toBe(409);
  });
});

describe("jumping", () => {
  it("moves a video on demand's pull to where it lands, starting it again if it had ended", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "on_demand",
      state: "ended",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(2),
    });
    const res = await send(me, "POST", `/api/streams/${viewId}/jump`, { at: 1800 });
    expect(res.status).toBe(202);
    const row = await t.db
      .selectFrom("streams")
      .select(["wanted_from", "state"])
      .where("id", "=", streamId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ wanted_from: 1800, state: "queued" });
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({ data: { streamId } }),
    );
  });

  it("tells the running pull at once, rather than leave it to its next look", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "on_demand",
      state: "running",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(2),
    });
    const bus = testBus(t);
    try {
      await bus.ready;
      const heard: unknown[] = [];
      bus.on("uroboros_streams", (payload) => heard.push(JSON.parse(payload)));
      expect((await send(me, "POST", `/api/streams/${viewId}/jump`, { at: 600 })).status).toBe(202);
      await eventually(() => {
        expect(heard).toEqual([{ jumped: streamId }]);
      });
    } finally {
      await bus.close();
    }
  });

  it("keeps a jump inside the video", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "on_demand",
      duration: 600,
      periods: [],
      parts: [],
    });
    await send(me, "POST", `/api/streams/${viewId}/jump`, { at: 5000 });
    const row = await t.db
      .selectFrom("streams")
      .select("wanted_from")
      .where("id", "=", streamId)
      .executeTakeFirstOrThrow();
    expect(row.wanted_from).toBe(599);
  });

  it("refuses to jump a live stream (409)", async () => {
    const me = await user();
    const { viewId } = await watching(me, { mode: "live", periods: [], parts: [] });
    expect((await send(me, "POST", `/api/streams/${viewId}/jump`, { at: 10 })).status).toBe(409);
  });
});
