import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Where ffmpeg reads a relayed Twitch playlist (docs/streams.md "Twitch ads"): one listener per
 * process on 127.0.0.1, beside the API rather than on it (the API is reachable from outside), each
 * relay at an unguessable path. It listens while a relay is open and stops after the last closes.
 */

export interface Registration {
  /** The playlist's URL, for ffmpeg. */
  url: string;
  /** Takes the relay off; the listener stops with the last one. */
  close(): void;
}

const relays = new Map<string, () => string>();
let server: Server | null = null;
let listening: Promise<number> | null = null;

const PATH = /^\/twitch\/([0-9a-f]{32})\.m3u8$/;

function answer(req: IncomingMessage, res: ServerResponse): void {
  const token = PATH.exec(req.url ?? "")?.[1];
  const render = token === undefined ? undefined : relays.get(token);
  if (render === undefined || req.method !== "GET") {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, {
      "content-type": "application/vnd.apple.mpegurl",
      "cache-control": "no-store",
    })
    .end(render());
}

/** The listener's port, starting it when it isn't running. */
function port(): Promise<number> {
  if (listening !== null) return listening;
  const s = createServer(answer);
  server = s;
  // It never keeps the process alive alone: a run's end closes its relay.
  s.unref();
  listening = new Promise((resolve, reject) => {
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      resolve((s.address() as AddressInfo).port);
    });
  });
  return listening;
}

/** Serves `render()` (the relay's playlist, as it is at each request) until closed. */
export async function registerRelay(render: () => string): Promise<Registration> {
  const token = randomBytes(16).toString("hex");
  // Held before the listener is awaited, so another relay closing meanwhile leaves it running.
  relays.set(token, render);
  const at = await port();
  return {
    url: `http://127.0.0.1:${String(at)}/twitch/${token}.m3u8`,
    close: () => {
      if (!relays.delete(token) || relays.size > 0) return;
      const s = server;
      server = null;
      listening = null;
      s?.closeAllConnections();
      s?.close();
    },
  };
}
