import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMediaPlaylist } from "./playlist.ts";
import type { Fetched } from "./proxyFetch.ts";
import { TwitchRelay } from "./relay.ts";
import type { SessionDeps } from "./session.ts";

/**
 * The relay (docs/streams.md "Twitch ads"): Twitch's playlist relayed to ffmpeg, a clean session
 * swapped in when an ad starts, the ad listed only when no clean session turns up.
 */

const T0 = Date.UTC(2026, 11, 1, 2, 0, 0);

/**
 * Twitch, as far as the relay sees it: one broadcast whose segments (2 s each, at t = 0, 2, 4…) every
 * session lists, the newest five; each direct poll moves the broadcast on one segment. A session
 * shows an ad over `[from, to)` seconds when its plan says so.
 */
class FakeTwitch {
  now = 10;
  ended = false;
  failing = false;
  /** Sessions whose playlist stopped answering (404), as an expired weaver URL does. */
  readonly dead = new Set<number>();
  readonly sessions: { ad: [number, number] | null }[] = [];
  /**
   * The ad each next session gets: an array of `[from, to)` or null (clean), in order; then clean.
   * `fmp4`: the broadcast comes as fMP4, each session naming its own init segment at the top.
   */
  constructor(
    private readonly plans: ([number, number] | null)[] = [],
    private readonly fmp4 = false,
  ) {}

  playlist(session: number): string {
    const ad = this.sessions[session]?.ad ?? null;
    const lines = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:2",
      `#EXT-X-MEDIA-SEQUENCE:${String((this.now - 8) / 2)}`,
      ...(this.fmp4 ? [`#EXT-X-MAP:URI="https://edge.example/s${String(session)}/init.mp4"`] : []),
    ];
    const ext = this.fmp4 ? "mp4" : "ts";
    for (let t = this.now - 8; t <= this.now; t += 2) {
      const isAd = ad !== null && t >= ad[0] && t < ad[1];
      lines.push(
        `#EXT-X-PROGRAM-DATE-TIME:${new Date(T0 + t * 1000).toISOString()}`,
        `#EXTINF:2.000,${isAd ? "DCM|1" : "live"}`,
        isAd
          ? `https://ads.example/s${String(session)}/t${String(t)}.${ext}`
          : `https://edge.example/s${String(session)}/t${String(t)}.${ext}`,
      );
    }
    if (this.ended) lines.push("#EXT-X-ENDLIST");
    return lines.join("\n");
  }

  readonly deps: SessionDeps = {
    extract: (proxy) => {
      if (this.failing) return Promise.reject(new Error("yt-dlp failed"));
      const n = this.sessions.length;
      this.sessions.push({ ad: this.plans[n] ?? null });
      return Promise.resolve({
        url: `https://weaver.example/session-${String(n)}.m3u8`,
        answer: { session: n, via: proxy },
      });
    },
    proxied: (url) => Promise.resolve(this.fetch(url, false)),
    direct: (url) => Promise.resolve(this.fetch(url, true)),
  };

  private fetch(url: string, poll: boolean): Fetched {
    const n = Number(/session-(\d+)/.exec(url)?.[1]);
    if (poll && !this.ended) this.now += 2;
    if (this.dead.has(n)) return { status: 404, body: "" };
    return { status: 200, body: this.playlist(n) };
  }
}

const relays: TwitchRelay[] = [];
afterEach(() => {
  for (const r of relays.splice(0)) r.stop();
  vi.clearAllMocks();
});

const log = { info: vi.fn(), warn: vi.fn() };

async function relayOn(twitch: FakeTwitch) {
  const relay = await TwitchRelay.start({
    proxies: ["a.example:1", "b.example:2"],
    deps: twitch.deps,
    signal: new AbortController().signal,
    log,
    pollMs: 2,
    swapTries: 2,
    retryMs: 20,
  });
  relays.push(relay);
  return relay;
}

/** What the relay lists now: each segment's session, time, and whether a session starts there. */
function listed(relay: TwitchRelay) {
  const text = relay.render();
  const p = parseMediaPlaylist(text, "http://127.0.0.1/");
  const marks = text.split("\n").reduce<boolean[]>((acc, line, i, all) => {
    if (line.startsWith("#EXTINF")) acc.push(all[i - 2] === "#EXT-X-DISCONTINUITY");
    return acc;
  }, []);
  return p.segments.map((s, i) => {
    const m = /(edge|ads)\.example\/s(\d+)\/t(\d+)/.exec(s.uri);
    return { ad: m?.[1] === "ads", session: Number(m?.[2]), t: Number(m?.[3]), mark: marks[i] };
  });
}

/** Waits until the relay has listed past `t` seconds. */
async function past(relay: TwitchRelay, t: number) {
  await vi.waitFor(
    () => {
      expect(listed(relay).at(-1)?.t ?? -1).toBeGreaterThan(t);
    },
    { timeout: 3000, interval: 5 },
  );
}

/** Every second of the broadcast once, in order, from the first listed to the last. */
function continuous(segments: { t: number }[]) {
  return segments.every((s, i) => i === 0 || s.t === (segments[i - 1]?.t ?? 0) + 2);
}

