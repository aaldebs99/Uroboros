import { hasAd, type MediaPlaylist, parseMediaPlaylist } from "./playlist.ts";
import type { Fetched } from "./proxyFetch.ts";

/**
 * Finding a Twitch session with no ad (docs/streams.md "Twitch ads"): yt-dlp asks for one through a
 * proxy server in an ad-free country, and its first playlist fetch goes through the same proxy,
 * which is when Twitch decides; an ad there means another try, through the next proxy.
 */

/** yt-dlp's answer for a fresh session, and its chosen format's (media playlist's) URL. */
export interface Extracted {
  url: string;
  answer: Record<string, unknown>;
}

export interface SessionDeps {
  /** A fresh session asked through `proxy` (`host:port`), or directly when null. */
  extract: (proxy: string | null, signal: AbortSignal) => Promise<Extracted>;
  proxied: (url: string, proxy: string, signal: AbortSignal) => Promise<Fetched>;
  direct: (url: string, signal: AbortSignal) => Promise<Fetched>;
}

export interface Session {
  extracted: Extracted;
  /** Its first playlist, as fetched through `proxy`. */
  playlist: MediaPlaylist;
  /** The proxy it was asked through; null for the direct try. */
  proxy: string | null;
}

export interface Found {
  /** The first session whose first playlist had no ad; null when none did. */
  clean: Session | null;
  /** The last session it got at all, ad or not: what a pull falls back on. */
  last: Session | null;
  /** What each try came to, for the log. */
  attempts: string[];
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Up to `tries` sessions through the proxies in turn, then one directly (Twitch's web client, which
 * sometimes has no ad without a proxy): the first whose first playlist has no ad.
 */
export async function findCleanSession(
  proxies: readonly string[],
  deps: SessionDeps,
  o: { tries: number; signal: AbortSignal },
): Promise<Found> {
  const found: Found = { clean: null, last: null, attempts: [] };
  const vias: (string | null)[] = [
    ...Array.from({ length: o.tries }, (_, i) => proxies[i % proxies.length] ?? null),
    null,
  ];
  for (const via of vias) {
    o.signal.throwIfAborted();
    const label = via ?? "direct";
    try {
      const extracted = await deps.extract(via, o.signal);
      const res =
        via === null
          ? await deps.direct(extracted.url, o.signal)
          : await deps.proxied(extracted.url, via, o.signal);
      if (res.status !== 200) {
        found.attempts.push(`${label}: playlist ${String(res.status)}`);
        continue;
      }
      const session = {
        extracted,
        playlist: parseMediaPlaylist(res.body, extracted.url),
        proxy: via,
      };
      found.last = session;
      if (!hasAd(session.playlist)) {
        found.attempts.push(`${label}: clean`);
        found.clean = session;
        return found;
      }
      found.attempts.push(`${label}: an ad`);
    } catch (err) {
      o.signal.throwIfAborted();
      found.attempts.push(`${label}: ${reason(err)}`);
    }
  }
  return found;
}
