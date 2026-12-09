import { sql } from "kysely";
import { describe, expect, it } from "vitest";
import { lowLatencyHarness, rememberingMisses } from "../../test/lowLatency.ts";
import { partialKey } from "./keys.ts";

/**
 * Apple's player at low latency (docs/streams.md "Apple's player"): the hint it asks for ahead,
 * the hold-back its playback keeps, the parts' dates, and pieces served across replicas over a
 * shared filesystem.
 */

const ll = lowLatencyHarness();
const { app, send, user, watching, parts, lines, pieces } = ll;

describe("Apple's player at low latency", () => {
  it("hints the next part's first piece after a short one, which ends its part", async () => {
    // Apple's player stops low latency for a while on a hinted piece that never comes: a piece
    // under 85% of the part target that starts on no keyframe is its part's last (the pull ends
    // the part at the next keyframe), so nothing follows it in that part.
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const piece = (p: number, duration_s: number) => ({
      stream_id: streamId,
      n: 3,
      p,
      duration_s,
      independent: p === 0,
      size_bytes: 9,
    });
    const hint = async () =>
      (
        await lines(
          await send(me, "GET", `/api/streams/${viewId}/index.m3u8?latency=low&player=native`),
        )
      ).find((l) => l.startsWith("#EXT-X-PRELOAD-HINT"));
    await ll.db
      .insertInto("stream_partials")
      .values([piece(0, 0.9), piece(1, 0.9)])
      .execute();
    expect(await hint()).toBe('#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-3.2.m4s"');
    await ll.db.insertInto("stream_partials").values(piece(2, 0.2)).execute();
    expect(await hint()).toBe('#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-4.0.m4s"');
    // It is held for, as the next part's first piece, and served once stored.
    const asked = send(me, "GET", `/api/streams/${viewId}/part-4.0.m4s`);
    await new Promise((r) => setTimeout(r, 100));
    await ll.store.putBytes(partialKey(streamId, 4, 0), Buffer.from("piece-4-0"), "video/mp4");
    await ll.db
      .insertInto("stream_partials")
      .values({ ...piece(0, 0.9), n: 4 })
      .execute();
    expect(await (await asked).text()).toBe("piece-4-0");
  });

  it("looks for a piece's file only once its row says it is stored: another replica would miss it", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const other = rememberingMisses(ll.store);
    const get = (file: string) => app(me, other.store).request(`/api/streams/${viewId}/${file}`);
    // The hinted piece, held, then stored by the pull's replica.
    const asked = get("part-3.1.m4s");
    await new Promise((r) => setTimeout(r, 100));
    await ll.store.putBytes(partialKey(streamId, 3, 1), Buffer.from("piece-3-1"), "video/mp4");
    await pieces(streamId, [[3, 1]]);
    expect((await asked).status).toBe(200);
    // hls.js asks for it once its playlist lists it.
    expect(await (await get("part-3.1.m4s")).text()).toBe("piece-3-1");
    // One asked for too far ahead, then stored: no file looked for until it was.
    expect((await get("part-9.0.m4s")).status).toBe(404);
    await ll.store.putBytes(partialKey(streamId, 9, 0), Buffer.from("piece-9-0"), "video/mp4");
    await pieces(streamId, [[9, 0]]);
    expect((await get("part-9.0.m4s")).status).toBe(200);
    expect(other.looked.filter((k) => k === partialKey(streamId, 9, 0))).toHaveLength(1);
  });

  it("gives Apple's player its own playlist, played at least three part targets behind", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    // A source of 1 s segments: a piece a second, a burst each.
    await ll.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          stream_id: streamId,
          n: 3 + Math.floor(i / 4),
          p: i % 4,
          duration_s: 0.9,
          independent: i % 4 === 0,
          size_bytes: 9,
          stored_at: new Date(1_000_000 + i * 1000),
        })),
      )
      .execute();
    const master = await lines(
      await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low&player=native`),
    );
    expect(master).toContain("index.m3u8?latency=low&player=native&holdBack=3.000");
    const holdBack = async (query: string) =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8?${query}`))).find((l) =>
        l.startsWith("#EXT-X-SERVER-CONTROL"),
      );
    expect(await holdBack("latency=low")).toContain("PART-HOLD-BACK=2.000");
    expect(await holdBack("latency=low&player=native")).toContain("PART-HOLD-BACK=3.000");
  });

  it("fixes Apple's hold-back for a playback in the URL its master names, whatever comes later", async () => {
    // Apple's player stops for good on a playlist whose PART-HOLD-BACK changes (CoreMedia -12642).
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const master = async () =>
      (
        await lines(
          await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low&player=native`),
        )
      ).find((l) => l.startsWith("index.m3u8"));
    // No bursts yet: 6 s, which a source of 5 s segments needs.
    expect(await master()).toBe("index.m3u8?latency=low&player=native&holdBack=6.000");
    // A source of 3 s segments: a burst every 3 s.
    await ll.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 6 }, (_, i) => ({
          stream_id: streamId,
          n: 3,
          p: i,
          duration_s: 0.9,
          independent: i === 0,
          size_bytes: 9,
          stored_at: new Date(1_000_000 + i * 3000),
        })),
      )
      .execute();
    const named = await master();
    expect(named).toBe("index.m3u8?latency=low&player=native&holdBack=4.000");
    // Bursts every second from then on would play it 3 s behind, but not this playback.
    await ll.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 30 }, (_, i) => ({
          stream_id: streamId,
          n: 4,
          p: i,
          duration_s: 0.9,
          independent: i === 0,
          size_bytes: 9,
          stored_at: new Date(1_020_000 + i * 1000),
        })),
      )
      .execute();
    const serverControl = async (url: string) =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/${url}`))).find((l) =>
        l.startsWith("#EXT-X-SERVER-CONTROL"),
      );
    expect(await serverControl(named ?? "")).toContain("PART-HOLD-BACK=4.000");
    expect(await master()).toBe("index.m3u8?latency=low&player=native&holdBack=3.000");
    const under = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&player=native&holdBack=2`,
    );
    expect(under.status).toBe(400);
  });

  it("dates each part from its period's start, the same however many parts have left", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const began = new Date("2026-12-07T10:00:00.000Z");
    // When the pull opened it: a column no write but the pull's own may set.
    await sql`update stream_periods set created_at = ${began} where stream_id = ${streamId}`.execute(
      ll.db,
    );
    const dates = async () =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`)))
        .filter((l) => l.startsWith("#EXT-X-PROGRAM-DATE-TIME:"))
        .map((l) => l.slice("#EXT-X-PROGRAM-DATE-TIME:".length));
    expect(await dates()).toEqual([
      "2026-12-07T10:00:00.000Z",
      "2026-12-07T10:00:06.000Z",
      "2026-12-07T10:00:12.000Z",
    ]);
    // The oldest part leaves the window, and later its row.
    await ll.db
      .deleteFrom("stream_segments")
      .where("stream_id", "=", streamId)
      .where("n", "=", 0)
      .execute();
    expect(await dates()).toEqual(["2026-12-07T10:00:06.000Z", "2026-12-07T10:00:12.000Z"]);
  });
});
