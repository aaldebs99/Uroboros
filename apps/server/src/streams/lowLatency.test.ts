import { describe, expect, it } from "vitest";
import { HOLD_MS, lowLatencyHarness } from "../../test/lowLatency.ts";
import { partialKey } from "./keys.ts";

/**
 * A live stream at low latency (docs/streams.md "Low latency"): its pieces listed as they come,
 * a player's playlist request held until the next is stored, and the pieces served.
 */

const ll = lowLatencyHarness();
const { send, user, watching, parts, lines, pieces } = ll;

describe("a live stream at low latency", () => {
  it("lists a live stream's pieces at low latency, as they come, and only there", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [
      [2, 0],
      [2, 1],
      [3, 0],
      [3, 1],
    ]);
    const master = await lines(
      await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low`),
    );
    expect(master).toContain("index.m3u8?latency=low");
    const low = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8?latency=low`));
    // Too few pieces yet to say how they come: 3 s behind the newest.
    expect(low).toContain("#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=3.000");
    expect(
      low.filter((l) => l.startsWith("#EXT-X-PART:")).map((l) => /part-[\d.]+m4s/.exec(l)?.[0]),
    ).toEqual(["part-2.0.m4s", "part-2.1.m4s", "part-3.0.m4s", "part-3.1.m4s"]);
    // The part being filled comes last, after the last finished one, and its next piece is hinted.
    expect(low.slice(-3)).toEqual([
      '#EXT-X-PART:DURATION=0.900000,URI="part-3.1.m4s"',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-3.2.m4s"',
      "",
    ]);
    const normal = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(normal.some((l) => l.startsWith("#EXT-X-PART"))).toBe(false);
    expect(await lines(await send(me, "GET", `/api/streams/${viewId}/master.m3u8`))).toContain(
      "index.m3u8",
    );
  });

  it("holds a low-latency playlist request until the piece it asks for is stored", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const asked = send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=3&_HLS_part=1`,
    );
    await new Promise((r) => setTimeout(r, 100));
    await pieces(streamId, [[3, 1]]);
    const res = await asked;
    expect(res.status).toBe(200);
    expect(await lines(res)).toContain('#EXT-X-PART:DURATION=0.900000,URI="part-3.1.m4s"');
  });

  it("answers a held request with the playlist as it stands once its time is up", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const began = Date.now();
    const res = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=3&_HLS_part=4`,
    );
    expect(res.status).toBe(200);
    expect(Date.now() - began).toBeGreaterThanOrEqual(500);
    expect((await lines(res)).slice(-3, -1)).toEqual([
      '#EXT-X-PART:DURATION=0.900000,URI="part-3.0.m4s",INDEPENDENT=YES',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-3.1.m4s"',
    ]);
  });

  it("refuses a held request for a part more than two past the newest (400)", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const res = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=6&_HLS_part=0`,
    );
    expect(res.status).toBe(400);
  });

  it("serves a piece as the low-latency playlist names it, unchanging", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await ll.store.putBytes(partialKey(streamId, 3, 0), Buffer.from("piece-3-0"), "video/mp4");
    await pieces(streamId, [[3, 0]]);
    const res = await send(me, "GET", `/api/streams/${viewId}/part-3.0.m4s`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(await res.text()).toBe("piece-3-0");
  });

  it("holds a request for the hinted piece until it is stored, then serves it", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const asked = send(me, "GET", `/api/streams/${viewId}/part-3.1.m4s`);
    await new Promise((r) => setTimeout(r, 100));
    await ll.store.putBytes(partialKey(streamId, 3, 1), Buffer.from("piece-3-1"), "video/mp4");
    await pieces(streamId, [[3, 1]]);
    const res = await asked;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("piece-3-1");
  });

  it("answers 404 for a hinted piece that never came, once its time is up", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const from = Date.now();
    expect((await send(me, "GET", `/api/streams/${viewId}/part-3.1.m4s`)).status).toBe(404);
    expect(Date.now() - from).toBeGreaterThanOrEqual(500);
  });

  it("answers 404 at once for a piece no playlist could hint", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    // Each answered without its hold, which a held one waits out in full.
    for (const piece of ["part-9.0.m4s", "part-1.0.m4s"]) {
      const from = Date.now();
      expect((await send(me, "GET", `/api/streams/${viewId}/${piece}`)).status).toBe(404);
      expect(Date.now() - from).toBeLessThan(HOLD_MS);
    }
  });
});
