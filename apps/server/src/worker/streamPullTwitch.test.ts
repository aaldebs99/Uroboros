import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterEach, describe, expect, it } from "vitest";
import { fakeConnectProxy, fakeHttp } from "../../test/connectProxy.ts";
import { eventually } from "../../test/eventually.ts";
import { FAST, fragments, job, pullHarness } from "../../test/streamPulls.ts";
import { streamPullProcessor } from "./streamPull.ts";

/**
 * An ad-free Twitch live pull (docs/streams.md "Twitch ads"): each run starts a relay, found through
 * the pull's proxies, and yt-dlp loads an answer whose one format is the relay's playlist.
 */

const p = pullHarness();
const { deps, parts, unwatch, watched } = p;

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

/** Twitch's media playlist for the session: broadcast segments, newest last, no ad. */
function livePlaylist(): string {
  const now = Math.floor(Date.now() / 2000) * 2000;
  const lines = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:2",
    `#EXT-X-MEDIA-SEQUENCE:${String(now / 2000)}`,
  ];
  for (let i = 4; i >= 0; i--) {
    const at = now - i * 2000;
    lines.push(
      `#EXT-X-PROGRAM-DATE-TIME:${new Date(at).toISOString()}`,
      "#EXTINF:2.000,live",
      `https://edge.example/${String(at)}.ts`,
    );
  }
  return lines.join("\n");
}

/** yt-dlp's answer for a Twitch live session whose 1080p60 variant is `variant`. */
async function twitchAnswer(variant: string): Promise<string> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  const format = {
    format_id: "1080p60",
    url: variant,
    protocol: "m3u8_native",
    ext: "mp4",
    vcodec: "avc1.64002A",
    acodec: "mp4a.40.2",
    width: 1920,
    height: 1080,
  };
  const { requested_formats: _requested, ...rest } = raw;
  return JSON.stringify({
    ...rest,
    id: "somebody",
    extractor: "twitch:stream",
    live_status: "is_live",
    ...format,
    formats: [format],
  });
}

describe("an ad-free Twitch live pull", () => {
  it("runs on the relay: found through its proxies, read by yt-dlp's ffmpeg, gone with the run", async () => {
    const twitch = await fakeHttp((_req, res) => {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }).end(livePlaylist());
    });
    closers.push(twitch.close);
    const proxy = await fakeConnectProxy();
    closers.push(proxy.close);
    const { streamId, viewId } = await watched("live");
    await p.db
      .updateTable("streams")
      .set({ extractor: "twitch:stream", ad_relay_proxies: [proxy.address] })
      .where("id", "=", streamId)
      .execute();
    const ytdlp: Scenario = {
      steps: [{ copyArgFile: "--load-info-json", as: "info.json" }],
      variants: [
        {
          whenArg: "--dump-single-json",
          steps: [{ stdout: await twitchAnswer(`${twitch.base}/v1/playlist/1080.m3u8`) }],
        },
      ],
    };
    const d = await deps(ytdlp, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    // The session's first playlist came through the pull's proxy, tunnelled to Twitch's host.
    expect(proxy.targets).toContain(new URL(twitch.base).host);
    // yt-dlp loaded an answer whose one format is the relay's playlist, on loopback.
    expect(await p.lastArgv()).toContain("--load-info-json");
    const info = JSON.parse((await p.lastCopied("info.json")) ?? "null") as {
      url: string;
      formats: { url: string; format_id: string }[];
    };
    expect(info.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/twitch\/[0-9a-f]{32}\.m3u8$/);
    expect(info.formats).toEqual([
      expect.objectContaining({ format_id: "1080p60", url: info.url }),
    ]);
    // The relay lists the broadcast while the run lasts.
    expect(await (await fetch(info.url)).text()).toContain("https://edge.example/");
    await unwatch(viewId);
    await run;
    // The run is over: so is its relay.
    const after = await fetch(info.url).then(
      (r) => r.status,
      () => "closed",
    );
    expect(after === 404 || after === "closed").toBe(true);
  });

  it("leaves a pull without proxies to yt-dlp's own extraction", async () => {
    const { streamId, viewId } = await watched("live");
    await p.db
      .updateTable("streams")
      .set({ extractor: "twitch:stream" })
      .where("id", "=", streamId)
      .execute();
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    expect(await p.lastArgv()).not.toContain("--load-info-json");
    expect(await p.lastArgv()).toContain("--");
    await unwatch(viewId);
    await run;
  });
});
