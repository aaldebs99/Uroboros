import { type AddressInfo, createServer, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fakeConnectProxy, fakeHttp } from "../../test/connectProxy.ts";
import { directGet, proxiedGet } from "./proxyFetch.ts";

/** Fetching a Twitch playlist through a proxy server's tunnel, or directly (docs/streams.md "Twitch ads"). */

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

async function playlistServer() {
  const seen: { path: string; headers: Record<string, unknown> }[] = [];
  const http = await fakeHttp((req, res) => {
    seen.push({ path: req.url ?? "", headers: req.headers });
    if (req.url === "/gone.m3u8") {
      res.writeHead(404).end("gone");
      return;
    }
    res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" }).end("#EXTM3U\n");
  });
  closers.push(http.close);
  return { ...http, seen };
}

describe("a fetch through a proxy server", () => {
  it("tunnels to the playlist's host and gets the playlist, with the headers asked", async () => {
    const server = await playlistServer();
    const proxy = await fakeConnectProxy();
    closers.push(proxy.close);
    const res = await proxiedGet(`${server.base}/v1/playlist/a.m3u8?x=1`, proxy.address, {
      headers: { "user-agent": "Mozilla/5.0" },
    });
    expect(res).toEqual({ status: 200, body: "#EXTM3U\n" });
    expect(proxy.targets).toEqual([new URL(server.base).host]);
    expect(server.seen).toEqual([
      expect.objectContaining({
        path: "/v1/playlist/a.m3u8?x=1",
        headers: expect.objectContaining({ "user-agent": "Mozilla/5.0" }) as unknown,
      }),
    ]);
  });

  it("answers the playlist's own status", async () => {
    const server = await playlistServer();
    const proxy = await fakeConnectProxy();
    closers.push(proxy.close);
    expect((await proxiedGet(`${server.base}/gone.m3u8`, proxy.address)).status).toBe(404);
  });

  it("fails when the proxy refuses the tunnel, or isn't there", async () => {
    const server = await playlistServer();
    const proxy = await fakeConnectProxy();
    closers.push(proxy.close);
    proxy.refuse = () => true;
    await expect(proxiedGet(`${server.base}/a.m3u8`, proxy.address)).rejects.toThrow(/refused/);
    await proxy.close();
    closers.pop();
    await expect(proxiedGet(`${server.base}/a.m3u8`, proxy.address)).rejects.toThrow();
  });

  it("gives up on a proxy that never answers", async () => {
    const sockets: Socket[] = [];
    const silent = createServer((s) => sockets.push(s));
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    closers.push(
      () =>
        new Promise((resolve) => {
          for (const s of sockets) s.destroy();
          silent.close(() => {
            resolve();
          });
        }),
    );
    const at = `127.0.0.1:${String((silent.address() as AddressInfo).port)}`;
    const started = Date.now();
    await expect(proxiedGet("http://127.0.0.1:9/a.m3u8", at, { timeoutMs: 200 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("a direct fetch", () => {
  it("gets the playlist and its status", async () => {
    const server = await playlistServer();
    expect(await directGet(`${server.base}/a.m3u8`)).toEqual({ status: 200, body: "#EXTM3U\n" });
    expect((await directGet(`${server.base}/gone.m3u8`)).status).toBe(404);
  });
});