describe("the Twitch relay", () => {
  it("relays the broadcast as the session lists it, in order, each segment once", async () => {
    const twitch = new FakeTwitch([null]);
    const relay = await relayOn(twitch);
    expect(relay.answer()).toEqual({ session: 0, via: "a.example:1" });
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: ["a.example:1: clean"] }),
      "a clean Twitch session",
    );
    await past(relay, 30);
    const segs = listed(relay);
    expect(segs.every((s) => s.session === 0 && !s.ad)).toBe(true);
    expect(continuous(segs)).toBe(true);
  });

  it("relays an fMP4 broadcast with its init segment, a swapped-in session's after the mark", async () => {
    const twitch = new FakeTwitch([[20, 40], null], true);
    const relay = await relayOn(twitch);
    await past(relay, 40);
    const text = relay.render();
    expect(text).toContain("#EXT-X-VERSION:6");
    expect(text.indexOf("#EXT-X-MAP")).toBeLessThan(text.indexOf("#EXTINF"));
    const p = parseMediaPlaylist(text, "http://127.0.0.1/");
    for (const s of p.segments) {
      const session = /s(\d+)\/t/.exec(s.uri)?.[1] ?? "";
      expect(s.map).toBe(`#EXT-X-MAP:URI="https://edge.example/s${session}/init.mp4"`);
    }
    expect(new Set(listed(relay).map((s) => s.session))).toEqual(new Set([0, 1]));
  });

  it("swaps to a clean session when an ad starts, carrying on right after the broadcast it had", async () => {
    // Session 0 (clean at first) gets a mid-roll at 20 s; session 1 is clean.
    const twitch = new FakeTwitch([[20, 40], null]);
    const relay = await relayOn(twitch);
    await past(relay, 34);
    const segs = listed(relay);
    expect(segs.some((s) => s.ad)).toBe(false);
    expect(continuous(segs)).toBe(true);
    const first = segs.findIndex((s) => s.session === 1);
    expect(segs[first]).toMatchObject({ t: 20, mark: true });
    expect(segs.slice(first).every((s) => s.session === 1)).toBe(true);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: ["a.example:1: clean"] }),
      expect.stringContaining("swapped"),
    );
  });

  it("swaps again when the replacement shows an ad a little later", async () => {
    const twitch = new FakeTwitch([[20, 60], [26, 60], null]);
    const relay = await relayOn(twitch);
    await past(relay, 40);
    const segs = listed(relay);
    expect(segs.some((s) => s.ad)).toBe(false);
    expect(continuous(segs)).toBe(true);
    expect(segs.find((s) => s.session === 2)).toMatchObject({ t: 26, mark: true });
  });

  it("lists the ad when no clean session turns up, and carries on once it is over", async () => {
    // Every session gets the same break, 20–30 s: nothing to swap to.
    const twitch = new FakeTwitch(
      Array.from({ length: 20 }, (_, i): [number, number] | null => (i === 0 ? [20, 30] : [0, 30])),
    );
    const relay = await relayOn(twitch);
    await past(relay, 40);
    const segs = listed(relay);
    expect(continuous(segs)).toBe(true);
    expect(segs.filter((s) => s.ad).map((s) => s.t)).toEqual([20, 22, 24, 26, 28]);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("no clean"));
  });

  it("takes a session with the ad when its own stops answering and none is clean", async () => {
    // Session 0 dies after 18 s; every session after it has an ad: the ad plays, not nothing.
    const twitch = new FakeTwitch([
      null,
      ...Array.from({ length: 1000 }, (): [number, number] => [0, 10_000]),
    ]);
    const relay = await relayOn(twitch);
    await past(relay, 18);
    twitch.dead.add(0);
    await past(relay, 40);
    const segs = listed(relay);
    const first = segs.findIndex((s) => s.session !== 0);
    expect(segs[first]).toMatchObject({ ad: true, mark: true });
    expect(segs.slice(first).every((s) => s.session === segs[first]?.session)).toBe(true);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("no clean"));
  });

  it("starts on a session with an ad when none is clean, listing it", async () => {
    const twitch = new FakeTwitch([
      [0, 14],
      [0, 14],
      [0, 14],
    ]);
    const relay = await relayOn(twitch);
    expect(listed(relay).some((s) => s.ad)).toBe(true);
  });

  it("fails to start when no session can be had at all", async () => {
    const twitch = new FakeTwitch();
    twitch.failing = true;
    await expect(relayOn(twitch)).rejects.toThrow(/no Twitch session/);
  });

  it("ends the playlist when the broadcast ends, and stops polling", async () => {
    const twitch = new FakeTwitch([null]);
    const relay = await relayOn(twitch);
    await past(relay, 14);
    twitch.ended = true;
    await relay.done;
    expect(relay.render().trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
  });

  it("stops polling when stopped", async () => {
    const twitch = new FakeTwitch([null]);
    const relay = await relayOn(twitch);
    relay.stop();
    await relay.done;
    const at = twitch.now;
    await new Promise((r) => setTimeout(r, 30));
    expect(twitch.now).toBe(at);
  });
});
