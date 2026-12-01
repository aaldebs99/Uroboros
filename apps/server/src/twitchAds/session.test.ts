import { describe, expect, it } from "vitest";
import type { Fetched } from "./proxyFetch.ts";
import { findCleanSession, type SessionDeps } from "./session.ts";

/** Finding a Twitch session with no ad (docs/streams.md "Twitch ads"). */

const CLEAN = "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.000,live\nseg.ts\n";
const AD = "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.000,DCM|1\nad.ts\n";

type Outcome = "clean" | "ad" | "extract fails" | "proxy fails" | "404";

/** Sessions that turn out as `outcomes` say, one per extraction, recording each step. */
function scripted(outcomes: Outcome[]) {
  const steps: string[] = [];
  let n = 0;
  const outcomeOf = new Map<string, Outcome>();
  const answer = (o: Outcome): Fetched =>
    o === "404" ? { status: 404, body: "" } : { status: 200, body: o === "ad" ? AD : CLEAN };
  const deps: SessionDeps = {
    extract: (proxy) => {
      const o = outcomes[n++] ?? "extract fails";
      steps.push(`extract ${proxy ?? "direct"}`);
      if (o === "extract fails") return Promise.reject(new Error("yt-dlp failed"));
      const url = `https://weaver.example/${String(n)}.m3u8`;
      outcomeOf.set(url, o);
      return Promise.resolve({ url, answer: { n } });
    },
    proxied: (url, proxy) => {
      steps.push(`fetch ${url} via ${proxy}`);
      const o = outcomeOf.get(url) ?? "clean";
      return o === "proxy fails"
        ? Promise.reject(new Error("tunnel refused"))
        : Promise.resolve(answer(o));
    },
    direct: (url) => {
      steps.push(`fetch ${url} direct`);
      return Promise.resolve(answer(outcomeOf.get(url) ?? "clean"));
    },
  };
  return { deps, steps };
}

const PROXIES = ["a.example:1", "b.example:2"];
const signal = new AbortController().signal;

describe("finding a clean Twitch session", () => {
  it("takes the first whose first fetch, through the same proxy, has no ad", async () => {
    const { deps, steps } = scripted(["clean"]);
    const found = await findCleanSession(PROXIES, deps, { tries: 3, signal });
    expect(found.clean).toMatchObject({ proxy: "a.example:1", extracted: { answer: { n: 1 } } });
    expect(found.clean?.playlist.segments).toHaveLength(1);
    expect(steps).toEqual([
      "extract a.example:1",
      "fetch https://weaver.example/1.m3u8 via a.example:1",
    ]);
  });

  it("moves on to the next proxy past an ad, a failed extraction, a refused tunnel or a 404", async () => {
    const { deps, steps } = scripted(["ad", "extract fails", "proxy fails", "404", "clean"]);
    const found = await findCleanSession(PROXIES, deps, { tries: 5, signal });
    expect(found.clean).toMatchObject({ proxy: "a.example:1", extracted: { answer: { n: 5 } } });
    expect(steps.filter((s) => s.startsWith("extract"))).toEqual([
      "extract a.example:1",
      "extract b.example:2",
      "extract a.example:1",
      "extract b.example:2",
      "extract a.example:1",
    ]);
    expect(found.attempts).toEqual([
      "a.example:1: an ad",
      "b.example:2: yt-dlp failed",
      "a.example:1: tunnel refused",
      "b.example:2: playlist 404",
      "a.example:1: clean",
    ]);
  });

  it("tries one session directly when every proxy try had an ad", async () => {
    const { deps, steps } = scripted(["ad", "ad", "clean"]);
    const found = await findCleanSession(PROXIES, deps, { tries: 2, signal });
    expect(found.clean).toMatchObject({ proxy: null, extracted: { answer: { n: 3 } } });
    expect(steps.slice(-2)).toEqual([
      "extract direct",
      "fetch https://weaver.example/3.m3u8 direct",
    ]);
  });

  it("finds none, keeping the last session it saw to fall back on", async () => {
    const { deps } = scripted(["ad", "ad", "ad"]);
    const found = await findCleanSession(PROXIES, deps, { tries: 2, signal });
    expect(found.clean).toBeNull();
    expect(found.last).toMatchObject({ proxy: null, extracted: { answer: { n: 3 } } });
  });

  it("stops when asked", async () => {
    const { deps, steps } = scripted(["ad", "ad", "ad"]);
    const stop = new AbortController();
    stop.abort();
    await expect(
      findCleanSession(PROXIES, deps, { tries: 3, signal: stop.signal }),
    ).rejects.toThrow();
    expect(steps).toEqual([]);
  });
});
