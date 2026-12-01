import { describe, expect, it } from "vitest";
import { registerRelay } from "./relayServer.ts";

/** Where ffmpeg reads a relayed Twitch playlist: loopback only, one unguessable path per relay. */

describe("the relay's listener", () => {
  it("serves each relay's playlist at its own path on 127.0.0.1, uncached", async () => {
    let text = "#EXTM3U\n#one\n";
    const one = await registerRelay(() => text);
    const two = await registerRelay(() => "#EXTM3U\n#two\n");
    try {
      expect(new URL(one.url).hostname).toBe("127.0.0.1");
      expect(new URL(one.url).pathname).toMatch(/^\/twitch\/[0-9a-f]{32}\.m3u8$/);
      const res = await fetch(one.url);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("#EXTM3U\n#one\n");
      text = "#EXTM3U\n#one again\n";
      expect(await (await fetch(one.url)).text()).toBe("#EXTM3U\n#one again\n");
      expect(await (await fetch(two.url)).text()).toBe("#EXTM3U\n#two\n");
    } finally {
      one.close();
      two.close();
    }
  });

  it("answers 404 for a path it doesn't know, and for a relay once closed", async () => {
    const one = await registerRelay(() => "#EXTM3U\n");
    const keep = await registerRelay(() => "#EXTM3U\n");
    try {
      const base = new URL(one.url).origin;
      expect((await fetch(`${base}/twitch/${"0".repeat(32)}.m3u8`)).status).toBe(404);
      expect((await fetch(`${base}/`)).status).toBe(404);
      one.close();
      expect((await fetch(one.url)).status).toBe(404);
    } finally {
      keep.close();
    }
  });

  it("stops listening after the last relay closes, and listens again for the next", async () => {
    const one = await registerRelay(() => "#EXTM3U\n");
    one.close();
    await expect(fetch(one.url)).rejects.toThrow();
    const next = await registerRelay(() => "#EXTM3U\n#next\n");
    try {
      expect(await (await fetch(next.url)).text()).toBe("#EXTM3U\n#next\n");
    } finally {
      next.close();
    }
  });
});
