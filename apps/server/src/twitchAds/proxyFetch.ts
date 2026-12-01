import { request } from "node:http";
import type { Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * Fetching a Twitch playlist (docs/streams.md "Twitch ads"): through a proxy server's tunnel, as
 * TTV LOL PRO's are used (HTTP CONNECT, then TLS to the playlist's host, which the proxy can't
 * read), or directly. Plain node:http and node:tls, no other client.
 */

export interface Fetched {
  status: number;
  body: string;
}

export interface FetchOptions {
  headers?: Record<string, string>;
  /** The whole fetch, tunnel included (10 s unless said). */
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** A playlist is a few kilobytes: anything bigger than this is not one. */
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;

/** The proxy refused the tunnel, or broke off. */
export class ProxyError extends Error {}

function signalOf(o: FetchOptions): AbortSignal {
  const timeout = AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);
  return o.signal === undefined ? timeout : AbortSignal.any([timeout, o.signal]);
}

/** A tunnel through `proxy` (`host:port`) to `host:port` of the target. */
function tunnel(proxy: string, to: string, signal: AbortSignal): Promise<Socket> {
  const colon = proxy.lastIndexOf(":");
  return new Promise((resolve, reject) => {
    const req = request({
      host: proxy.slice(0, colon),
      port: Number(proxy.slice(colon + 1)),
      method: "CONNECT",
      path: to,
      headers: { host: to },
      signal,
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode === 200) {
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(new ProxyError(`the proxy refused the tunnel (${String(res.statusCode)})`));
    });
    req.once("error", reject);
    req.end();
  });
}

/** GET `target` over `socket` (already connected to its host), reading at most MAX_BYTES. */
function get(
  target: URL,
  socket: Socket,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: target.hostname,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers: { host: target.host, ...headers },
        // No agent: node:http uses createConnection only when none is set.
        createConnection: () => socket,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            res.destroy(new ProxyError("the answer is too big for a playlist"));
            return;
          }
          chunks.push(chunk);
        });
        res.once("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
        res.once("error", reject);
      },
    );
    req.once("error", reject);
    req.end();
  });
}

/** GETs `url` through the proxy server `proxy` (`host:port`): TLS inside the tunnel for https. */
export async function proxiedGet(
  url: string,
  proxy: string,
  o: FetchOptions = {},
): Promise<Fetched> {
  const target = new URL(url);
  const https = target.protocol === "https:";
  const port = target.port === "" ? (https ? 443 : 80) : Number(target.port);
  const signal = signalOf(o);
  const raw = await tunnel(proxy, `${target.hostname}:${String(port)}`, signal);
  const socket = https ? tlsConnect({ socket: raw, servername: target.hostname }) : raw;
  try {
    return await get(target, socket, o.headers ?? {}, signal);
  } finally {
    socket.destroy();
  }
}

/** GETs `url` directly. */
export async function directGet(url: string, o: FetchOptions = {}): Promise<Fetched> {
  const res = await fetch(url, {
    headers: o.headers ?? {},
    signal: signalOf(o),
    redirect: "error",
  });
  return { status: res.status, body: await res.text() };
}
