import { randomBytes } from "node:crypto";
import type { StreamQuality } from "@uroboros/contract";
import { probe, type ProbeOptions } from "@uroboros/ytdlp";
import { directGet, proxiedGet } from "./proxyFetch.ts";
import { type RelayLog, TwitchRelay } from "./relay.ts";
import { registerRelay } from "./relayServer.ts";
import type { SessionDeps } from "./session.ts";

/**
 * An ad-free pull's run (docs/streams.md "Twitch ads"): a relay found and listening before yt-dlp
 * starts, which then loads an answer whose one format is the relay's playlist, so ffmpeg reads the
 * relay and still fetches every segment from Twitch itself.
 */

/**
 * Twitch's web player's client id. yt-dlp's own (an app's) gets Twitch's ads even through a proxy;
 * the web player's, with a device id, came out clean (measured 2026-11-30).
 */
export const WEB_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";

/** What the relay's playlist fetches say they are. */
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
/** One extraction through a proxy takes about 3 s. */
const EXTRACT_TIMEOUT_MS = 20_000;
/** What the answer for `--load-info-json` leaves out: it downloads one format, from the relay. */
const LEFT_OUT = [
  "formats",
  "requested_formats",
  "manifest_url",
  "thumbnails",
  "subtitles",
  "automatic_captions",
];

type Answer = Record<string, unknown>;
const isObject = (v: unknown): v is Answer =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** How yt-dlp asks for one fresh Twitch session: through `proxy` (or directly), as the web player. */
export function extractVia(proxy: string | null): NonNullable<ProbeOptions["via"]> {
  return {
    ...(proxy === null ? {} : { proxy: `http://${proxy}` }),
    headers: { "X-Device-Id": randomBytes(16).toString("hex") },
    extractorArgs: [`twitch:client_id=${WEB_CLIENT_ID}`],
  };
}

/** The format yt-dlp picked: its own top-level fields for one format, else its first requested. */
function picked(answer: Answer): Answer | null {
  const formats = Array.isArray(answer.formats) ? answer.formats.filter(isObject) : [];
  const byId = formats.find((f) => f.format_id === answer.format_id && typeof f.url === "string");
  if (byId !== undefined) return byId;
  const requested = Array.isArray(answer.requested_formats) ? answer.requested_formats : [];
  return requested.filter(isObject).find((f) => typeof f.url === "string") ?? null;
}

/** The picked format's playlist URL, or null when yt-dlp picked none. */
export function chosenUrl(answer: Answer): string | null {
  if (typeof answer.url === "string") return answer.url;
  const f = picked(answer);
  return typeof f?.url === "string" ? f.url : null;
}

function withoutCookies(headers: unknown): Answer | undefined {
  if (!isObject(headers)) return undefined;
  return Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "cookie"));
}

/** The answer yt-dlp loads for the run: its picked format alone, at the relay's `url`, no cookie. */
export function relayInfo(answer: Answer, url: string): Answer {
  const rest = Object.fromEntries(Object.entries(answer).filter(([k]) => !LEFT_OUT.includes(k)));
  const { manifest_url: _manifest, http_headers: headers, ...format } = picked(answer) ?? {};
  const formatHeaders = withoutCookies(headers);
  const topHeaders = withoutCookies(answer.http_headers);
  return {
    ...rest,
    ...(topHeaders === undefined ? {} : { http_headers: topHeaders }),
    url,
    protocol: "m3u8_native",
    formats: [
      {
        ...format,
        url,
        protocol: "m3u8_native",
        ...(formatHeaders === undefined ? {} : { http_headers: formatHeaders }),
      },
    ],
  };
}

export interface RelayRun {
  /** The answer yt-dlp loads (`--load-info-json`) for this run. */
  info: Answer;
  /** Stops the relay and its listening; the run is over. */
  stop(): void;
}

/**
 * Starts the relay for one run of an ad-free pull of `url` at `quality`, through `proxies`, yt-dlp
 * run as `ytdlp` says: resolves once it lists the broadcast and listens.
 */
export async function startRelayForRun(o: {
  url: string;
  quality: StreamQuality;
  proxies: readonly string[];
  ytdlp: Omit<ProbeOptions, "via" | "stream" | "onAnswer" | "signal" | "flat">;
  signal: AbortSignal;
  log: RelayLog;
}): Promise<RelayRun> {
  const headers = { "user-agent": USER_AGENT };
  const deps: SessionDeps = {
    extract: async (proxy, signal) => {
      let raw: unknown = null;
      await probe(o.url, {
        ...o.ytdlp,
        timeoutMs: EXTRACT_TIMEOUT_MS,
        signal,
        stream: { quality: o.quality, videoCodecs: ["h264"] },
        via: extractVia(proxy),
        onAnswer: (r) => {
          raw = r;
        },
      });
      const answer = isObject(raw) ? raw : {};
      const url = chosenUrl(answer);
      if (url === null) throw new Error("yt-dlp picked no format");
      return { url, answer };
    },
    proxied: (url, proxy, signal) => proxiedGet(url, proxy, { headers, signal }),
    direct: (url, signal) => directGet(url, { headers, signal }),
  };
  const relay = await TwitchRelay.start({ proxies: o.proxies, deps, signal: o.signal, log: o.log });
  const listening = await registerRelay(() => relay.render());
  return {
    info: relayInfo(relay.answer(), listening.url),
    stop: () => {
      relay.stop();
      listening.close();
    },
  };
}
